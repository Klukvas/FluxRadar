// Shared by the visibility-run handler's database tests: scripted engines (what the
// provider answers is the test's choice), a context to hand the handler, and the
// worlds the tests run in. `useRunDb` registers the database hooks of a test file.

import type { PrismaClient } from '@prisma/client';
import { SpendLimitReachedError, type SpendLimitKind } from '@fluxradar/ai';
import type { MonitoringEngine } from '@fluxradar/contracts';
import { afterAll, beforeAll, beforeEach } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { fixedClock } from '../clock.ts';
import { monitoringTiers } from '../config.ts';
import { LedgerBlockedError, type BlockedCause } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import type { JobContext } from '../queue/handler-types.ts';
import type { ClaimedJob } from '../queue/job-store.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import type {
  EngineAnswer,
  EngineAskInput,
  ExtractionResult,
  VisibilityEngines,
} from './engines.ts';
import { handle } from './visibility-job.ts';
import {
  claimedJobFor,
  seedQuestions,
  seedRun,
  seedRunWorld,
  type RunWorld,
} from './test-support.ts';

/** Filled by `useRunDb` before the first test of a file; one object so the helpers below see it. */
export const db: TestDb = {} as TestDb;
export const clock = fixedClock('2027-01-12T10:00:00Z');
export const tiers = monitoringTiers();

export function useRunDb(): TestDb {
  beforeAll(async () => {
    Object.assign(db, await createTestDb());
  });
  afterAll(async () => {
    await db.cleanup();
  });
  beforeEach(() => {
    clock.set('2027-01-12T10:00:00Z');
  });
  return db;
}

// ---------------------------------------------------------------------------
// Scripted engines
// ---------------------------------------------------------------------------

/** Waiting for a rate-limit token moves the test clock instead of the wall clock. */
export const advancingSleep = (ms: number): Promise<void> => {
  clock.advanceMs(ms);
  return Promise.resolve();
};

export const BRAND_TEXT = 'Test Site is a solid choice for this.';
export const OTHER_TEXT = 'Another Company is a solid choice for this.';

export interface Asked {
  readonly engine: MonitoringEngine;
  readonly questionId: string;
  readonly attempt: number;
}

export type Reply = EngineAnswer & { readonly rejectedByProvider?: boolean };
export type Respond = (call: Asked, nthOfItem: number) => Reply | Error | Promise<Reply | Error>;

export function answer(engine: MonitoringEngine, overrides: Partial<EngineAnswer> = {}): Reply {
  return {
    engine,
    provider: engine === 'chatgpt' ? 'openai' : engine === 'claude' ? 'anthropic' : 'perplexity',
    modelId: `model-${engine}`,
    webSearch: engine !== 'gemini',
    status: 'ok',
    text: OTHER_TEXT,
    citations: [],
    inputTokens: 100,
    outputTokens: 50,
    reasoningTokens: 0,
    searchUnits: 0,
    costMicroUsd: 1_000,
    failureClass: null,
    ...overrides,
  };
}

export const mentions = (engine: MonitoringEngine, yes: boolean, cost = 1_000): Reply =>
  answer(engine, { text: yes ? BRAND_TEXT : OTHER_TEXT, costMicroUsd: cost });

/** A call that failed before it was billed: a 429 or a refused request. */
export const failedFree = (engine: MonitoringEngine): Reply =>
  answer(engine, { status: 'failed', text: null, costMicroUsd: 0, failureClass: 'pre-billing' });

/** A call that failed after it may have been billed. */
export const failedBilled = (engine: MonitoringEngine): Reply =>
  answer(engine, {
    status: 'failed',
    text: null,
    costMicroUsd: 400,
    failureClass: 'maybe-billed',
  });

export const spendError = (limit: SpendLimitKind): SpendLimitReachedError =>
  new SpendLimitReachedError(limit, 'scripted');

/** What the real ledger throws when it says `blocked`, with the cause it carries. */
export const blockedError = (cause: BlockedCause): LedgerBlockedError =>
  new LedgerBlockedError(cause, 'scripted');

export class ScriptedEngines implements VisibilityEngines {
  readonly asked: Asked[] = [];
  extractions = 0;
  extractFor: (nth: number) => ExtractionResult | Error = () => ({
    businesses: [],
    sourceDomains: [],
    fallback: false,
    costMicroUsd: 0,
  });
  private readonly respond: Respond;

  constructor(respond: Respond) {
    this.respond = respond;
  }

  async ask(engine: MonitoringEngine, input: EngineAskInput): Promise<EngineAnswer> {
    const call: Asked = { engine, questionId: input.questionId, attempt: input.attempt };
    this.asked.push(call);
    const nth = this.asked.filter(
      (other) => other.engine === engine && other.questionId === input.questionId,
    ).length;
    const reply = await this.respond(call, nth);
    if (reply instanceof Error) throw reply;
    return reply;
  }

  async extract(): Promise<ExtractionResult> {
    this.extractions += 1;
    const out = this.extractFor(this.extractions);
    if (out instanceof Error) throw out;
    return out;
  }

  callsTo(engine: MonitoringEngine, questionId: string): number {
    return this.asked.filter((call) => call.engine === engine && call.questionId === questionId)
      .length;
  }
}

export function contextOf(
  engines: VisibilityEngines,
  extra: { prisma?: PrismaClient; signal?: AbortSignal; alerter?: RecordingOwnerAlerter } = {},
): JobContext & { readonly alerter: RecordingOwnerAlerter } {
  return {
    prisma: extra.prisma ?? db.prisma,
    now: clock.now,
    signal: extra.signal ?? new AbortController().signal,
    logger: silentLogger,
    ledger: {} as never,
    limiter: providerRateLimiter(tiers, clock.now),
    alerter: extra.alerter ?? new RecordingOwnerAlerter(),
    engines,
    graceDays: 7,
  } as JobContext & { readonly alerter: RecordingOwnerAlerter };
}

export async function runOf(
  world: RunWorld,
  siteIndex = 0,
  cadence: 'weekly' | 'monthly' = 'weekly',
) {
  return seedRun(db.prisma, world, world.sites[siteIndex]!, { cadence });
}

export async function runHandler(
  run: Awaited<ReturnType<typeof runOf>>,
  context: JobContext,
  job: Partial<ClaimedJob> = {},
): ReturnType<typeof handle> {
  return handle({ ...claimedJobFor(run), ...job }, context);
}

export const answersOf = (runId: string) =>
  db.prisma.visibilityAnswer.findMany({ where: { runId }, orderBy: [{ askedAt: 'asc' }] });
export const resultsOf = (runId: string) =>
  db.prisma.visibilityResult.findMany({ where: { runId } });
export const storedRun = (runId: string) =>
  db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: runId } });

/** Earlier weekly results of a site: the values a flip is measured against. */
export async function seedPreviousWeek(
  world: RunWorld,
  questionIds: readonly string[],
  mentioned: boolean,
): Promise<void> {
  const previous = await seedRun(db.prisma, world, world.sites[0]!, {
    periodKey: '2027-W01',
    status: 'completed',
  });
  for (const questionId of questionIds) {
    for (const engine of ['chatgpt', 'perplexity', 'gemini'] as const) {
      await db.prisma.visibilityResult.create({
        data: {
          runId: previous.id,
          questionId,
          monitoredSiteId: world.sites[0]!.id,
          engine,
          cadence: 'weekly',
          periodKey: '2027-W01',
          confirmation: 'single',
          mentioned,
          modelId: `model-${engine}`,
        },
      });
    }
  }
}

/** A Pro world with `count` priority questions: a pool of floor(0.2 x count) per engine. */
export async function proWorld(count: number) {
  const world = await seedRunWorld(db.prisma, { tier: 'Pro' });
  const questions = await seedQuestions(db.prisma, world.sites[0]!, { count, priority: count });
  return { world, questions };
}

// ---------------------------------------------------------------------------

export function cleanExtraction(): ExtractionResult {
  return { businesses: [], sourceDomains: [], fallback: false, costMicroUsd: 0 };
}
