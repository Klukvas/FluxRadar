// How a snapshot ends: by its job, or here for a job that can no longer end it (its
// lease ran out on the last attempt, so no handler is left to run).

import type { PrismaClient } from '@prisma/client';

import { SNAPSHOT_ENGINES } from '@fluxradar/contracts';

import { describeError, type ApiLogger } from '../../http/logger.ts';
import { releaseSnapshotClaims, snapshotJobKey } from './claim.ts';
import { holdsJobClaim, type JobClaim } from './job-fence.ts';
import {
  DEAD_JOB_STATUSES,
  OPEN_SNAPSHOT_STATUSES,
  answerCostMicroUsd,
  answeredCount,
  isOpenSnapshot,
  readEnvelope,
  readResults,
  type SnapshotEnvelope,
  type SnapshotResults,
} from './snapshot-record.ts';

/** `paused`: the snapshot was switched off. `run`: it ends with whatever it got. */
export type SnapshotEnding = 'run' | 'paused';

export interface FinishDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
}

/** A question still in flight was paid for or not; nobody can tell, so it counts as paid. */
export function settledResults(results: SnapshotResults): SnapshotResults {
  return results.inFlight === null ? results : { ...results, inFlight: null, unsettled: true };
}

function finalState(envelope: SnapshotEnvelope, results: SnapshotResults, ending: SnapshotEnding) {
  const answered = answeredCount(results);
  const expected = envelope.questions.length * SNAPSHOT_ENGINES.length;
  if (answered > 0 && answered === expected) {
    return { status: 'completed', statusReason: null } as const;
  }
  const shortfall = results.budgetStopped
    ? 'budget'
    : envelope.questions.length === 0
      ? 'generation'
      : 'providers';
  return {
    // `failed` always means no answer at all: what was paid for is shown.
    status: answered === 0 ? 'failed' : 'partial',
    statusReason: ending === 'paused' ? 'paused' : shortfall,
  } as const;
}

export interface FinishOptions {
  readonly ending?: SnapshotEnding;
  /** Set by a worker: without the current claim it ends nothing. The sweep and reads have none. */
  readonly claim?: JobClaim;
}

/** Ends the snapshot with what is stored; the claims go back only if nothing was paid. */
export async function finishSnapshot(
  deps: FinishDeps,
  id: string,
  { ending = 'run', claim }: FinishOptions = {},
): Promise<void> {
  await deps.prisma.$transaction(async (tx) => {
    if (claim !== undefined && !(await holdsJobClaim(tx, claim))) return;
    // A save already under way either lands before this lock and is read below, or
    // waits and no longer finds the snapshot open.
    await tx.$queryRaw`
      SELECT 1 FROM "VisibilitySnapshot" WHERE "id" = ${id} FOR NO KEY UPDATE`;
    const row = await tx.visibilitySnapshot.findUnique({ where: { id } });
    if (row === null || !isOpenSnapshot(row.status)) return;
    const results = settledResults(readResults(row.resultsJson));
    const { status, statusReason } = finalState(readEnvelope(row.questionsJson), results, ending);
    const { count } = await tx.visibilitySnapshot.updateMany({
      where: { id, status: row.status },
      data: {
        status,
        resultsJson: JSON.stringify({
          ...results,
          statusReason,
          finishedAt: deps.now().toISOString(),
        }),
      },
    });
    const isFree =
      answeredCount(results) === 0 && answerCostMicroUsd(results) === 0 && !results.unsettled;
    if (count === 1 && isFree) await releaseSnapshotClaims(tx, row);
  });
}

/**
 * Finishes every open snapshot whose job is over. Never throws: one unreadable row must
 * not hold back the others or the sweeps that run after this one.
 */
export async function finishDeadSnapshots(
  deps: FinishDeps & { readonly logger: ApiLogger },
): Promise<void> {
  const warn = (error: unknown, snapshotId: string | null): void => {
    deps.logger.error(
      'monitoring.snapshot-sweep-failed',
      { snapshotId, error: describeError(error) },
      error,
    );
  };
  try {
    const open = await deps.prisma.visibilitySnapshot.findMany({
      where: { status: { in: [...OPEN_SNAPSHOT_STATUSES] } },
      select: { id: true },
    });
    if (open.length === 0) return;
    const dead = await deps.prisma.monitoringJob.findMany({
      where: {
        dedupKey: { in: open.map((snapshot) => snapshotJobKey(snapshot.id)) },
        status: { in: [...DEAD_JOB_STATUSES] },
      },
      select: { refId: true },
    });
    for (const { refId } of dead) {
      if (refId === null) continue;
      await finishSnapshot(deps, refId).catch((error: unknown) => warn(error, refId));
    }
  } catch (error) {
    warn(error, null);
  }
}
