// Vocabulary of the AI visibility monitoring subscription.
//
// `Plan` (Free / Basic / Complete) stays closed: it has dozens of exhaustive
// consumers, and a subscription is not a one-time scan. The subscription has its
// own tier vocabulary instead, and a monthly full scan under a subscription is
// still a Basic or Complete scan (see MONITORING_GRANT_SCAN_PLANS).

import { z } from 'zod';

export const SUBSCRIPTION_TIERS = ['Monitor', 'Pro', 'Agency'] as const;
export type SubscriptionTier = (typeof SUBSCRIPTION_TIERS)[number];

export function isSubscriptionTier(value: unknown): value is SubscriptionTier {
  return (SUBSCRIPTION_TIERS as readonly unknown[]).includes(value);
}

export const SUBSCRIPTION_BILLING_PERIODS = ['month', 'year'] as const;
export type SubscriptionBillingPeriod = (typeof SUBSCRIPTION_BILLING_PERIODS)[number];

export const SUBSCRIPTION_STATUSES = [
  'incomplete',
  'active',
  'past_due',
  'scheduled_cancel',
  'canceled',
  'paused',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** A subscription in one of these states can never come back; it frees the account's live slot. */
export const TERMINAL_SUBSCRIPTION_STATUSES = [
  'canceled',
] as const satisfies readonly SubscriptionStatus[];

export const SUBSCRIPTION_CHECKOUT_KINDS = ['base', 'extra-sites'] as const;
export type SubscriptionCheckoutKind = (typeof SUBSCRIPTION_CHECKOUT_KINDS)[number];

export const SUBSCRIPTION_CHECKOUT_STATUSES = [
  'created',
  'completed',
  'rejected',
  'expired',
] as const;
export type SubscriptionCheckoutStatus = (typeof SUBSCRIPTION_CHECKOUT_STATUSES)[number];

export const SUBSCRIPTION_PAYMENT_KINDS = ['initial', 'renewal', 'proration', 'addon'] as const;
export type SubscriptionPaymentKind = (typeof SUBSCRIPTION_PAYMENT_KINDS)[number];

/** The scan a monthly grant runs: Basic for Monitor, Complete for Pro and Agency. */
export const MONITORING_GRANT_SCAN_PLANS = ['Basic', 'Complete'] as const;
export type MonitoringGrantScanPlan = (typeof MONITORING_GRANT_SCAN_PLANS)[number];

export const MONITORING_REPORT_KINDS = ['none', 'pdf', 'branded-pdf'] as const;
export type MonitoringReportKind = (typeof MONITORING_REPORT_KINDS)[number];

/** One tier as the pricing page and the cabinet describe it. Money is in USD cents. */
export const subscriptionTierOfferSchema = z.object({
  tier: z.enum(SUBSCRIPTION_TIERS),
  priceMonthlyCents: z.number().int().positive(),
  priceAnnualCents: z.number().int().positive(),
  siteLimit: z.number().int().positive(),
  questionLimit: z.number().int().positive(),
  weeklyQuestions: z.number().int().positive(),
  monthlyRotationQuestions: z.number().int().nonnegative(),
  claudeQuestions: z.number().int().nonnegative(),
  competitorLimit: z.number().int().positive(),
  scanPlan: z.enum(MONITORING_GRANT_SCAN_PLANS),
  report: z.enum(MONITORING_REPORT_KINDS),
  /** Whether a Creem product is configured for each period; missing means the offer is hidden. */
  availableMonthly: z.boolean(),
  availableAnnual: z.boolean(),
});
export type SubscriptionTierOffer = z.infer<typeof subscriptionTierOfferSchema>;

/** The `subscriptions` block of GET /billing/prices; null while monitoring is off. */
export const subscriptionOffersSchema = z.object({
  currency: z.literal('USD'),
  tiers: z.array(subscriptionTierOfferSchema),
  extraSite: z.object({
    priceMonthlyCents: z.number().int().positive(),
    priceAnnualCents: z.number().int().positive(),
    availableMonthly: z.boolean(),
    availableAnnual: z.boolean(),
  }),
});
export type SubscriptionOffers = z.infer<typeof subscriptionOffersSchema>;
