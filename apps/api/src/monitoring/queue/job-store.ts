// The monitoring job queue, in its own table.
//
// Same shape as the scan queue (orchestrator/claim.ts): the oldest due pending
// job is claimed with a compare-and-swap, the claim carries a lease that the
// worker's heartbeat extends, and a claim whose lease ran out is requeued. The
// table is separate on purpose (D3): a monitoring job never occupies a scan
// slot, and rolling back to a release that does not know this table is safe.
//
// Nothing here touches the spend ledger. A job whose lease expires is requeued
// with its reservations still committed at their bounds: money is never given
// back because a worker went missing (D-C4).

import type { Prisma, PrismaClient } from '@prisma/client';

import { utcTimestamp } from '../db-time.ts';

export const MONITORING_JOB_KINDS = [
  'visibility-run',
  'health-check',
  'weekly-digest',
  'monthly-scan',
  'visibility-snapshot',
] as const;
export type MonitoringJobKind = (typeof MONITORING_JOB_KINDS)[number];

export function isMonitoringJobKind(value: string): value is MonitoringJobKind {
  return (MONITORING_JOB_KINDS as readonly string[]).includes(value);
}

export const MONITORING_JOB_LEASE_MS = 5 * 60 * 1000;
export const MONITORING_JOB_MAX_ATTEMPTS = 3;
const RETRY_BACKOFF_BASE_MS = 30_000;
const LAST_ERROR_MAX_LENGTH = 300;

type Db = PrismaClient | Prisma.TransactionClient;

/** A run in one of these still has work ahead of it; any other status is final. */
export const OPEN_RUN_STATUSES = ['pending', 'running', 'deferred'] as const;

/**
 * A visibility run whose job failed for good is over: it must not stay open (and
 * so keep drawing the run counts and the dashboard's "in progress") for ever.
 */
async function failRunsOf(
  db: Db,
  jobs: ReadonlyArray<{ readonly kind: string; readonly refId: string | null }>,
  now: Date,
): Promise<void> {
  const runIds = jobs.flatMap((job) =>
    job.kind === 'visibility-run' && job.refId !== null ? [job.refId] : [],
  );
  if (runIds.length === 0) return;
  await db.visibilityRun.updateMany({
    where: { id: { in: runIds }, status: { in: [...OPEN_RUN_STATUSES] } },
    data: { status: 'failed', statusReason: 'job-failed', finishedAt: now },
  });
}

export interface NewMonitoringJob {
  readonly kind: MonitoringJobKind;
  /** Unique: the same period and subject can only ever be queued once. */
  readonly dedupKey: string;
  readonly accountId?: string | null;
  readonly monitoredSiteId?: string | null;
  /** The row the job works on: a VisibilityRun or a MonthlyScanGrant id. */
  readonly refId?: string | null;
  readonly payload?: Readonly<Record<string, unknown>>;
  /** When the job becomes due; defaults to the database's now. */
  readonly notBefore?: Date;
}

export interface ClaimedJob {
  readonly id: string;
  readonly kind: MonitoringJobKind;
  readonly dedupKey: string;
  readonly accountId: string | null;
  readonly monitoredSiteId: string | null;
  readonly refId: string | null;
  readonly payload: unknown;
  /** Includes this claim. */
  readonly attempts: number;
  /** The moment of this claim: finishing is conditional on it still being the current one. */
  readonly claimedAt: Date;
}

/** Queues a job; false when its dedup key is already there (the normal repeated-tick case). */
export async function enqueueJob(db: Db, job: NewMonitoringJob): Promise<boolean> {
  const { count } = await db.monitoringJob.createMany({
    data: [
      {
        kind: job.kind,
        dedupKey: job.dedupKey,
        accountId: job.accountId ?? null,
        monitoredSiteId: job.monitoredSiteId ?? null,
        refId: job.refId ?? null,
        payloadJson: JSON.stringify(job.payload ?? {}),
        ...(job.notBefore === undefined ? {} : { notBefore: job.notBefore }),
      },
    ],
    skipDuplicates: true,
  });
  return count === 1;
}

function parsePayload(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export async function claimNextJob(
  prisma: PrismaClient,
  now: Date,
  kinds: readonly MonitoringJobKind[] = MONITORING_JOB_KINDS,
): Promise<ClaimedJob | null> {
  for (;;) {
    const job = await prisma.monitoringJob.findFirst({
      where: { status: 'pending', notBefore: { lte: now }, kind: { in: [...kinds] } },
      orderBy: [{ notBefore: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    if (job === null) return null;
    const { count } = await prisma.monitoringJob.updateMany({
      where: { id: job.id, status: 'pending' },
      data: {
        status: 'claimed',
        claimedAt: now,
        leaseUntil: new Date(now.getTime() + MONITORING_JOB_LEASE_MS),
        attempts: { increment: 1 },
      },
    });
    if (count === 1) {
      return {
        id: job.id,
        kind: job.kind as MonitoringJobKind,
        dedupKey: job.dedupKey,
        accountId: job.accountId,
        monitoredSiteId: job.monitoredSiteId,
        refId: job.refId,
        payload: parsePayload(job.payloadJson),
        attempts: job.attempts + 1,
        claimedAt: now,
      };
    }
    // Another worker won this one; try the next.
  }
}

/** Extends a live claim; false when the claim is gone (requeued or finished). */
export async function refreshJobLease(
  prisma: PrismaClient,
  job: ClaimedJob,
  now: Date,
): Promise<boolean> {
  const { count } = await prisma.monitoringJob.updateMany({
    where: { id: job.id, status: 'claimed', claimedAt: job.claimedAt },
    data: { leaseUntil: new Date(now.getTime() + MONITORING_JOB_LEASE_MS) },
  });
  return count === 1;
}

export interface LeaseRecovery {
  readonly requeued: number;
  readonly failed: number;
}

/**
 * Requeues claims whose lease ran out, and fails the ones that have already used
 * all their attempts. It reads and writes the queue only.
 */
export async function recoverExpiredJobs(prisma: PrismaClient, now: Date): Promise<LeaseRecovery> {
  const expired = { status: 'claimed', leaseUntil: { lte: now } } as const;
  const nowUtc = utcTimestamp(now);
  return prisma.$transaction(async (tx) => {
    // Take the expired rows one by one in id order before the two multi-row updates
    // below, which lock them in whatever order the planner scans. A second recovery
    // or an account erasure then meets these rows in the same order and waits
    // instead of deadlocking. Rows that finished or were refreshed in the meantime
    // no longer match once the lock is granted and drop out.
    await tx.$queryRaw`
      SELECT "id" FROM "MonitoringJob"
      WHERE "status" = 'claimed' AND "leaseUntil" <= ${nowUtc}
      ORDER BY "id"
      FOR UPDATE`;
    // The runs to fail are the rows this statement itself changed: a worker that
    // finished or refreshed its job a moment ago holds the row lock, and its job
    // no longer matches by the time this update gets to it, so its run is left alone.
    const failed = await tx.$queryRaw<Array<{ kind: string; refId: string | null }>>`
      UPDATE "MonitoringJob"
      SET "status" = 'failed', "statusReason" = 'lease-expired',
          "lastError" = 'the worker stopped before finishing and no attempts are left',
          "finishedAt" = ${nowUtc}, "claimedAt" = NULL, "leaseUntil" = NULL, "updatedAt" = ${nowUtc}
      WHERE "status" = 'claimed' AND "leaseUntil" <= ${nowUtc}
        AND "attempts" >= ${MONITORING_JOB_MAX_ATTEMPTS}
      RETURNING "kind", "refId"`;
    await failRunsOf(tx, failed, now);
    const requeued = await tx.monitoringJob.updateMany({
      where: expired,
      data: { status: 'pending', claimedAt: null, leaseUntil: null },
    });
    return { requeued: requeued.count, failed: failed.length };
  });
}

function finishData(now: Date, status: 'done' | 'skipped', reason?: string) {
  return {
    status,
    ...(reason === undefined ? {} : { statusReason: reason }),
    finishedAt: now,
    claimedAt: null,
    leaseUntil: null,
  };
}

/** Marks the claim finished. False when it was no longer the current claim. */
export async function finishJob(
  prisma: PrismaClient,
  job: ClaimedJob,
  now: Date,
  status: 'done' | 'skipped' = 'done',
  reason?: string,
): Promise<boolean> {
  const { count } = await prisma.monitoringJob.updateMany({
    where: { id: job.id, status: 'claimed', claimedAt: job.claimedAt },
    data: finishData(now, status, reason),
  });
  return count === 1;
}

/** 30 s, 60 s, then failed: the attempts a job has had decide how long it waits. */
export function retryDelayMs(attempts: number): number {
  return RETRY_BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1);
}

/** A failed attempt: back in the queue after a backoff, or failed for good. */
export async function failJob(
  prisma: PrismaClient,
  job: ClaimedJob,
  now: Date,
  error: unknown,
): Promise<'retry' | 'failed'> {
  const lastError = (error instanceof Error ? `${error.name}: ${error.message}` : String(error))
    .replace(/\s+/g, ' ')
    .slice(0, LAST_ERROR_MAX_LENGTH);
  if (job.attempts >= MONITORING_JOB_MAX_ATTEMPTS) {
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.monitoringJob.updateMany({
        where: { id: job.id, status: 'claimed', claimedAt: job.claimedAt },
        data: {
          status: 'failed',
          statusReason: 'handler-error',
          lastError,
          finishedAt: now,
          claimedAt: null,
          leaseUntil: null,
        },
      });
      if (count === 1) await failRunsOf(tx, [job], now);
    });
    return 'failed';
  }
  await prisma.monitoringJob.updateMany({
    where: { id: job.id, status: 'claimed', claimedAt: job.claimedAt },
    data: {
      status: 'pending',
      lastError,
      notBefore: new Date(now.getTime() + retryDelayMs(job.attempts)),
      claimedAt: null,
      leaseUntil: null,
    },
  });
  return 'retry';
}

/**
 * Puts the job back for later without charging the attempt it just used: a job
 * that waits for the next day's budget has not failed, and must never be skipped.
 */
export async function deferJob(
  prisma: PrismaClient,
  job: ClaimedJob,
  notBefore: Date,
  reason: string,
): Promise<boolean> {
  const { count } = await prisma.monitoringJob.updateMany({
    where: { id: job.id, status: 'claimed', claimedAt: job.claimedAt },
    data: {
      status: 'pending',
      statusReason: reason,
      notBefore,
      attempts: { decrement: 1 },
      claimedAt: null,
      leaseUntil: null,
    },
  });
  return count === 1;
}
