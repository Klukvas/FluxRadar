// How the monitoring pieces attach to the server. Kept out of `index.ts` so that file does
// not grow with every monitoring package: the server calls these and nothing else.

import type { Express } from 'express';
import type { PrismaClient } from '@prisma/client';

import type { RequestRateLimiter } from '../auth/rate-limit.ts';
import type { ApiLogger } from '../http/logger.ts';
import {
  logMonitoringState,
  logSubscriptionsWhileMonitoringOff,
} from '../integrations/diagnostics.ts';
import type { WorkerCrawlOptions, WorkerDeps } from '../orchestrator/deps.ts';
import { countPayingSubscriptions } from '../subscriptions/monitoring-off-report.ts';
import { defaultSubscriptionRuntime } from '../subscriptions/runtime-default.ts';
import { monitoringPublicRouter } from './alerts/public-routes.ts';
import {
  grantScanHoldReason,
  grantScanWorkerDeps,
  type GrantScanWiringOptions,
} from './monthly/grant-scan-wiring.ts';
import { monitoringRouter, type MonitoringRouterDeps } from './router.ts';
import type { MonitoringRuntimePlan } from './runtime-plan.ts';

export interface MonitoringPublicRoutesDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly requestRateLimiter: RequestRateLimiter;
  readonly logger: ApiLogger;
}

/**
 * Routes that need no session and must work whether or not monitoring is on (the one-click
 * unsubscribe, D-C61 (a)). Mount after `express.json` and before the 404 handler, and never
 * inside the monitoring-enabled branch.
 */
export function mountMonitoringPublicRoutes(app: Express, deps: MonitoringPublicRoutesDeps): void {
  app.use(monitoringPublicRouter(deps));
}

/**
 * The customer routes, only when monitoring is enabled. Not mounted at all otherwise: its
 * paths answer 404 like any path that does not exist, which is what makes the flag a real
 * off switch.
 */
export function mountMonitoringRouter(app: Express, deps: MonitoringRouterDeps): void {
  if (deps.plan.enabled) app.use(monitoringRouter(deps));
}

export type GrantScanWorkerOptions = GrantScanWiringOptions & {
  /** What the caller built the base factory from: it wins over the grant-scan wrapper. */
  readonly explicitCreateAiProvider?: WorkerDeps['createAiProvider'] | undefined;
  /** The caller's own crawl options: they win over the QA ones. */
  readonly explicitCrawl?: WorkerCrawlOptions | undefined;
};

/**
 * The scan worker's dependencies with the grant-scan pieces added: the spend ledger, the
 * provider wrapper and (QA) the crawl options. What the caller passed explicitly wins.
 */
export function withGrantScanWorkerDeps(
  base: WorkerDeps,
  options: GrantScanWorkerOptions,
): WorkerDeps {
  const { explicitCreateAiProvider, explicitCrawl, ...wiringOptions } = options;
  const wiring = grantScanWorkerDeps(wiringOptions);
  const createAiProvider =
    explicitCreateAiProvider ??
    (wiring.wrapCreateAiProvider === undefined
      ? base.createAiProvider
      : wiring.wrapCreateAiProvider(base.createAiProvider));
  const crawl = explicitCrawl ?? wiring.crawl ?? base.crawl;
  return {
    ...base,
    ...(wiring.grantSpend === undefined ? {} : { grantSpend: wiring.grantSpend }),
    ...(wiring.holdGrantScans === true ? { holdGrantScans: true } : {}),
    createAiProvider,
    ...(crawl === undefined ? {} : { crawl }),
  };
}

/** What the boot says about monitoring: its state, and (when it is off) any paying subscribers. */
export async function reportMonitoringBootState(
  prisma: PrismaClient,
  logger: ApiLogger,
  plan: MonitoringRuntimePlan,
): Promise<void> {
  logMonitoringState(logger, plan);
  logGrantScanHold(logger, plan);
  await warnAboutSubscriptionsWhileMonitoringIsOff(prisma, logger, plan);
}

/** Said here, once per boot, and not where the worker is wired: the server wires it twice. */
function logGrantScanHold(logger: ApiLogger, plan: MonitoringRuntimePlan): void {
  const reason = grantScanHoldReason(plan);
  if (reason === null) return;
  const message = `queued monthly scans wait: ${reason}`;
  // Off is how a deployment without the feature runs: worth a line, not a warning.
  if (plan.enabled) logger.warn(message);
  else logger.info(message);
}

/** The boot line for "customers are subscribed but monitoring is off"; a failed read only logs. */
export async function warnAboutSubscriptionsWhileMonitoringIsOff(
  prisma: PrismaClient,
  logger: ApiLogger,
  plan: MonitoringRuntimePlan,
): Promise<void> {
  if (plan.enabled) return;
  const runtime = defaultSubscriptionRuntime(prisma, () => new Date());
  if (runtime === null) return;
  try {
    logSubscriptionsWhileMonitoringOff(logger, plan, await countPayingSubscriptions(runtime));
  } catch (error) {
    logger.warn('could not check for subscriptions while monitoring is off', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
