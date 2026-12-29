// Runs monitoring jobs: claim, heartbeat, hand to the handler, record the outcome.
//
// Its own loop with its own concurrency (MONITORING_WORKER_CONCURRENCY): a slow
// provider can fill these slots, never the scan queue's. Every claim has a lease
// that a heartbeat extends at a third of its length; a worker that dies leaves a
// claim that `recoverExpiredJobs` requeues, and a worker that finds its claim
// gone aborts its handler instead of finishing somebody else's job.
//
// Time comes from the injected `now`; the timers here only decide when to look.

import type { PrismaClient } from '@prisma/client';
import { SpendLimitReachedError } from '@fluxradar/ai';

import { describeError, type ApiLogger } from '../../http/logger.ts';
import { nextUtcDayStart } from '../scheduler/periods.ts';
import type { HandlerOutcome, JobContext } from './handler-types.ts';
import { jobEntitlementProblem } from './entitlement.ts';
import type { HandlerRegistry } from './handlers.ts';
import {
  MONITORING_JOB_LEASE_MS,
  OPEN_RUN_STATUSES,
  claimNextJob,
  deferJob,
  failJob,
  finishJob,
  recoverExpiredJobs,
  refreshJobLease,
  type ClaimedJob,
  type MonitoringJobKind,
} from './job-store.ts';

const POLL_MS = 5_000;
const RECOVERY_MS = 30_000;
const HEARTBEAT_MS = Math.floor(MONITORING_JOB_LEASE_MS / 3);

export type WorkerContext = Omit<JobContext, 'signal'>;

export interface MonitoringWorkerOptions {
  readonly handlers: HandlerRegistry;
  readonly context: WorkerContext;
  readonly concurrency: number;
  readonly logger: ApiLogger;
  /** MONITORING_GRACE_DAYS: a job of a past-due subscription still runs inside it. */
  readonly graceDays: number;
}

export interface MonitoringWorker {
  /** Starts polling and recovery timers. */
  start(): void;
  /** Looks for work now; returns at once. */
  kick(): void;
  /** Claims and runs due jobs until none is due; for tests and the QA clock. */
  drain(): Promise<number>;
  /** Recovers expired claims once. */
  recover(): Promise<{ readonly requeued: number; readonly failed: number }>;
  /** Stops the timers, aborts running handlers and waits for them to settle. */
  stop(): Promise<void>;
}

export function createMonitoringWorker(options: MonitoringWorkerOptions): MonitoringWorker {
  const { handlers, context, logger } = options;
  const { prisma, now } = context;
  const kinds = Object.keys(handlers) as MonitoringJobKind[];
  const running = new Map<
    string,
    { readonly promise: Promise<void>; readonly abort: () => void }
  >();
  const timers: NodeJS.Timeout[] = [];
  let stopped = false;
  let looking = false;

  async function runHandler(job: ClaimedJob, signal: AbortSignal): Promise<HandlerOutcome> {
    const handler = handlers[job.kind];
    if (handler === undefined) return { outcome: 'skipped', reason: 'no-handler' };
    // Access can end between the queueing and the claim: nothing is asked of a
    // provider for work nobody is entitled to any more.
    const problem = await jobEntitlementProblem(prisma, job, now(), options.graceDays);
    if (problem !== null) {
      await closeRunOf(prisma, job, problem, now());
      return { outcome: 'skipped', reason: problem };
    }
    return (await handler(job, { ...context, signal })) ?? { outcome: 'done' };
  }

  async function record(job: ClaimedJob, outcome: HandlerOutcome): Promise<void> {
    if (outcome.outcome === 'deferred') {
      await deferJob(prisma, job, outcome.notBefore, outcome.reason);
      return;
    }
    const isSkipped = outcome.outcome === 'skipped';
    const isFinished = await finishJob(
      prisma,
      job,
      now(),
      isSkipped ? 'skipped' : 'done',
      isSkipped ? outcome.reason : undefined,
    );
    if (isFinished && !isSkipped) await clearStatusReason(prisma, job);
  }

  /** A handler that lets the service cap escape is deferred a day, not failed. */
  async function failureOutcome(job: ClaimedJob, error: unknown): Promise<HandlerOutcome | null> {
    if (error instanceof SpendLimitReachedError && error.limit === 'service-cap') {
      await markRunDeferred(prisma, job);
      return { outcome: 'deferred', notBefore: nextUtcDayStart(now()), reason: 'service-cap' };
    }
    return null;
  }

  async function execute(job: ClaimedJob): Promise<void> {
    const controller = new AbortController();
    const heartbeat = setInterval(() => {
      void refreshJobLease(prisma, job, now())
        .then((alive) => {
          if (!alive) controller.abort(new Error('the job claim was lost'));
        })
        .catch((error: unknown) => {
          logger.warn('monitoring job heartbeat failed', {
            jobId: job.id,
            error: describeError(error),
          });
        });
    }, HEARTBEAT_MS);
    heartbeat.unref();
    const promise = (async () => {
      try {
        await record(job, await runHandler(job, controller.signal));
      } catch (error) {
        const outcome = controller.signal.aborted ? null : await failureOutcome(job, error);
        if (outcome !== null) {
          await record(job, outcome);
          return;
        }
        // An aborted handler's claim is already someone else's (or the process is stopping).
        if (controller.signal.aborted) return;
        const result = await failJob(prisma, job, now(), error);
        logger.error(
          'monitoring job failed',
          {
            jobId: job.id,
            kind: job.kind,
            attempts: job.attempts,
            result,
            error: describeError(error),
          },
          error,
        );
      } finally {
        clearInterval(heartbeat);
      }
    })();
    running.set(job.id, { promise, abort: () => controller.abort(new Error('worker stopping')) });
    try {
      await promise;
    } finally {
      running.delete(job.id);
    }
  }

  async function fillSlots(): Promise<void> {
    if (looking || stopped) return;
    looking = true;
    try {
      while (!stopped && running.size < options.concurrency) {
        const job = await claimNextJob(prisma, now(), kinds);
        if (job === null) return;
        void execute(job)
          .catch((error: unknown) => {
            logger.error(
              'monitoring job bookkeeping failed',
              { jobId: job.id, error: describeError(error) },
              error,
            );
          })
          .finally(() => void fillSlots());
      }
    } finally {
      looking = false;
    }
  }

  return {
    start() {
      if (timers.length > 0 || stopped) return;
      const poll = setInterval(() => void fillSlots().catch(() => undefined), POLL_MS);
      const recovery = setInterval(() => {
        void recoverExpiredJobs(prisma, now())
          .then((result) => {
            if (result.requeued + result.failed > 0) {
              logger.info('recovered expired monitoring jobs', { ...result });
            }
          })
          .catch((error: unknown) => {
            logger.error('monitoring job recovery failed', { error: describeError(error) }, error);
          });
      }, RECOVERY_MS);
      poll.unref();
      recovery.unref();
      timers.push(poll, recovery);
      void fillSlots().catch(() => undefined);
    },
    kick() {
      void fillSlots().catch((error: unknown) => {
        logger.error('monitoring queue claim failed', { error: describeError(error) }, error);
      });
    },
    async drain() {
      let processed = 0;
      for (;;) {
        const job = await claimNextJob(prisma, now(), kinds);
        if (job === null) return processed;
        await execute(job);
        processed += 1;
      }
    },
    recover: () => recoverExpiredJobs(prisma, now()),
    async stop() {
      stopped = true;
      timers.forEach(clearInterval);
      timers.length = 0;
      const active = [...running.values()];
      active.forEach((entry) => entry.abort());
      await Promise.allSettled(active.map((entry) => entry.promise));
    },
  };
}

/**
 * A deferred job keeps the reason of its wait ('service-cap') when it is claimed again;
 * a job that is done has no reason left to give.
 */
async function clearStatusReason(prisma: PrismaClient, job: ClaimedJob): Promise<void> {
  await prisma.monitoringJob.updateMany({
    where: { id: job.id, status: 'done', statusReason: { not: null } },
    data: { statusReason: null },
  });
}

/** A run whose job was skipped is over; it says why on its own row. */
async function closeRunOf(
  prisma: PrismaClient,
  job: ClaimedJob,
  reason: string,
  now: Date,
): Promise<void> {
  if (job.kind !== 'visibility-run' || job.refId === null) return;
  await prisma.visibilityRun.updateMany({
    where: { id: job.refId, status: { in: [...OPEN_RUN_STATUSES] } },
    data: { status: 'skipped', statusReason: reason, finishedAt: now },
  });
}

/** A visibility run waiting for tomorrow's money says so on its own row. */
async function markRunDeferred(prisma: PrismaClient, job: ClaimedJob): Promise<void> {
  if (job.kind !== 'visibility-run' || job.refId === null) return;
  await prisma.visibilityRun.updateMany({
    where: { id: job.refId, status: { in: ['pending', 'running'] } },
    data: { status: 'deferred', statusReason: 'service-cap' },
  });
}
