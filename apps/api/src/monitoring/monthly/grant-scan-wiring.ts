// What the scan worker needs to run a monthly grant scan: where its provider calls are
// accounted, and (in a QA process only) how it reaches the fixture site.
//
// Every piece here is a way of failing closed. With monitoring off, with the scheduler's
// emergency stop on, or with scan models whose bound does not fit the grant budgets, this
// returns nothing, and a grant scan keeps the worker's default ledger, which refuses every
// paid call. A grant scan can therefore never spend through a process that was not asked to.

import { mockRoutingProvider, type AiProvider } from '@fluxradar/ai';
import type { PrismaClient } from '@prisma/client';

import { createMailer, type Mailer } from '../../email/mailer.ts';
import { describeError, type ApiLogger } from '../../http/logger.ts';
import { readIntegrationConfig } from '../../integrations/config.ts';
import type { WorkerCrawlOptions, WorkerDeps } from '../../orchestrator/deps.ts';
import { defaultGeoFixtures, GEO_VISIBILITY_PROVIDERS } from '../../orchestrator/geo.ts';
import type { GrantSpendDeps } from '../ai-factory.ts';
import { monitoringPrices, monitoringTiers } from '../config.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { createOwnerAlerter, type OwnerAlerter } from '../costs/owner-alert.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { createSpendEstimator } from '../costs/request-bound.ts';
import { healthCrawlOptions } from '../health/health-options.ts';
import type { ProviderRateLimiter } from '../queue/provider-limiter.ts';
import type { MonitoringRuntimePlan } from '../runtime-plan.ts';
import {
  checkGrantScanBounds,
  type GrantScanBoundCheck,
  type GrantScanModels,
} from './grant-capabilities.ts';

export interface GrantScanWiringOptions {
  readonly plan: MonitoringRuntimePlan;
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly logger: ApiLogger;
  /** The process's one mailer, for the owner alert when grant scans turn themselves off. */
  readonly mailer?: Mailer | undefined;
  readonly providerLimiter?: ProviderRateLimiter | undefined;
  /** Where the scan models come from; the process environment when omitted. */
  readonly environment?: NodeJS.ProcessEnv | undefined;
}

export type GrantScanWorkerDeps = Pick<WorkerDeps, 'grantSpend'> & {
  /** Wraps the default factory: grant scans in fake mode get the fake provider; others unchanged. */
  readonly wrapCreateAiProvider?: (
    inner: WorkerDeps['createAiProvider'],
  ) => WorkerDeps['createAiProvider'];
  /**
   * QA only (never production): grant scans crawl the fixture origin. It carries
   * `dangerouslyAllowLoopback`, which the scan worker applies to the whole process, so this
   * exists for the local QA process and for no other.
   */
  readonly crawl?: WorkerCrawlOptions;
};

/** The two scan models a grant scan can ask: Claude and ChatGPT (the default consent). */
export function grantScanModelsOf(
  environment: NodeJS.ProcessEnv | undefined = process.env,
): GrantScanModels {
  const config = readIntegrationConfig(environment);
  return { anthropic: config.anthropicModel, openai: config.openAiModel };
}

/** Whether grant scans may run with the models the environment configures (M9). */
export function currentGrantScanBoundCheck(
  environment?: NodeJS.ProcessEnv | undefined,
): GrantScanBoundCheck {
  return checkGrantScanBounds({
    models: grantScanModelsOf(environment),
    prices: createPriceTable(monitoringPrices().models),
    tiers: monitoringTiers(),
  });
}

export const GRANT_SCANS_OFF_ALERT_KIND = 'grant-scans-off-alert';

/**
 * Tells the owner once per UTC day that grant scans are off. The marker is a finished job
 * row, written first: of two processes (or a boot and a handler) racing for the day, exactly
 * one inserts it and sends the mail. False means the day was already told.
 */
export async function alertGrantScansOffOnce(deps: {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly alerter: OwnerAlerter;
  readonly reason: string;
}): Promise<boolean> {
  const at = deps.now();
  const day = at.toISOString().slice(0, 10);
  const { count } = await deps.prisma.monitoringJob.createMany({
    data: [
      {
        kind: GRANT_SCANS_OFF_ALERT_KIND,
        dedupKey: `${GRANT_SCANS_OFF_ALERT_KIND}:${day}`,
        status: 'done',
        statusReason: 'marker',
        notBefore: at,
        finishedAt: at,
      },
    ],
    skipDuplicates: true,
  });
  if (count !== 1) return false;
  await deps.alerter.alert({
    key: GRANT_SCANS_OFF_ALERT_KIND,
    subject: 'Monthly scans are off: the scan models do not fit the grant budgets',
    detail: {
      reason: deps.reason,
      day,
      effect: 'every monthly scan is skipped and no grant scan can spend',
    },
  });
  return true;
}

function fakeGrantScanProvider(
  scan: Parameters<WorkerDeps['createAiProvider']>[0],
  profileName: string,
  models: GrantScanModels,
): AiProvider {
  return mockRoutingProvider(
    defaultGeoFixtures(profileName, new URL(scan.domain).hostname),
    [...GEO_VISIBILITY_PROVIDERS, 'google', 'perplexity'],
    // Priced ids, so the estimator can price what the fake "answers" (a model it cannot
    // price would be refused, and QA would learn nothing about the real bounds).
    { modelIds: { anthropic: models.anthropic, openai: models.openai } },
  );
}

function qaCrawlOptions(
  plan: MonitoringRuntimePlan,
  environment: NodeJS.ProcessEnv | undefined,
): WorkerCrawlOptions | undefined {
  if (plan.env === null) return undefined;
  const nodeEnv = plan.env.nodeEnv ?? environment?.NODE_ENV ?? undefined;
  // The same parser the health crawl uses (678-0): loopback origins only, null in production.
  const health = healthCrawlOptions(plan.env, nodeEnv);
  if (health === null) return undefined;
  return {
    dangerouslyAllowLoopback: true,
    originOverride: (scan) => {
      if (scan.monitoringGrantKey === null) return scan.domain;
      const mapped =
        health.originOverride(new URL(scan.domain).hostname) ?? health.originOverride(scan.domain);
      return mapped ?? scan.domain;
    },
  };
}

export function grantScanWorkerDeps(options: GrantScanWiringOptions): GrantScanWorkerDeps {
  const { plan, prisma, now, logger } = options;
  // Off means off: the scheduler's emergency stop also stops grant scans that are already queued.
  if (!plan.enabled || !plan.scheduler || plan.env === null) return {};
  const { env } = plan;

  const check = currentGrantScanBoundCheck(options.environment);
  const alerter = createOwnerAlerter({
    logger,
    mailer: options.mailer ?? createMailer(),
    ownerEmail: env.ownerAlertEmail,
  });
  if (!check.ok) {
    logger.error('monitoring grant scans are off: the scan models do not fit the grant budgets', {
      reason: check.reason,
    });
    void alertGrantScansOffOnce({ prisma, now, alerter, reason: check.reason }).catch(
      (error: unknown) => {
        logger.error('the grant scans off alert failed', { error: describeError(error) });
      },
    );
    return {};
  }

  const grantSpend: GrantSpendDeps = {
    ledger: new DbSpendLedger({
      prisma,
      now,
      dailyCapMicroUsd: env.dailyCapMicroUsd,
      snapshotDailyCapMicroUsd: env.snapshotDailyCapMicroUsd,
      alerter,
      graceDays: env.graceDays,
      tiers: monitoringTiers(),
    }),
    estimator: createSpendEstimator(),
    onEvent: (event) => {
      // A settlement that failed leaves the money at its reserved bound: safe, and worth a look.
      if (event.type === 'settle-failed') {
        logger.warn('monitoring.grant-scan.settle-failed', {
          reservationId: event.reservation.id,
          error: describeError(event.error),
        });
      }
    },
  };
  const crawl = qaCrawlOptions(plan, options.environment);
  const models = grantScanModelsOf(options.environment);
  const isFake = plan.providers === 'fake' && env.nodeEnv !== 'production';
  return {
    grantSpend,
    ...(isFake
      ? {
          wrapCreateAiProvider:
            (inner: WorkerDeps['createAiProvider']): WorkerDeps['createAiProvider'] =>
            (scan, profile) =>
              scan.monitoringGrantKey === null
                ? inner(scan, profile)
                : fakeGrantScanProvider(scan, profile.name, models),
        }
      : {}),
    ...(crawl === undefined ? {} : { crawl }),
  };
}
