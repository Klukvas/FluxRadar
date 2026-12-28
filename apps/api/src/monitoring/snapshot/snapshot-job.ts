// The queue handler of a free snapshot. Every finished step is on the row, so a
// recovered lease resumes where the last one stopped and pays for nothing twice.
// A spend limit ends the snapshot with what it has: it is never deferred. The
// handler writes the snapshot and its claims, and no monitoring table.

import type { Prisma } from '@prisma/client';

import { describeError } from '../../http/logger.ts';
import type { HandlerOutcome, JobContext } from '../queue/handler-types.ts';
import { MONITORING_JOB_MAX_ATTEMPTS, type ClaimedJob } from '../queue/job-store.ts';
import {
  askSnapshotQuestion,
  generateSnapshotQuestions,
  type SnapshotCall,
  type SpendWatch,
} from './snapshot-ask.ts';
import { finishSnapshot, settledResults } from './snapshot-finish.ts';
import {
  OPEN_SNAPSHOT_STATUSES,
  isOpenSnapshot,
  readEnvelope,
  readResults,
  type SnapshotEnvelope,
  type SnapshotResults,
} from './snapshot-record.ts';

export const scheduled = false;

interface SnapshotWrite {
  readonly results: SnapshotResults;
  readonly envelope?: SnapshotEnvelope;
  readonly addedCostMicroUsd?: number;
}

/** False when the snapshot is gone or already finished: nothing more is to be done. */
export async function saveProgress(
  db: Prisma.TransactionClient,
  id: string,
  write: SnapshotWrite,
): Promise<boolean> {
  const { count } = await db.visibilitySnapshot.updateMany({
    where: { id, status: { in: [...OPEN_SNAPSHOT_STATUSES] } },
    data: {
      status: 'running',
      resultsJson: JSON.stringify(write.results),
      ...(write.envelope === undefined ? {} : { questionsJson: JSON.stringify(write.envelope) }),
      costMicroUsd: { increment: write.addedCostMicroUsd ?? 0 },
    },
  });
  return count === 1;
}

interface Progress {
  readonly call: SnapshotCall;
  readonly results: SnapshotResults;
}

/** The generation step; null when there is nothing left to ask. */
async function withQuestions(context: JobContext, progress: Progress): Promise<Progress | null> {
  const { call, results } = progress;
  if (call.envelope.questions.length > 0) return progress;
  if (context.snapshotGeneration === undefined) return null;
  const generation = await generateSnapshotQuestions(
    call,
    context.snapshotGeneration,
    context.ledger,
  );
  const envelope = { ...call.envelope, questions: [...generation.questions] };
  const next = { ...results, budgetStopped: generation.budgetStopped };
  const isSaved = await saveProgress(context.prisma, call.snapshotId, {
    results: next,
    envelope,
    addedCostMicroUsd: generation.costMicroUsd,
  });
  if (!isSaved || envelope.questions.length === 0) return null;
  return { call: { ...call, envelope }, results: next };
}

/** One question: marked before it is asked, stored with its cost afterwards. */
async function askNext(
  context: JobContext,
  progress: Progress,
  index: number,
): Promise<Progress | null> {
  const { call, results } = progress;
  const marked = { ...results, inFlight: index };
  if (!(await saveProgress(context.prisma, call.snapshotId, { results: marked }))) return null;
  const watch: SpendWatch = { possiblyBilled: false };
  let asked;
  try {
    asked = await askSnapshotQuestion(context.engines, call, index, watch);
  } catch (error) {
    // Nothing was billed, so the mark goes: it would keep the claims for no money.
    if (!watch.possiblyBilled) await saveProgress(context.prisma, call.snapshotId, { results });
    throw error;
  }
  const next: SnapshotResults = {
    ...results,
    inFlight: null,
    budgetStopped: asked.budgetStopped,
    questions: [
      ...results.questions,
      { index, answerCostMicroUsd: asked.costMicroUsd, answers: asked.answers },
    ],
  };
  const isSaved = await saveProgress(context.prisma, call.snapshotId, {
    results: next,
    addedCostMicroUsd: asked.costMicroUsd,
  });
  return isSaved ? { call, results: next } : null;
}

async function runSnapshot(context: JobContext, start: Progress): Promise<void> {
  let progress = await withQuestions(context, start);
  const count = progress?.call.envelope.questions.length ?? 0;
  for (let index = 0; progress !== null && index < count; index += 1) {
    // No money left for one question means none for the next.
    if (progress.results.budgetStopped) break;
    if (progress.results.questions.some((question) => question.index === index)) continue;
    context.signal.throwIfAborted();
    progress = await askNext(context, progress, index);
  }
  await finishSnapshot(context, start.call.snapshotId);
}

/** Keeps the fault that ended the job: a failure to finish is only reported. */
async function finishAfterFault(context: JobContext, snapshotId: string): Promise<void> {
  try {
    await finishSnapshot(context, snapshotId);
  } catch (error) {
    context.logger.error(
      'monitoring.snapshot-finish-failed',
      { snapshotId, error: describeError(error) },
      error,
    );
  }
}

export async function handle(job: ClaimedJob, context: JobContext): Promise<HandlerOutcome> {
  const row =
    job.refId === null
      ? null
      : await context.prisma.visibilitySnapshot.findUnique({ where: { id: job.refId } });
  if (row === null) return { outcome: 'skipped', reason: 'snapshot-missing' };
  if (!isOpenSnapshot(row.status)) return { outcome: 'skipped', reason: 'snapshot-finished' };
  // Switched off after it was queued: it ends before anything is paid for.
  if (context.snapshotEnabled === false) {
    await finishSnapshot(context, row.id, 'paused');
    return { outcome: 'done' };
  }
  const results = settledResults(readResults(row.resultsJson));
  const call: SnapshotCall = {
    snapshotId: row.id,
    accountId: row.accountId,
    envelope: readEnvelope(row.questionsJson),
    signal: context.signal,
  };
  try {
    if (!(await saveProgress(context.prisma, row.id, { results }))) return { outcome: 'done' };
    await runSnapshot(context, { call, results });
  } catch (error) {
    // The last attempt leaves no open snapshot behind; an aborted one is someone else's.
    if (!context.signal.aborted && job.attempts >= MONITORING_JOB_MAX_ATTEMPTS) {
      await finishAfterFault(context, row.id);
    }
    throw error;
  }
  return { outcome: 'done' };
}
