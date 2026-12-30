// The worker facilities the API process runs scans with. The request path and
// the queue drain build them here, so both get the same runners and ceilings.

import type { PrismaClient, Scan, SiteProfile } from '@prisma/client';

import type { ApiLogger } from '../http/logger.ts';
import { createBingDataRunner } from '../integrations/bing/runner.ts';
import { createGoogleDataRunner } from '../integrations/google/runner.ts';
import { createDefaultPerformanceRunner } from '../integrations/performance/index.ts';
import type { WorkerDeps } from './deps.ts';
import { createDefaultAiProvider } from './geo.ts';
import { createRenderRuntime } from './render-config.ts';

/** Test seams; an absent one is the production implementation. */
type WorkerOverrides = Partial<
  Pick<
    WorkerDeps,
    | 'createAiProvider'
    | 'createPerformanceRunner'
    | 'createGoogleDataRunner'
    | 'createRenderRuntime'
    | 'createBingDataRunner'
    | 'crawl'
  >
>;

export interface BuildWorkerDepsOptions {
  readonly prisma: PrismaClient;
  readonly logger: ApiLogger;
  readonly now: () => Date;
  readonly freeCheckAllowedOrigins: ReadonlySet<string>;
  readonly freeGeoPreviewDailyLimit: number;
  /** The locations the launch is checked against. */
  readonly egressLocations: NonNullable<WorkerDeps['egressLocations']>;
  readonly overrides?: WorkerOverrides;
}

export function buildWorkerDeps(options: BuildWorkerDepsOptions): WorkerDeps {
  const { prisma, logger, now, overrides = {} } = options;
  return {
    prisma,
    logger,
    now,
    freeCheckAllowedOrigins: options.freeCheckAllowedOrigins,
    freeGeoPreviewDailyLimit: options.freeGeoPreviewDailyLimit,
    createAiProvider:
      overrides.createAiProvider ??
      ((scan: Scan, profile: SiteProfile) =>
        createDefaultAiProvider(profile.name, new URL(scan.domain).hostname)),
    createPerformanceRunner:
      overrides.createPerformanceRunner ?? (() => createDefaultPerformanceRunner()),
    createGoogleDataRunner:
      overrides.createGoogleDataRunner ??
      (() => createGoogleDataRunner({ prisma, now, requestOptions: { logger } })),
    createRenderRuntime: overrides.createRenderRuntime ?? (() => createRenderRuntime()),
    createBingDataRunner:
      overrides.createBingDataRunner ??
      (() => createBingDataRunner({ prisma, now, requestOptions: { logger } })),
    ...(overrides.crawl !== undefined ? { crawl: overrides.crawl } : {}),
    egressLocations: options.egressLocations,
  };
}
