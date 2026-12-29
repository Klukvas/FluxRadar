// What a visibility run reads and writes in its own rows: the claim, the plan, the
// slot counters, the answers, the results and the end state.
//
// Every write here is one statement. Nothing opens a transaction, and nothing here
// is ever called from inside one that holds the account lock: the ledger takes that
// lock for every reserve, settle and release, so a handler that held it while it
// called the ledger would wait on itself (PLAN-5 5b step 9, tested).
//
// The counters are the money rule of D-C38. A provider call needs a slot; a slot is
// a conditional increment that cannot pass its limit, so two workers on one run can
// never ask more than the plan, whatever happens to leases.

import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import type { MonitoringEngine } from '@fluxradar/contracts';

import { utcTimestamp } from '../db-time.ts';
import { OPEN_RUN_STATUSES } from '../queue/job-store.ts';
import type { AnswerOutcome, Confirmation } from './settle.ts';

export const FIRST_ATTEMPT = 1;
export const MAX_CALLS_PER_ITEM = 3;

export interface StoredAnswer {
  readonly id: string;
  readonly questionId: string;
  readonly engine: MonitoringEngine;
  readonly attempt: number;
  readonly status: AnswerOutcome;
  readonly modelId: string;
  readonly brandMentioned: boolean | null;
  readonly position: number | null;
  readonly costMicroUsd: number;
}

export interface NewAnswer {
  readonly runId: string;
  readonly accountId: string;
  readonly questionId: string;
  readonly engine: MonitoringEngine;
  readonly provider: string;
  readonly modelId: string;
  readonly attempt: number;
  readonly webSearch: boolean;
  readonly status: AnswerOutcome;
  readonly rawText: string | null;
  readonly answerHash: string;
  readonly citationsJson: string | null;
  readonly citationCount: number;
  readonly brandMentioned: boolean | null;
  readonly position: number | null;
  readonly positionKind: string | null;
  readonly competitorsJson: string | null;
  readonly competitorCount: number;
  readonly sourceDomainsJson: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly searchUnits: number;
  readonly costMicroUsd: number;
  readonly askedAt: Date;
}

export interface NewResult {
  readonly runId: string;
  readonly questionId: string;
  readonly monitoredSiteId: string;
  readonly engine: MonitoringEngine;
  readonly cadence: string;
  readonly periodKey: string;
  readonly mentioned: boolean | null;
  readonly position: number | null;
  readonly confirmation: Confirmation;
  readonly chosenAnswerId: string;
  readonly modelId: string;
}

const OPEN: string[] = [...OPEN_RUN_STATUSES];

export function itemKey(questionId: string, engine: MonitoringEngine): string {
  return `${questionId}:${engine}`;
}

// -- claim and plan --------------------------------------------------------------

/**
 * `pending`, `deferred` or `running` (a resumed run whose worker lost its lease) to
 * `running`. False when the run is over or gone. The first claim stamps `startedAt`,
 * which is what "questions added after the start wait for the next run" is measured
 * against, and a resumed run keeps it.
 */
export async function claimRun(
  prisma: PrismaClient,
  runId: string,
  now: Date,
): Promise<Date | null> {
  const { count } = await prisma.visibilityRun.updateMany({
    where: { id: runId, status: { in: OPEN } },
    data: { status: 'running', statusReason: null },
  });
  if (count === 0) return null;
  await prisma.visibilityRun.updateMany({
    where: { id: runId, startedAt: null },
    data: { startedAt: now },
  });
  const run = await prisma.visibilityRun.findUniqueOrThrow({
    where: { id: runId },
    select: { startedAt: true },
  });
  return run.startedAt ?? now;
}

/**
 * The plan is written once, by compare-and-set, and never raised (D-C38): the
 * statement matches only a run whose plan is still empty. False means someone else
 * wrote it first, and the stored plan is the plan.
 */
export async function writePlan(
  prisma: PrismaClient,
  runId: string,
  plan: {
    readonly plannedAnswers: number;
    readonly plannedQuestions: number;
    readonly extraRequestsCap: number;
  },
): Promise<boolean> {
  const { count } = await prisma.visibilityRun.updateMany({
    where: { id: runId, plannedAnswers: 0 },
    data: {
      plannedAnswers: plan.plannedAnswers,
      plannedQuestions: plan.plannedQuestions,
      extraRequestsCap: plan.extraRequestsCap,
      modelIdsJson: '{}',
    },
  });
  return count === 1;
}

/** The plan as it is stored now: the first writer's, whoever this worker was. */
export async function loadPlannedAnswers(prisma: PrismaClient, runId: string): Promise<number> {
  const run = await prisma.visibilityRun.findUniqueOrThrow({
    where: { id: runId },
    select: { plannedAnswers: true },
  });
  return run.plannedAnswers;
}

export async function writeModelIds(
  prisma: PrismaClient,
  runId: string,
  modelIds: Readonly<Partial<Record<MonitoringEngine, string>>>,
): Promise<void> {
  await prisma.visibilityRun.updateMany({
    where: { id: runId },
    data: { modelIdsJson: JSON.stringify(modelIds) },
  });
}

// -- slots ------------------------------------------------------------------------

/** A first call's slot: `completedAnswers` up to `plannedAnswers`, never past it. */
export async function claimFirstSlot(
  prisma: PrismaClient,
  runId: string,
  now: Date,
): Promise<boolean> {
  const count = await prisma.$executeRaw`
    UPDATE "VisibilityRun"
    SET "completedAnswers" = "completedAnswers" + 1, "updatedAt" = ${utcTimestamp(now)}
    WHERE "id" = ${runId} AND "completedAnswers" < "plannedAnswers"`;
  return count === 1;
}

/** A retry after a possibly billed failure, or a re-ask: `extraRequestsUsed` up to `extraRequestsCap`. */
export async function claimExtraSlot(
  prisma: PrismaClient,
  runId: string,
  now: Date,
): Promise<boolean> {
  const count = await prisma.$executeRaw`
    UPDATE "VisibilityRun"
    SET "extraRequestsUsed" = "extraRequestsUsed" + 1, "updatedAt" = ${utcTimestamp(now)}
    WHERE "id" = ${runId} AND "extraRequestsUsed" < "extraRequestsCap"`;
  return count === 1;
}

/**
 * Gives a slot back after a call that sent nothing or billed nothing (the ledger
 * refused it, it was cancelled before anything was reserved, the provider failed it
 * before billing): the next call of the item claims a slot of its own, so a slot that
 * stayed claimed would leave an item of the run with no slot to be asked on when the
 * run resumes.
 */
export async function releaseSlot(
  prisma: PrismaClient,
  runId: string,
  kind: 'first' | 'extra',
  now: Date,
): Promise<void> {
  if (kind === 'first') {
    await prisma.$executeRaw`
      UPDATE "VisibilityRun"
      SET "completedAnswers" = "completedAnswers" - 1, "updatedAt" = ${utcTimestamp(now)}
      WHERE "id" = ${runId} AND "completedAnswers" > 0`;
    return;
  }
  await prisma.$executeRaw`
    UPDATE "VisibilityRun"
    SET "extraRequestsUsed" = "extraRequestsUsed" - 1, "updatedAt" = ${utcTimestamp(now)}
    WHERE "id" = ${runId} AND "extraRequestsUsed" > 0`;
}

// -- answers and results ----------------------------------------------------------

function storedOf(row: {
  id: string;
  questionId: string;
  engine: string;
  attempt: number;
  status: string;
  modelId: string;
  brandMentioned: boolean | null;
  position: number | null;
  costMicroUsd: number;
}): StoredAnswer {
  return {
    id: row.id,
    questionId: row.questionId,
    engine: row.engine as MonitoringEngine,
    attempt: row.attempt,
    status: row.status as AnswerOutcome,
    modelId: row.modelId,
    brandMentioned: row.brandMentioned,
    position: row.position,
    costMicroUsd: row.costMicroUsd,
  };
}

const STORED_SELECT = {
  id: true,
  questionId: true,
  engine: true,
  attempt: true,
  status: true,
  modelId: true,
  brandMentioned: true,
  position: true,
  costMicroUsd: true,
} as const;

export async function loadAnswers(prisma: PrismaClient, runId: string): Promise<StoredAnswer[]> {
  const rows = await prisma.visibilityAnswer.findMany({
    where: { runId },
    orderBy: [{ attempt: 'asc' }, { createdAt: 'asc' }],
    select: STORED_SELECT,
  });
  return rows.map(storedOf);
}

/** The text and language of questions by id, whatever their status now. */
export async function loadQuestionTexts(
  prisma: PrismaClient,
  questionIds: readonly string[],
): Promise<Map<string, { readonly text: string; readonly language: string }>> {
  if (questionIds.length === 0) return new Map();
  const rows = await prisma.monitoredQuestion.findMany({
    where: { id: { in: [...questionIds] } },
    select: { id: true, text: true, language: true },
  });
  return new Map(rows.map((row) => [row.id, { text: row.text, language: row.language }]));
}

/**
 * Writes one answer. A row that is already there for the same call (a second worker
 * got there first) stands, and is the one returned.
 */
export async function writeAnswer(prisma: PrismaClient, answer: NewAnswer): Promise<StoredAnswer> {
  await prisma.visibilityAnswer.createMany({
    data: [{ id: randomUUID(), ...answer }],
    skipDuplicates: true,
  });
  const row = await prisma.visibilityAnswer.findUniqueOrThrow({
    where: {
      runId_questionId_engine_attempt: {
        runId: answer.runId,
        questionId: answer.questionId,
        engine: answer.engine,
        attempt: answer.attempt,
      },
    },
    select: STORED_SELECT,
  });
  return storedOf(row);
}

export async function loadResultKeys(prisma: PrismaClient, runId: string): Promise<Set<string>> {
  const rows = await prisma.visibilityResult.findMany({
    where: { runId },
    select: { questionId: true, engine: true },
  });
  return new Set(rows.map((row) => itemKey(row.questionId, row.engine as MonitoringEngine)));
}

export async function writeResult(prisma: PrismaClient, result: NewResult): Promise<void> {
  await prisma.visibilityResult.createMany({ data: [result], skipDuplicates: true });
}

export interface ResultSummary {
  /** Items with a result. */
  readonly reached: number;
  /** Results whose chosen answer is ok or refused. */
  readonly answered: number;
  /** Results whose chosen answer failed. */
  readonly failed: number;
}

/** What the run's stored results add up to, whichever worker wrote them. */
export async function summarizeResults(
  prisma: PrismaClient,
  runId: string,
): Promise<ResultSummary> {
  const results = await prisma.visibilityResult.findMany({
    where: { runId },
    select: { chosenAnswerId: true },
  });
  const chosenIds = results.flatMap((result) =>
    result.chosenAnswerId === null ? [] : [result.chosenAnswerId],
  );
  const chosen = await prisma.visibilityAnswer.findMany({
    where: { id: { in: chosenIds } },
    select: { status: true },
  });
  return {
    reached: results.length,
    answered: chosen.filter((answer) => answer.status === 'ok' || answer.status === 'refused')
      .length,
    failed: chosen.filter((answer) => answer.status === 'failed').length,
  };
}

/**
 * The latest earlier weekly value of each question and engine that had an answer
 * (D-C39), as `questionId:engine` to mentioned. "Earlier" is the period key: ISO
 * week keys sort as dates do, across the W53 to W01 turn as well.
 */
export async function previousMentions(
  prisma: PrismaClient,
  run: { readonly monitoredSiteId: string; readonly periodKey: string },
  questionIds: readonly string[],
): Promise<Map<string, boolean>> {
  if (questionIds.length === 0) return new Map();
  const rows = await prisma.visibilityResult.findMany({
    where: {
      monitoredSiteId: run.monitoredSiteId,
      cadence: 'weekly',
      periodKey: { lt: run.periodKey },
      questionId: { in: [...questionIds] },
      mentioned: { not: null },
    },
    orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }],
    select: { questionId: true, engine: true, mentioned: true },
  });
  const previous = new Map<string, boolean>();
  for (const row of rows) {
    const key = itemKey(row.questionId, row.engine as MonitoringEngine);
    if (!previous.has(key) && row.mentioned !== null) previous.set(key, row.mentioned);
  }
  return previous;
}

/** The model an engine last answered with for this site, for a row that never reached a model. */
export async function lastModelOf(
  prisma: PrismaClient,
  monitoredSiteId: string,
  engine: MonitoringEngine,
): Promise<string | null> {
  const row = await prisma.visibilityResult.findFirst({
    where: { monitoredSiteId, engine },
    orderBy: [{ createdAt: 'desc' }],
    select: { modelId: true },
  });
  return row?.modelId ?? null;
}

// -- the end ---------------------------------------------------------------------

export type RunEnd = 'completed' | 'partial' | 'budget-stopped' | 'failed' | 'skipped';

/** Ends a run that is still open; a run another path already ended keeps its state. */
export async function endRun(
  prisma: PrismaClient,
  runId: string,
  end: { readonly status: RunEnd; readonly reason: string | null; readonly now: Date },
): Promise<void> {
  await prisma.visibilityRun.updateMany({
    where: { id: runId, status: { in: OPEN } },
    data: { status: end.status, statusReason: end.reason, finishedAt: end.now },
  });
}

export const BUDGET_STOP_ALERT_KIND = 'budget-stop-alert';

/**
 * True for the first run of an account and billing period that stopped on a budget:
 * the marker row is a finished job with no finish time (the sweep of finished jobs
 * never matches it), unique by key, so the owner hears of it once however many runs
 * stop. The same pattern as the weekly-cap marker.
 */
export async function claimBudgetStopAlert(
  prisma: PrismaClient,
  run: {
    readonly accountId: string;
    readonly billingPeriodStart: Date;
    readonly cadence: string;
  },
  now: Date,
): Promise<boolean> {
  const { count } = await prisma.monitoringJob.createMany({
    data: [
      {
        kind: BUDGET_STOP_ALERT_KIND,
        dedupKey: `${BUDGET_STOP_ALERT_KIND}:${run.accountId}:${run.billingPeriodStart.toISOString()}:${run.cadence}`,
        accountId: run.accountId,
        status: 'done',
        statusReason: 'marker',
        notBefore: now,
      },
    ],
    skipDuplicates: true,
  });
  return count === 1;
}
