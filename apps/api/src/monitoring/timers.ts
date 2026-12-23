// What `startServer` starts for monitoring, and how it stops again. One entry
// point, so a process that has monitoring switched off starts nothing.

import type { PrismaClient } from '@prisma/client';

import type { Mailer } from '../email/mailer.ts';
import type { ApiLogger } from '../http/logger.ts';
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
}

export function startMonitoring(
  plan: MonitoringRuntimePlan,
  deps: StartMonitoringDeps,
): StartedMonitoring {
  // The subscription sweeps are not started here: index.ts starts them whether or not
  // monitoring is on, and a second set of timers would only repeat their work.
  if (plan.scheduler && plan.env !== null) {
    return startMonitoringTimers({ ...deps, env: plan.env });
  }
  return { stop: () => undefined };
}
