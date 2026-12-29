// What every area of the monitoring surface (alerts, Telegram, actions, drafts, reports)
// is handed by the router. One shape for all of them, so a new dependency is added here
// once instead of in five signatures.

import type { PrismaClient } from '@prisma/client';

import type { RequestRateLimiter } from '../auth/rate-limit.ts';
import type { Mailer } from '../email/mailer.ts';
import type { ApiLogger } from '../http/logger.ts';
import type { ProviderRateLimiter } from './queue/provider-limiter.ts';
import type { MonitoringRuntimePlan } from './runtime-plan.ts';

export interface MonitoringAreaDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly plan: MonitoringRuntimePlan;
  /** Days a past-due subscription keeps its access. */
  readonly graceDays: number;
  /** The base of every link in a notification (FRONTEND_ORIGIN). */
  readonly frontendOrigin: string;
  /** The one limiter of the whole monitoring surface, when the process has one. */
  readonly requestRateLimiter?: RequestRateLimiter;
  readonly logger?: ApiLogger;
  readonly mailer?: Mailer;
  /** The process's provider limiter, shared with the worker. */
  readonly providerLimiter?: ProviderRateLimiter;
}
