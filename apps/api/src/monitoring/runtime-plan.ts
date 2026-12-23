// What this process does about monitoring, decided once from the environment.
//
// With no MONITORING_* variable set the plan is "everything off": no routes (404),
// no scheduler, no pricing block, no navigation entry. Webhooks for subscriptions
// that already exist are NOT governed by this plan - payment state is money truth
// and is processed whether or not the feature is switched on.

import { readMonitoringEnv, type MonitoringEnv, type MonitoringProviderMode } from './config.ts';

export interface MonitoringRuntimePlan {
  /** Customer routes, the pricing block and the navigation entry. */
  readonly enabled: boolean;
  /** The scheduler and the worker: every paid monitoring call. The emergency stop. */
  readonly scheduler: boolean;
  /** The free visibility snapshot. */
  readonly snapshot: boolean;
  readonly providers: MonitoringProviderMode;
  /** The validated variables; null when the environment is invalid. */
  readonly env: MonitoringEnv | null;
  /** Variable names and rules that failed, never values. Empty when fine. */
  readonly problems: readonly string[];
}

const OFF: MonitoringRuntimePlan = {
  enabled: false,
  scheduler: false,
  snapshot: false,
  providers: 'real',
  env: null,
  problems: [],
};

export function monitoringRuntimePlan(
  env: Readonly<Record<string, string | undefined>> = process.env,
): MonitoringRuntimePlan {
  const result = readMonitoringEnv(env);
  if (result.state === 'invalid') return { ...OFF, problems: result.problems };
  const parsed = result.env;
  return {
    enabled: parsed.enabled,
    scheduler: parsed.enabled && parsed.schedulerEnabled,
    snapshot: parsed.enabled && parsed.snapshotEnabled,
    providers: parsed.providers,
    env: parsed,
    problems: [],
  };
}
