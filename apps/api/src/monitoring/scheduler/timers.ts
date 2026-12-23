// Placeholder for the monitoring scheduler and worker timers.
// The queue package replaces this file; until then the emergency stop
// (MONITORING_SCHEDULER_ENABLED) has nothing to stop and no paid call is made.

import type { PrismaClient } from '@prisma/client';

import type { MonitoringEnv } from '../config.ts';

export interface MonitoringTimersDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly env: MonitoringEnv;
}

export interface MonitoringTimers {
  stop(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- placeholder signature the owning package fills in
export function startMonitoringTimers(_deps: MonitoringTimersDeps): MonitoringTimers {
  return { stop: () => undefined };
}
