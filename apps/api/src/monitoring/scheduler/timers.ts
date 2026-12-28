// The monitoring scheduler and worker as a process would run them.
//
// Started only when the runtime plan enables the scheduler, so
// MONITORING_SCHEDULER_ENABLED=false is the emergency stop: nothing here exists,
// no tick is made, no job is claimed, no provider is called. Stopping the
// process (or `stop()`) clears the timers and aborts running handlers; their
// claims are requeued by lease recovery on the next start.

import { createHash } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';

import { createMailer, type Mailer } from '../../email/mailer.ts';
import { describeError, stdoutLogger, type ApiLogger } from '../../http/logger.ts';
import { noopAccessRefresher, type AccessRefresher } from '../access-port.ts';
import {
  MonitoringBoundsError,
  createMonitoringProvider,
  createVisibilityEngines,
} from '../ai-factory.ts';
import { createAlertNotifier, runNotificationSweeps } from '../alerts/delivery.ts';
import { monitoringPrices, monitoringTiers, type MonitoringEnv } from '../config.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { createOwnerAlerter, type OwnerAlerter } from '../costs/owner-alert.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { healthCrawlOptions } from '../health/health-options.ts';
import { handlerRegistry, scheduledKinds, type HandlerModules } from '../queue/handlers.ts';
import {
  providerRateLimiter,
  type ProviderRateLimiter,
  type Sleep,
} from '../queue/provider-limiter.ts';
import { createMonitoringWorker, type MonitoringWorker } from '../queue/worker-loop.ts';
import { checkEngineBounds, type EngineBounds } from '../runs/engine-requests.ts';
import type { VisibilityEngines } from '../runs/engines.ts';
import type { FakeEngineScript } from '../runs/fake-engines.ts';
import { finishDeadSnapshots } from '../snapshot/snapshot-finish.ts';
import { createTelegramSender } from '../telegram/sender.ts';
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
  /** The script the fake engines follow (`MONITORING_PROVIDERS=fake` only): the QA clock picks one. */
  readonly fakeScript?: FakeEngineScript;
  /** Test seams. */
  readonly handlerModules?: HandlerModules;
  readonly sleep?: Sleep;
  readonly alerter?: OwnerAlerter;
  readonly engines?: VisibilityEngines;
}

export interface MonitoringTimers {
  stop(): void;
}

export interface MonitoringRuntime {
  readonly scheduler: Scheduler;
  readonly worker: MonitoringWorker;
  /** One pass of the retry sweeps: snapshots left by a dead job, email and Telegram. */
  readonly sweeps: { run(): Promise<void> };
}

export const BOUNDS_ALERT_KIND = 'monitoring-bounds-alert';

/**
 * True for the first boot of a day with a given set of configured models: the marker
 * is a finished job with no finish time (the sweep of finished jobs never matches it),
 * unique by key, the pattern of the budget-stop marker. A restart loop therefore
 * mails the owner once a day, not once a boot.
 */
export async function claimBoundsAlert(
  prisma: PrismaClient,
  models: MonitoringEnv['models'],
  now: Date,
): Promise<boolean> {
  const modelSet = createHash('sha256')
    .update(JSON.stringify(Object.entries(models).sort(([a], [b]) => (a < b ? -1 : 1))))
    .digest('hex')
    .slice(0, 16);
  const { count } = await prisma.monitoringJob.createMany({
    data: [
      {
        kind: BOUNDS_ALERT_KIND,
        dedupKey: `${BOUNDS_ALERT_KIND}:${modelSet}:${now.toISOString().slice(0, 10)}`,
        status: 'done',
        statusReason: 'marker',
        notBefore: now,
      },
    ],
    skipDuplicates: true,
  });
  return count === 1;
}

/** Alerts the owner of a bounds failure once per model set and UTC day; never throws. */
export async function alertBoundsFailureOnce(deps: {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly env: MonitoringEnv;
  readonly alerter: OwnerAlerter;
  readonly logger: ApiLogger;
  readonly error: MonitoringBoundsError;
}): Promise<void> {
  const { prisma, now, env, alerter, logger, error } = deps;
  let isFirst = true;
  try {
    isFirst = await claimBoundsAlert(prisma, env.models, now());
  } catch (claimError) {
    // A mail that may repeat is better than none: the alert is the only way the owner hears.
    logger.warn('the bounds alert marker could not be written', {
      error: describeError(claimError),
    });
  }
  if (!isFirst) return;
  await alerter.alert({
    key: 'monitoring-bounds',
    subject: 'Monitoring did not start: the configured models do not fit the tier budgets',
    detail: { problems: error.problems.join(' | '), effect: 'no scheduler and no worker' },
  });
}

/**
 * The scheduler and the worker wired to their ledger, engines, limiter and alerts.
 * The timers below run it on the wall clock; the QA clock script runs the same parts
 * on an injected one.
 *
 * Null when the configured models cannot be priced or their worst case no longer fits
 * the tier budgets (D-C55): nothing that spends is built then, the owner is told, and
 * the API keeps serving.
 */
export function buildMonitoringRuntime(deps: MonitoringTimersDeps): MonitoringRuntime | null {
  const { prisma, now, env } = deps;
  const logger = deps.logger ?? stdoutLogger;
  const tiers = monitoringTiers();
  const mailer = deps.mailer ?? createMailer();
  const alerter =
    deps.alerter ?? createOwnerAlerter({ logger, mailer, ownerEmail: env.ownerAlertEmail });
  let bounds: EngineBounds;
  try {
    bounds = checkEngineBounds({
      models: env.models,
      tiers,
      prices: createPriceTable(monitoringPrices().models),
    });
  } catch (error) {
    if (!(error instanceof MonitoringBoundsError)) throw error;
    logger.error(
      'monitoring did not start: its cost bounds do not fit the tier budgets',
      { problems: error.problems },
      error,
    );
    // Nothing waits for the mail, and nothing in it may throw into the boot.
    void alertBoundsFailureOnce({ prisma, now, env, alerter, logger, error }).catch(
      (alertError: unknown) => {
        logger.error('the bounds alert failed', { error: describeError(alertError) }, alertError);
      },
    );
    return null;
  }
  const ledger = new DbSpendLedger({
    prisma,
    now,
    dailyCapMicroUsd: env.dailyCapMicroUsd,
    snapshotDailyCapMicroUsd: env.snapshotDailyCapMicroUsd,
    alerter,
    graceDays: env.graceDays,
    tiers,
    runAnswerBounds: { weekly: bounds.costliestWeekly, monthly: bounds.costliestMonthly },
  });
  const limiter = deps.limiter ?? providerRateLimiter(tiers, now, deps.sleep);
  const engines =
    deps.engines ??
    createVisibilityEngines({
      prisma,
      mode: env.providers,
      models: env.models,
      limiter,
      ledger,
      logger,
      ...(deps.fakeScript === undefined ? {} : { fakeScript: deps.fakeScript }),
      onSpendEvent: (event) => {
        // A settlement that failed leaves the money at its reserved bound: safe, and worth a look.
        if (event.type === 'settle-failed') {
          logger.warn('monitoring.settle-failed', {
            reservationId: event.reservation.id,
            error: describeError(event.error),
          });
        }
      },
    });
  // One sender for the process: the notifier that opens a channel and the sweep that retries
  // it must share its state, or a chat could be messaged twice for one alert.
  const telegram = createTelegramSender(env.telegram, {
    prisma,
    now,
    logger,
    graceDays: env.graceDays,
  });
  const notification = {
    prisma,
    now,
    mailer,
    logger,
    frontendOrigin: env.frontendOrigin,
    telegram,
    graceDays: env.graceDays,
  };
  const health = healthCrawlOptions(env, env.nodeEnv ?? undefined);
  const worker = createMonitoringWorker({
    handlers: handlerRegistry(deps.handlerModules),
    context: {
      prisma,
      now,
      logger,
      ledger,
      limiter,
      alerter,
      engines,
      snapshotGeneration: createMonitoringProvider({
        mode: env.providers,
        models: env.models,
        limiter,
      }),
      snapshotEnabled: env.snapshotEnabled,
      graceDays: env.graceDays,
      mailer,
      notifier: createAlertNotifier(notification),
      ...(health === null ? {} : { health }),
      frontendOrigin: env.frontendOrigin,
    },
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
  const sweeps = {
    run: async (): Promise<void> => {
      await finishDeadSnapshots({ prisma, now, logger });
      await runNotificationSweeps(notification);
    },
  };
  return { scheduler, worker, sweeps };
}

export function startMonitoringTimers(deps: MonitoringTimersDeps): MonitoringTimers {
  const logger = deps.logger ?? stdoutLogger;
  const runtime = buildMonitoringRuntime(deps);
  if (runtime === null) return { stop: () => undefined };
  const { scheduler, worker, sweeps } = runtime;

  let sweepsRunning = false;
  const sweep = (): void => {
    if (sweepsRunning) return;
    sweepsRunning = true;
    void sweeps
      .run()
      .catch((error: unknown) => {
        logger.error(
          'monitoring notification sweep failed',
          { error: describeError(error) },
          error,
        );
      })
      .finally(() => {
        sweepsRunning = false;
      });
  };

  const tick = (): void => {
    void scheduler
      .tick()
      .then((result) => {
        if (result !== null && result.errors > 0) {
          logger.warn('monitoring tick finished with errors', { ...result });
        }
        worker.kick();
        sweep();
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
