// One handler module per job kind. The scheduler creates only the kinds whose
// module says `scheduled = true`, so a package that has not shipped its handler
// cannot have work queued for it.

import * as alertsDigest from '../alerts/digest-job.ts';
import * as healthCheck from '../health/health-job.ts';
import * as monthlyScan from '../monthly/monthly-scan-job.ts';
import * as visibilityRun from '../runs/visibility-job.ts';
import * as visibilitySnapshot from '../snapshot/snapshot-job.ts';
import type { MonitoringJobHandler } from './handler-types.ts';
import type { MonitoringJobKind } from './job-store.ts';

export interface HandlerModule {
  readonly scheduled: boolean;
  readonly handle: MonitoringJobHandler;
}

export type HandlerModules = Readonly<Record<MonitoringJobKind, HandlerModule>>;

export const HANDLER_MODULES: HandlerModules = {
  'visibility-run': visibilityRun,
  'health-check': healthCheck,
  'weekly-digest': alertsDigest,
  'monthly-scan': monthlyScan,
  'visibility-snapshot': visibilitySnapshot,
};

export type HandlerRegistry = Readonly<Partial<Record<MonitoringJobKind, MonitoringJobHandler>>>;

export function handlerRegistry(modules: HandlerModules = HANDLER_MODULES): HandlerRegistry {
  return Object.fromEntries(
    Object.entries(modules).map(([kind, module]) => [kind, module.handle]),
  ) as HandlerRegistry;
}

/** The kinds the scheduler may create jobs for. */
export function scheduledKinds(
  modules: HandlerModules = HANDLER_MODULES,
): ReadonlySet<MonitoringJobKind> {
  return new Set(
    (Object.entries(modules) as Array<[MonitoringJobKind, HandlerModule]>)
      .filter(([, module]) => module.scheduled)
      .map(([kind]) => kind),
  );
}
