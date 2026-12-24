// What the scan worker needs to run a monthly grant scan: where its provider calls are
// accounted, and (in a QA process only) how it reaches the fixture site.
// Stub: the grant-scan package fills it in. It returns nothing, so the worker keeps its
// fail-closed default and a grant scan can spend nothing.
/* eslint-disable @typescript-eslint/no-unused-vars -- stub signatures pinned for the owning package to fill in */

import type { PrismaClient } from '@prisma/client';

import type { WorkerCrawlOptions, WorkerDeps } from '../../orchestrator/deps.ts';
import type { Mailer } from '../../email/mailer.ts';
import type { ApiLogger } from '../../http/logger.ts';
import type { ProviderRateLimiter } from '../queue/provider-limiter.ts';
import type { MonitoringRuntimePlan } from '../runtime-plan.ts';

export interface GrantScanWiringOptions {
  readonly plan: MonitoringRuntimePlan;
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly logger: ApiLogger;
  /** The process's one mailer, for the mails a grant scan's result sends. */
  readonly mailer?: Mailer | undefined;
  readonly providerLimiter?: ProviderRateLimiter | undefined;
}

export type GrantScanWorkerDeps = Pick<WorkerDeps, 'grantSpend'> & {
  /** Wraps the default factory: grant scans in fake mode get the fake provider; others unchanged. */
  readonly wrapCreateAiProvider?: (
    inner: WorkerDeps['createAiProvider'],
  ) => WorkerDeps['createAiProvider'];
  /** QA only (never production): grant scans crawl the fixture origin. */
  readonly crawl?: WorkerCrawlOptions;
};

export function grantScanWorkerDeps(_options: GrantScanWiringOptions): GrantScanWorkerDeps {
  return {};
}
