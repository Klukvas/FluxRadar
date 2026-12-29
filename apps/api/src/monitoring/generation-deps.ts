// What question generation needs to spend money: a provider behind the rate
// limiter, the database spend ledger and the price-based estimator.
//
// Built only when monitoring is on and its environment is valid. Without it the
// questions service has no `generation` dependency and every generate request
// falls back to templates, which is also what an unconfigured provider does.

import type { PrismaClient } from '@prisma/client';
import type { AiProvider, SpendLedger } from '@fluxradar/ai';

import { createMailer, type Mailer } from '../email/mailer.ts';
import { stdoutLogger, type ApiLogger } from '../http/logger.ts';
import { createMonitoringProvider } from './ai-factory.ts';
import { monitoringTiers } from './config.ts';
import { DbSpendLedger } from './costs/budget.ts';
import { createOwnerAlerter } from './costs/owner-alert.ts';
import { createSpendEstimator } from './costs/request-bound.ts';
import type { QuestionGenerationDeps } from './questions/generate.ts';
import { providerRateLimiter, type ProviderRateLimiter } from './queue/provider-limiter.ts';
import type { MonitoringRuntimePlan } from './runtime-plan.ts';

/**
 * How long a customer's request waits behind a long account lock (a snapshot apply
 * holds it for up to 20 s) before the ledger answers `ledger-unavailable` and the
 * questions fall back to templates. Reserve only: settle and release keep the long
 * wait, because a settle that gave up would leave money stuck at its bound (D-C53).
 */
export const HTTP_LEDGER_LOCK_TIMEOUT_MS = 5_000;

export interface GenerationDepsOptions {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly plan: MonitoringRuntimePlan;
  readonly logger?: ApiLogger;
  readonly mailer?: Mailer;
  /** Test seams: a provider, a ledger or a limiter to use instead of the configured ones. */
  readonly provider?: AiProvider;
  readonly ledger?: SpendLedger;
  readonly limiter?: ProviderRateLimiter;
}

export function createQuestionGenerationDeps(
  options: GenerationDepsOptions,
): QuestionGenerationDeps | undefined {
  const { plan } = options;
  if (!plan.enabled || plan.env === null) return undefined;
  const { env } = plan;
  const logger = options.logger ?? stdoutLogger;
  const tiers = monitoringTiers();
  const limiter = options.limiter ?? providerRateLimiter(tiers, options.now);
  const ledger =
    options.ledger ??
    new DbSpendLedger({
      prisma: options.prisma,
      now: options.now,
      dailyCapMicroUsd: env.dailyCapMicroUsd,
      snapshotDailyCapMicroUsd: env.snapshotDailyCapMicroUsd,
      alerter: createOwnerAlerter({
        logger,
        mailer: options.mailer ?? createMailer(),
        ownerEmail: env.ownerAlertEmail,
      }),
      graceDays: env.graceDays,
      tiers,
      lockTimeoutMs: HTTP_LEDGER_LOCK_TIMEOUT_MS,
    });
  const provider =
    options.provider ??
    createMonitoringProvider({ mode: plan.providers, models: env.models, limiter });
  return { provider, ledger, estimator: createSpendEstimator() };
}
