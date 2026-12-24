// What a visibility run will ask: its questions, its engines and its re-ask pool.
//
// A plan is a pure function of rows the run does not write: the site's questions,
// the account's rotation history and the consent. That is what lets a resumed run
// rebuild the same list of items and carry on, with the stored counts (D-C38) as
// the only authority on how many calls may still be made.
//
//   weekly   all of the site's active questions when the tier's weekly count
//            covers its question limit, else its active priority questions;
//            ChatGPT, Perplexity and Gemini
//   monthly  the site's share of the account's rotation (active non-priority
//            questions, capped at the tier's rotation count for the whole account,
//            least recently asked first) on ChatGPT, Perplexity and Gemini, and the
//            site's share of the account's first `claudeQuestions` priority
//            questions on Claude (D-C37)
//
// An engine whose provider the customer did not consent to is not planned, and a
// question added after the run started waits for the next one.

import type { PrismaClient } from '@prisma/client';
import type { MonitoringEngine, VisibilityRunCadence } from '@fluxradar/contracts';

import type { MonitoringTierConfig, MonitoringTiersConfig } from '../config.ts';
import { ENGINE_PROVIDER } from './engine-requests.ts';

export const WEEKLY_ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'perplexity', 'gemini'];
export const ROTATION_ENGINES: readonly MonitoringEngine[] = WEEKLY_ENGINES;

export interface PlanItem {
  readonly questionId: string;
  readonly text: string;
  readonly language: string;
  readonly engine: MonitoringEngine;
  /** The question's place in the run, 1-based: what a request calls its sequence. */
  readonly sequence: number;
}

export interface RunPlan {
  readonly items: readonly PlanItem[];
  readonly plannedAnswers: number;
  /** The distinct questions the items ask: a monthly question on two engine groups counts once. */
  readonly plannedQuestions: number;
  /** Retries after possibly billed failures plus re-asks, over every engine. */
  readonly extraRequestsCap: number;
}

export interface PlanRun {
  readonly accountId: string;
  readonly monitoredSiteId: string;
  readonly cadence: VisibilityRunCadence;
  readonly periodKey: string;
  /** Questions created after this moment wait for the next run. */
  readonly startedAt: Date;
}

interface PlannedQuestion {
  readonly id: string;
  readonly text: string;
  readonly language: string;
}

/** Order of a question inside its site and in the account's priority list. */
const QUESTION_ORDER = [{ priorityRank: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] as const;

/** `floor(fraction x questions)`; the epsilon keeps 0.2 x 15 from landing on 2.999.... */
export function poolSize(fraction: number, questions: number): number {
  return Math.floor(fraction * questions + 1e-9);
}

function hasConsent(providers: readonly string[], engine: MonitoringEngine): boolean {
  return providers.includes(ENGINE_PROVIDER[engine]);
}

async function weeklyQuestions(
  prisma: PrismaClient,
  run: PlanRun,
  tier: MonitoringTierConfig,
): Promise<PlannedQuestion[]> {
  const coversEverything = tier.weeklyQuestions >= tier.questionLimit;
  return prisma.monitoredQuestion.findMany({
    where: {
      accountId: run.accountId,
      monitoredSiteId: run.monitoredSiteId,
      status: 'active',
      createdAt: { lte: run.startedAt },
      ...(coversEverything ? {} : { isPriority: true }),
    },
    orderBy: [...QUESTION_ORDER],
    select: { id: true, text: true, language: true },
  });
}

/** The site's questions among the account's rotation, least recently asked first. */
async function rotationQuestions(
  prisma: PrismaClient,
  run: PlanRun,
  tier: MonitoringTierConfig,
): Promise<PlannedQuestion[]> {
  if (tier.monthlyRotationQuestions === 0) return [];
  const candidates = await prisma.monitoredQuestion.findMany({
    where: {
      accountId: run.accountId,
      status: 'active',
      isPriority: false,
      createdAt: { lte: run.startedAt },
      monitoredSite: { status: 'active', accountId: run.accountId },
    },
    select: {
      id: true,
      monitoredSiteId: true,
      text: true,
      language: true,
      priorityRank: true,
      createdAt: true,
    },
  });
  // The history of earlier months only: this run's own results, and its sister
  // runs', must not change which questions the rotation picks when it resumes.
  const asked = await prisma.visibilityResult.groupBy({
    by: ['questionId'],
    where: {
      questionId: { in: candidates.map((question) => question.id) },
      cadence: 'monthly',
      periodKey: { lt: run.periodKey },
    },
    _max: { createdAt: true },
  });
  const lastAsked = new Map(asked.map((row) => [row.questionId, row._max.createdAt]));
  const ranked = [...candidates].sort((a, b) => {
    // Never asked sorts before every date.
    const first = lastAsked.get(a.id)?.getTime() ?? -1;
    const second = lastAsked.get(b.id)?.getTime() ?? -1;
    return (
      first - second ||
      a.priorityRank - b.priorityRank ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
  });
  return ranked
    .slice(0, tier.monthlyRotationQuestions)
    .filter((question) => question.monitoredSiteId === run.monitoredSiteId);
}

/** The site's questions among the account's first `claudeQuestions` priority questions. */
async function claudeQuestions(
  prisma: PrismaClient,
  run: PlanRun,
  tier: MonitoringTierConfig,
): Promise<PlannedQuestion[]> {
  if (tier.claudeQuestions === 0) return [];
  const first = await prisma.monitoredQuestion.findMany({
    where: {
      accountId: run.accountId,
      status: 'active',
      isPriority: true,
      createdAt: { lte: run.startedAt },
      monitoredSite: { status: 'active', accountId: run.accountId },
    },
    orderBy: [...QUESTION_ORDER],
    take: tier.claudeQuestions,
    select: { id: true, monitoredSiteId: true, text: true, language: true },
  });
  return first.filter((question) => question.monitoredSiteId === run.monitoredSiteId);
}

interface EngineGroup {
  readonly engines: readonly MonitoringEngine[];
  readonly questions: readonly PlannedQuestion[];
}

async function groupsOf(
  prisma: PrismaClient,
  run: PlanRun,
  tier: MonitoringTierConfig,
): Promise<EngineGroup[]> {
  if (run.cadence === 'weekly') {
    return [{ engines: WEEKLY_ENGINES, questions: await weeklyQuestions(prisma, run, tier) }];
  }
  return [
    { engines: ROTATION_ENGINES, questions: await rotationQuestions(prisma, run, tier) },
    { engines: ['claude'], questions: await claudeQuestions(prisma, run, tier) },
  ];
}

/**
 * The items a run asks and the pool of extra requests that goes with them. Pure in
 * the rows it reads: the same rows give the same plan.
 */
export async function buildRunPlan(options: {
  readonly prisma: PrismaClient;
  readonly run: PlanRun;
  readonly tier: MonitoringTierConfig;
  readonly pools: MonitoringTiersConfig['pools'];
  /** `MonitoringConsent.providersJson`: a provider not named here is never asked. */
  readonly consentedProviders: readonly string[];
}): Promise<RunPlan> {
  const { prisma, run, tier, pools, consentedProviders } = options;
  const fraction =
    run.cadence === 'weekly' ? pools.weeklyRetryFraction : pools.monthlyRetryFraction;
  const items: PlanItem[] = [];
  const perEngine = new Map<MonitoringEngine, number>();
  let sequence = 0;
  for (const group of await groupsOf(prisma, run, tier)) {
    const engines = group.engines.filter((engine) => hasConsent(consentedProviders, engine));
    for (const question of group.questions) {
      if (engines.length === 0) continue;
      sequence += 1;
      for (const engine of engines) {
        items.push({
          questionId: question.id,
          text: question.text,
          language: question.language,
          engine,
          sequence,
        });
        perEngine.set(engine, (perEngine.get(engine) ?? 0) + 1);
      }
    }
  }
  // Per site and per engine, rounded down (D-C36): the sites' pools add up to at
  // most the account's, so the counts can never outgrow the dollars.
  const extraRequestsCap = [...perEngine.values()].reduce(
    (sum, count) => sum + poolSize(fraction, count),
    0,
  );
  const plannedQuestions = new Set(items.map((item) => item.questionId)).size;
  return { items, plannedAnswers: items.length, plannedQuestions, extraRequestsCap };
}
