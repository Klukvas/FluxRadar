// What `startServer` starts for monitoring, and how it stops again. One entry
// point, so a process that has monitoring switched off starts nothing.

import type { PrismaClient } from '@prisma/client';

import type { Mailer } from '../email/mailer.ts';
import { describeError, type ApiLogger } from '../http/logger.ts';
import { monitoringTiers } from './config.ts';
import { providerRateLimiter, type ProviderRateLimiter } from './queue/provider-limiter.ts';
import { startMonitoringTimers } from './scheduler/timers.ts';
import type { MonitoringRuntimePlan } from './runtime-plan.ts';

export interface StartedMonitoring {
  stop(): void;
}

export interface StartMonitoringDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly logger?: ApiLogger;
  readonly mailer?: Mailer;
  /** The limiter the API's question generation also uses, so both draw on one request budget. */
  readonly providerLimiter?: ProviderRateLimiter;
}

/**
 * The one provider rate limiter of the process, for the HTTP router (question generation)
 * and the worker (runs) to share. Undefined when monitoring is off or its tier file cannot
 * be read: each side then falls back to its own, as before, and says why on its own.
 */
export function createSharedProviderLimiter(
  plan: MonitoringRuntimePlan,
  now: () => Date,
  logger?: ApiLogger,
): ProviderRateLimiter | undefined {
  if (!plan.enabled || plan.env === null) return undefined;
  try {
    return providerRateLimiter(monitoringTiers(), now);
  } catch (error) {
    logger?.warn('monitoring.provider-limiter-unavailable', { error: describeError(error) });
    return undefined;
  }
}

export function startMonitoring(
  plan: MonitoringRuntimePlan,
  deps: StartMonitoringDeps,
): StartedMonitoring {
  // The subscription sweeps are not started here: index.ts starts them whether or not
  // monitoring is on, and a second set of timers would only repeat their work.
  if (plan.scheduler && plan.env !== null) {
    const { providerLimiter, ...rest } = deps;
    return startMonitoringTimers({
      ...rest,
      env: plan.env,
      ...(providerLimiter === undefined ? {} : { limiter: providerLimiter }),
    });
  }
  return { stop: () => undefined };
}
