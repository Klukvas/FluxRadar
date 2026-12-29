// What FAQ drafts need to spend money: a provider for `models.draft` behind the rate limiter,
// the database spend ledger with the HTTP lock timeout, and the price-based estimator.
// Mirrors generation-deps.ts.
//
// Two ways to end up with no FAQ drafts at all, both failing closed (schema and llms.txt
// drafts are free and stay):
//   * monitoring is off or its environment is invalid;
//   * the configured MONITORING_DRAFT_MODEL is unpriced, or 12 of its FAQ requests would not
//     fit the smallest generation row (70,000 micro-USD): drafts must never starve question
//     generation (like D-C55). That is logged and the owner is told once per UTC day.
// Fake mode never builds the configured provider: it answers from fake-drafts.ts.

import type { PrismaClient } from '@prisma/client';
import type { AiProvider, SpendEstimator, SpendGuardEvent, SpendLedger } from '@fluxradar/ai';

import { createMailer, type Mailer } from '../../email/mailer.ts';
import { describeError, stdoutLogger, type ApiLogger } from '../../http/logger.ts';
import { createMonitoringProvider } from '../ai-factory.ts';
import { monitoringPrices, monitoringTiers, type MonitoringTiersConfig } from '../config.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { createOwnerAlerter, type OwnerAlerter } from '../costs/owner-alert.ts';
import { createPriceTable, type PriceTable } from '../costs/pricing.ts';
import { createSpendEstimator, requestBoundMicroUsd } from '../costs/request-bound.ts';
import { HTTP_LEDGER_LOCK_TIMEOUT_MS } from '../generation-deps.ts';
import {
  RateLimitedProvider,
  providerRateLimiter,
  type ProviderRateLimiter,
} from '../queue/provider-limiter.ts';
import type { MonitoringRuntimePlan } from '../runtime-plan.ts';
import { fakeDraftProvider } from './fake-drafts.ts';
import { buildFaqDraftRequest } from './prompts.ts';

/** FAQ drafts a site may make in a service month, as the bound check counts them (10 + 2 generations). */
export const FAQ_BOUND_MULTIPLIER = 12;
export const FAQ_DRAFTS_OFF_ALERT_KIND = 'faq-drafts-off-alert';

export interface FaqDraftDeps {
  readonly provider: AiProvider;
  readonly ledger: SpendLedger;
  readonly estimator: SpendEstimator;
  readonly onEvent?: (event: SpendGuardEvent) => void;
}

export interface DraftDeps {
  /** Null when FAQ drafts are off; the reason says why. */
  readonly faq: FaqDraftDeps | null;
  readonly faqOffReason: string | null;
  /** Tells the owner that FAQ drafts are off, at most once per UTC day. Never throws. */
  readonly alertFaqOff: () => Promise<void>;
}

export type FaqBoundCheck =
  | { readonly ok: true; readonly boundMicroUsd: number }
  | { readonly ok: false; readonly reason: string; readonly boundMicroUsd: number | null };

/** The smallest generation row of any tier or extra site: the one the check must fit. */
function smallestGenerationBudget(tiers: MonitoringTiersConfig): number {
  return Math.min(
    ...Object.values(tiers.tiers).map((tier) => tier.generationBudgetMicroUsd),
    tiers.extraSite.generationBudgetMicroUsd,
  );
}

/** The most one FAQ draft request can cost on `modelId`, or null when the model is unpriced. */
export function faqDraftBoundMicroUsd(modelId: string, prices: PriceTable): number | null {
  const price = prices.priceFor(modelId);
  if (price === null) return null;
  return requestBoundMicroUsd(
    buildFaqDraftRequest(
      {
        language: 'en',
        brand: 'bound',
        domain: 'bound.example',
        niche: null,
        city: null,
        services: null,
        questions: [],
        page: null,
      },
      'bound',
    ),
    price,
  );
}

export function checkFaqDraftBound(input: {
  readonly modelId: string;
  readonly prices: PriceTable;
  readonly tiers: MonitoringTiersConfig;
}): FaqBoundCheck {
  const bound = faqDraftBoundMicroUsd(input.modelId, input.prices);
  if (bound === null) {
    return {
      ok: false,
      reason: `the draft model "${input.modelId}" has no price`,
      boundMicroUsd: null,
    };
  }
  const budget = smallestGenerationBudget(input.tiers);
  if (FAQ_BOUND_MULTIPLIER * bound > budget) {
    return {
      ok: false,
      reason: `${String(FAQ_BOUND_MULTIPLIER)} x ${String(bound)} micro-USD per FAQ draft is above the generation budget of ${String(budget)}`,
      boundMicroUsd: bound,
    };
  }
  return { ok: true, boundMicroUsd: bound };
}

const checksByModel = new Map<string, FaqBoundCheck>();

/**
 * The bound check for one draft model, worked out once per process: the tier and price files
 * do not change while it runs, and the action list asks on every read. Routes and the action
 * list both come through here, so they always agree. Never throws: a tier or price file that
 * cannot be read means FAQ drafts are off, with the reason (and is asked again next time).
 */
export function faqDraftCheckFor(modelId: string): FaqBoundCheck {
  const known = checksByModel.get(modelId);
  if (known !== undefined) return known;
  try {
    const check = checkFaqDraftBound({
      modelId,
      prices: createPriceTable(monitoringPrices().models),
      tiers: monitoringTiers(),
    });
    checksByModel.set(modelId, check);
    return check;
  } catch (error) {
    return {
      ok: false,
      reason: `the monitoring tier or price files cannot be read: ${describeError(error)}`,
      boundMicroUsd: null,
    };
  }
}

/**
 * Whether FAQ drafts can spend at all for this process: monitoring is on and the plan's draft model
 * passes the bound check. The one answer the action list and the draft routes both build on, so a
 * button the list offers is never refused by the routes (and the reverse). The one exception is the
 * scheduler's emergency stop: the button stays, and pressing it says drafts are paused.
 */
export function faqDraftsEnabledFor(plan: MonitoringRuntimePlan): boolean {
  return plan.enabled && plan.env !== null && faqDraftCheckFor(plan.env.models.draft).ok;
}

/** Forgets the memoised checks; for tests that change the files or the prices. */
export function resetFaqDraftChecks(): void {
  checksByModel.clear();
}

/**
 * Tells the owner once per UTC day that FAQ drafts are off. The marker row is written first,
 * so of two processes racing for the day exactly one sends the mail.
 */
export async function alertFaqDraftsOffOnce(deps: {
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
        kind: FAQ_DRAFTS_OFF_ALERT_KIND,
        dedupKey: `${FAQ_DRAFTS_OFF_ALERT_KIND}:${day}`,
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
    key: FAQ_DRAFTS_OFF_ALERT_KIND,
    subject: 'FAQ drafts are off: the draft model does not fit the generation budget',
    detail: {
      reason: deps.reason,
      day,
      effect: 'customers can still make schema and llms.txt drafts; FAQ drafts are refused',
    },
  });
  return true;
}

export interface DraftDepsOptions {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly plan: MonitoringRuntimePlan;
  readonly logger?: ApiLogger;
  readonly mailer?: Mailer;
  readonly limiter?: ProviderRateLimiter;
  /** Test seams: a provider, a ledger or an alerter to use instead of the configured ones. */
  readonly provider?: AiProvider;
  readonly ledger?: SpendLedger;
  readonly alerter?: OwnerAlerter;
}

function offDeps(reason: string, alertFaqOff: () => Promise<void>): DraftDeps {
  return { faq: null, faqOffReason: reason, alertFaqOff };
}

export function createDraftDeps(options: DraftDepsOptions): DraftDeps {
  const { plan, prisma, now } = options;
  const logger = options.logger ?? stdoutLogger;
  if (!plan.enabled || plan.env === null) {
    return offDeps('monitoring is off', () => Promise.resolve());
  }
  const { env } = plan;
  const alerter =
    options.alerter ??
    createOwnerAlerter({
      logger,
      mailer: options.mailer ?? createMailer(),
      ownerEmail: env.ownerAlertEmail,
    });
  const check = faqDraftCheckFor(env.models.draft);
  if (!check.ok) {
    logger.error('monitoring FAQ drafts are off: the draft model does not fit the budget', {
      reason: check.reason,
    });
    const alertFaqOff = async (): Promise<void> => {
      try {
        await alertFaqDraftsOffOnce({ prisma, now, alerter, reason: check.reason });
      } catch (error) {
        logger.error('the FAQ drafts off alert failed', { error: describeError(error) });
      }
    };
    void alertFaqOff();
    return offDeps(check.reason, alertFaqOff);
  }

  const tiers = monitoringTiers();
  const limiter = options.limiter ?? providerRateLimiter(tiers, now);
  const ledger =
    options.ledger ??
    new DbSpendLedger({
      prisma,
      now,
      dailyCapMicroUsd: env.dailyCapMicroUsd,
      snapshotDailyCapMicroUsd: env.snapshotDailyCapMicroUsd,
      alerter,
      graceDays: env.graceDays,
      tiers,
      lockTimeoutMs: HTTP_LEDGER_LOCK_TIMEOUT_MS,
    });
  const provider =
    options.provider ??
    (plan.providers === 'fake'
      ? new RateLimitedProvider(fakeDraftProvider(env.models.draft), limiter)
      : createMonitoringProvider({ mode: 'real', models: env.models, limiter }));
  return {
    faq: { provider, ledger, estimator: createSpendEstimator() },
    faqOffReason: null,
    alertFaqOff: () => Promise.resolve(),
  };
}
