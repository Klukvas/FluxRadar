// The monitoring scheduler and worker as a process would run them.
//
// Started only when the runtime plan enables the scheduler, so
// MONITORING_SCHEDULER_ENABLED=false is the emergency stop: nothing here exists,
// no tick is made, no job is claimed, no provider is called. Stopping the
// process (or `stop()`) clears the timers and aborts running handlers; their
// claims are requeued by lease recovery on the next start.

import type { PrismaClient } from '@prisma/client';

import { createMailer, type Mailer } from '../../email/mailer.ts';
import { describeError, stdoutLogger, type ApiLogger } from '../../http/logger.ts';
import { noopAccessRefresher, type AccessRefresher } from '../access-port.ts';
import { monitoringTiers, type MonitoringEnv } from '../config.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { createOwnerAlerter } from '../costs/owner-alert.ts';
import { handlerRegistry, scheduledKinds, type HandlerModules } from '../queue/handlers.ts';
import {
  providerRateLimiter,
  type ProviderRateLimiter,
  type Sleep,
} from '../queue/provider-limiter.ts';
import { createMonitoringWorker, type MonitoringWorker } from '../queue/worker-loop.ts';
import { createScheduler, type Scheduler } from './scheduler.ts';

export interface MonitoringTimersDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly env: MonitoringEnv;
  readonly logger?: ApiLogger;
  readonly mailer?: Mailer;
  readonly refresher?: AccessRefresher;
  /**
   * The process's one provider limiter, shared with question generation in the API: the
   * providers' request rates are limits of the whole process, not of one caller.
   */
  readonly limiter?: ProviderRateLimiter;
  /** Test seams. */
  readonly handlerModules?: HandlerModules;
  readonly sleep?: Sleep;
}

export interface MonitoringTimers {
  stop(): void;
}

export interface MonitoringRuntime {
  readonly scheduler: Scheduler;
  readonly worker: MonitoringWorker;
}

/**
 * The scheduler and the worker wired to their ledger, limiter and alerts. The
 * timers below run it on the wall clock; the QA clock script runs the same
 * parts on an injected one.
 */
export function buildMonitoringRuntime(deps: MonitoringTimersDeps): MonitoringRuntime {
  const { prisma, now, env } = deps;
  const logger = deps.logger ?? stdoutLogger;
  const tiers = monitoringTiers();
  const alerter = createOwnerAlerter({
    logger,
    mailer: deps.mailer ?? createMailer(),
    ownerEmail: env.ownerAlertEmail,
  });
  const ledger = new DbSpendLedger({
    prisma,
    now,
    dailyCapMicroUsd: env.dailyCapMicroUsd,
    snapshotDailyCapMicroUsd: env.snapshotDailyCapMicroUsd,
    alerter,
    graceDays: env.graceDays,
    tiers,
  });
  const limiter = deps.limiter ?? providerRateLimiter(tiers, now, deps.sleep);
  const worker = createMonitoringWorker({
    handlers: handlerRegistry(deps.handlerModules),
    context: { prisma, now, logger, ledger, limiter, alerter },
    concurrency: env.workerConcurrency,
    logger,
    graceDays: env.graceDays,
  });
  const scheduler = createScheduler({
    prisma,
    now,
    graceDays: env.graceDays,
    kinds: scheduledKinds(deps.handlerModules),
    logger,
    refresher: deps.refresher ?? noopAccessRefresher,
    tiers,
  });
  return { scheduler, worker };
}

export function startMonitoringTimers(deps: MonitoringTimersDeps): MonitoringTimers {
  const logger = deps.logger ?? stdoutLogger;
  const { scheduler, worker } = buildMonitoringRuntime(deps);

  const tick = (): void => {
    void scheduler
      .tick()
      .then((result) => {
        if (result !== null && result.errors > 0) {
          logger.warn('monitoring tick finished with errors', { ...result });
        }
        worker.kick();
      })
      .catch((error: unknown) => {
        logger.error('monitoring tick failed', { error: describeError(error) }, error);
      });
  };

  worker.start();
  // Requeue what a previous process left claimed before the first look for work.
  void worker
    .recover()
    .catch((error: unknown) => {
      logger.error('monitoring job recovery failed', { error: describeError(error) }, error);
    })
    .finally(tick);
  const interval = setInterval(tick, deps.env.tickMs);
  interval.unref();

  return {
    stop() {
      clearInterval(interval);
      void worker.stop();
    },
  };
}
