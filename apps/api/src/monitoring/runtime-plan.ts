// What this process does about monitoring, decided once from the environment.
//
// With no MONITORING_* variable set the plan is "everything off": no routes (404),
// no scheduler, no pricing block, no navigation entry. Webhooks for subscriptions
// that already exist are NOT governed by this plan - payment state is money truth
// and is processed whether or not the feature is switched on.

import {
  monitoringConfigFileProblems,
  readMonitoringEnv,
  type MonitoringEnv,
  type MonitoringProviderMode,
} from './config.ts';

export interface MonitoringRuntimePlan {
  /** Customer routes, the pricing block and the navigation entry. */
  readonly enabled: boolean;
  /**
   * The emergency stop. False: no scheduler, no worker, and no paid monitoring call starts from a
   * request either (question generation and drafts refuse; free snapshots are paused).
   */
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
  // An enabled feature with unreadable tier or price files would fail on first
  // use, in the middle of a customer's request. Say so at boot instead and stay
  // off; production boot refuses outright (integrations/config.ts).
  if (parsed.enabled) {
    const fileProblems = monitoringConfigFileProblems();
    if (fileProblems.length > 0) return { ...OFF, problems: fileProblems };
  }
  return {
    enabled: parsed.enabled,
    scheduler: parsed.enabled && parsed.schedulerEnabled,
    snapshot: parsed.enabled && parsed.snapshotEnabled,
    providers: parsed.providers,
    env: parsed,
    problems: [],
  };
}
