// The queue handler of a free snapshot. Every finished step is on the row, so a
// recovered lease resumes where the last one stopped and pays for nothing twice.
// A spend limit ends the snapshot with what it has: it is never deferred. The
// handler writes the snapshot and its claims, and no monitoring table.

import type { PrismaClient } from '@prisma/client';

import { describeError } from '../../http/logger.ts';
import type { HandlerOutcome, JobContext } from '../queue/handler-types.ts';
import { MONITORING_JOB_MAX_ATTEMPTS, type ClaimedJob } from '../queue/job-store.ts';
import {
  askSnapshotQuestion,
  generateSnapshotQuestions,
  type SnapshotCall,
  type SpendWatch,
} from './snapshot-ask.ts';
import { holdsJobClaim, type JobClaim } from './job-fence.ts';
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

/**
 * False when the claim is no longer this worker's, or the snapshot is gone or already
 * finished: either way this worker has nothing more to do.
 */
export async function saveProgress(
  prisma: PrismaClient,
  claim: JobClaim,
  id: string,
  write: SnapshotWrite,
): Promise<boolean> {
  return prisma.$transaction(
    async (tx) => {
      if (!(await holdsJobClaim(tx, claim))) return false;
      const { count } = await tx.visibilitySnapshot.updateMany({
        where: { id, status: { in: [...OPEN_SNAPSHOT_STATUSES] } },
        data: {
          status: 'running',
          resultsJson: JSON.stringify(write.results),
          ...(write.envelope === undefined
            ? {}
            : { questionsJson: JSON.stringify(write.envelope) }),
          costMicroUsd: { increment: write.addedCostMicroUsd ?? 0 },
        },
      });
      return count === 1;
    },
    // Often saves an answer already paid for: a busy pool must not lose it to the default 2 s wait.
    { maxWait: 10_000, timeout: 20_000 },
  );
}

/** The handler's context and the claim all its writes are made under. */
interface Worker {
  readonly context: JobContext;
  readonly claim: JobClaim;
}

interface Progress {
  readonly call: SnapshotCall;
  readonly results: SnapshotResults;
}

/** The generation step; null when there is nothing left to ask. */
async function withQuestions(worker: Worker, progress: Progress): Promise<Progress | null> {
  const { context, claim } = worker;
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
  const isSaved = await saveProgress(context.prisma, claim, call.snapshotId, {
    results: next,
    envelope,
    addedCostMicroUsd: generation.costMicroUsd,
  });
  if (!isSaved || envelope.questions.length === 0) return null;
  return { call: { ...call, envelope }, results: next };
}

/** One question: marked before it is asked, stored with its cost afterwards. */
async function askNext(
  worker: Worker,
  progress: Progress,
  index: number,
): Promise<Progress | null> {
  const { context, claim } = worker;
  const { call, results } = progress;
  const save = (write: SnapshotWrite) =>
    saveProgress(context.prisma, claim, call.snapshotId, write);
  if (!(await save({ results: { ...results, inFlight: index } }))) return null;
  const watch: SpendWatch = { possiblyBilled: false };
  let asked;
  try {
    asked = await askSnapshotQuestion(context.engines, call, index, watch);
  } catch (error) {
    // Nothing was billed, so the mark goes: it would keep the claims for no money. When
    // aborted, billing is unknown, so the mark stays and keeps the claims. This guard is not
    // what stops a stale worker writing: the fence in `saveProgress` is.
    if (!context.signal.aborted && !watch.possiblyBilled) await save({ results });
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
  const isSaved = await save({ results: next, addedCostMicroUsd: asked.costMicroUsd });
  return isSaved ? { call, results: next } : null;
}

async function runSnapshot(worker: Worker, start: Progress): Promise<void> {
  const { context, claim } = worker;
  let progress = await withQuestions(worker, start);
  const count = progress?.call.envelope.questions.length ?? 0;
  for (let index = 0; progress !== null && index < count; index += 1) {
    // No money left for one question means none for the next.
    if (progress.results.budgetStopped) break;
    if (progress.results.questions.some((question) => question.index === index)) continue;
    context.signal.throwIfAborted();
    progress = await askNext(worker, progress, index);
  }
  await finishSnapshot(context, start.call.snapshotId, { claim });
}

/** Keeps the fault that ended the job: a failure to finish is only reported. */
async function finishAfterFault(worker: Worker, snapshotId: string): Promise<void> {
  const { context, claim } = worker;
  try {
    await finishSnapshot(context, snapshotId, { claim });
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
    await finishSnapshot(context, row.id, { ending: 'paused', claim: job });
    return { outcome: 'done' };
  }
  const results = settledResults(readResults(row.resultsJson));
  const call: SnapshotCall = {
    snapshotId: row.id,
    accountId: row.accountId,
    envelope: readEnvelope(row.questionsJson),
    signal: context.signal,
  };
  const worker: Worker = { context, claim: job };
  try {
    // Directly before the paid generation call, this is also its fence. No in-flight mark
    // for it: generation does not count towards keeping the claims (D-C102).
    if (!(await saveProgress(context.prisma, job, row.id, { results }))) {
      return { outcome: 'done' };
    }
    await runSnapshot(worker, { call, results });
  } catch (error) {
    // The last attempt leaves no open snapshot behind; an aborted one is someone else's.
    if (!context.signal.aborted && job.attempts >= MONITORING_JOB_MAX_ATTEMPTS) {
      await finishAfterFault(worker, row.id);
    }
    throw error;
  }
  return { outcome: 'done' };
}
