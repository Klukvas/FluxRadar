// The `subscriptions` block of GET /billing/prices: what the pricing page and
// the cabinet may show. Prices and limits come from tiers.json; whether a period
// can be bought comes from which Creem product ids the deployment configured.

import { SUBSCRIPTION_TIERS, type SubscriptionOffers } from '@fluxradar/contracts';

import { monitoringTiers } from './config.ts';
import type { MonitoringRuntimePlan } from './runtime-plan.ts';

/** Null while monitoring is off, which is what keeps the public surface unchanged. */
export function subscriptionOffers(
  plan: MonitoringRuntimePlan,
  fx: SubscriptionOffers['fx'] = null,
): SubscriptionOffers | null {
  if (!plan.enabled || plan.env === null) return null;
  const { tiers, extraSite, currency } = monitoringTiers();
  const products = plan.env.creemProductIds;
  return {
    currency,
    tiers: SUBSCRIPTION_TIERS.map((tier) => {
      const config = tiers[tier];
      const key = tier.toUpperCase();
      return {
        tier,
        priceMonthlyCents: config.priceMonthlyCents,
        priceAnnualCents: config.priceAnnualCents,
        siteLimit: config.siteLimit,
        questionLimit: config.questionLimit,
        weeklyQuestions: config.weeklyQuestions,
        monthlyRotationQuestions: config.monthlyRotationQuestions,
        claudeQuestions: config.claudeQuestions,
        competitorLimit: config.competitorLimit,
        scanPlan: config.scanPlan,
        report: config.report,
        availableMonthly: products[`${key}_MONTHLY` as keyof typeof products] !== undefined,
        availableAnnual: products[`${key}_YEARLY` as keyof typeof products] !== undefined,
      };
    }),
    extraSite: {
      priceMonthlyCents: extraSite.priceMonthlyCents,
      priceAnnualCents: extraSite.priceAnnualCents,
      availableMonthly: products.EXTRA_SITE_MONTHLY !== undefined,
      availableAnnual: products.EXTRA_SITE_YEARLY !== undefined,
    },
    fx,
    snapshotAvailable: plan.snapshot,
  };
}
