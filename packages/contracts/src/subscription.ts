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

/** `addon-refused`: the payment of an extra-site add-on that could not be attached and is being refunded. */
export const SUBSCRIPTION_PAYMENT_KINDS = [
  'initial',
  'renewal',
  'proration',
  'addon',
  'addon-refused',
] as const;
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

/** The publication date of an exchange rate, `YYYY-MM-DD`; shown to the visitor, never compared. */
const fxRateDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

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
  // Both fields are optional so that offers built without them stay valid.
  /** Units of local currency per USD; a currency without a fresh rate is null. */
  fx: z
    .object({
      uah: z
        .object({
          perUsd: z.number().positive(),
          rateDate: fxRateDateSchema,
          source: z.literal('NBU'),
        })
        .nullable(),
      pln: z
        .object({
          perUsd: z.number().positive(),
          rateDate: fxRateDateSchema,
          source: z.literal('NBP'),
        })
        .nullable(),
    })
    .nullable()
    .optional(),
  /** Whether the free snapshot can be asked for. The API always sends it. */
  snapshotAvailable: z.boolean().optional(),
});
export type SubscriptionOffers = z.infer<typeof subscriptionOffersSchema>;

// ---------------------------------------------------------------------------
// The subscription API of the cabinet (GET/POST /monitoring/subscription...).
// ---------------------------------------------------------------------------

/** The renewal terms the checkout shows; recorded with the customer's consent. */
export const RENEWAL_TERMS_VERSION = 'monitoring-renewal-terms-v1';

export const SUBSCRIPTION_ACCESS_STATES = ['active', 'grace', 'none'] as const;

/** Which sites and questions stay active when a plan gets smaller. The rest is paused, never deleted. */
export const subscriptionKeepChoiceSchema = z.object({
  siteIds: z.array(z.string().min(1)).max(100),
  questionIds: z.array(z.string().min(1)).max(1000),
});
export type SubscriptionKeepChoice = z.infer<typeof subscriptionKeepChoiceSchema>;

export const subscriptionCheckoutInputSchema = z.object({
  kind: z.enum(SUBSCRIPTION_CHECKOUT_KINDS).default('base'),
  tier: z.enum(SUBSCRIPTION_TIERS),
  billingPeriod: z.enum(SUBSCRIPTION_BILLING_PERIODS),
  /** Extra sites for an `extra-sites` checkout; ignored for a base plan. */
  units: z.number().int().min(1).max(50).default(1),
  /** The customer accepted the monitoring processing notice of this version. */
  noticeVersion: z.string().min(1).max(100),
  /** The renewal terms shown next to the price (period, automatic renewal, how to cancel). */
  renewalTermsVersion: z.string().min(1).max(100),
  /** EU consumers: consent to start the service now, which ends the withdrawal right. */
  expressStartConsent: z.literal(true),
  clientKey: z.string().min(8).max(100).optional(),
});
export type SubscriptionCheckoutInput = z.infer<typeof subscriptionCheckoutInputSchema>;

export const subscriptionCheckoutResultSchema = z.object({
  reference: z.string(),
  checkoutUrl: z.string(),
  expiresAt: z.string(),
});
export type SubscriptionCheckoutResult = z.infer<typeof subscriptionCheckoutResultSchema>;

export const subscriptionPlanChangeInputSchema = z.object({
  tier: z.enum(SUBSCRIPTION_TIERS),
  /** Required on a downgrade that leaves more sites or questions than the new plan allows. */
  keep: subscriptionKeepChoiceSchema.optional(),
});
export type SubscriptionPlanChangeInput = z.infer<typeof subscriptionPlanChangeInputSchema>;

export const subscriptionExtraSitesInputSchema = z.object({
  /** The number of extra sites wanted in total; 0 ends the add-on at the end of its period. */
  units: z.number().int().min(0).max(50),
});
export type SubscriptionExtraSitesInput = z.infer<typeof subscriptionExtraSitesInputSchema>;

export const subscriptionRefundKinds = ['full-14-day', 'annual-prorata'] as const;

export const subscriptionViewSchema = z.object({
  terms: z.object({ renewalTermsVersion: z.string(), noticeVersion: z.string() }),
  subscription: z
    .object({
      tier: z.enum(SUBSCRIPTION_TIERS),
      billingPeriod: z.enum(SUBSCRIPTION_BILLING_PERIODS),
      status: z.enum(SUBSCRIPTION_STATUSES),
      accessState: z.enum(SUBSCRIPTION_ACCESS_STATES),
      currentPeriodEnd: z.string(),
      /** The end of the grace window while a payment is overdue. */
      graceEndsAt: z.string().nullable(),
      cancelAtPeriodEnd: z.boolean(),
      siteLimit: z.number().int(),
      questionLimit: z.number().int(),
      extraSiteUnits: z.number().int(),
      pendingExtraSiteUnits: z.number().int().nullable(),
      addonStatus: z.string().nullable(),
      /** When the extra sites' own billing period ends: they end, or a decrease starts, on this date. */
      addonCurrentPeriodEnd: z.string().nullable().optional(),
      /** True when the extra sites are overdue with no paid time left: removing them ends them at once. */
      addonLapsed: z.boolean().optional(),
      pendingTier: z.enum(SUBSCRIPTION_TIERS).nullable(),
      pendingChangeAt: z.string().nullable(),
      /** True from the moment a downgrade was sent to the payment provider until the period ends. */
      planChangeLocked: z.boolean(),
      canResume: z.boolean(),
      refund: z
        .object({
          kind: z.enum(subscriptionRefundKinds),
          /** Monthly plans inside 14 days of the first payment get the money back at once. */
          automatic: z.boolean(),
          requested: z.boolean(),
        })
        .nullable(),
    })
    .nullable(),
  openCheckout: z
    .object({
      reference: z.string(),
      kind: z.enum(SUBSCRIPTION_CHECKOUT_KINDS),
      tier: z.enum(SUBSCRIPTION_TIERS),
      billingPeriod: z.enum(SUBSCRIPTION_BILLING_PERIODS),
      checkoutUrl: z.string().nullable(),
      expiresAt: z.string(),
    })
    .nullable(),
  /**
   * Set only by a resume that brought the base plan back while the extra-site add-on's
   * own resume failed: the view is the updated one, and the customer can ask again.
   */
  addonResumeFailed: z.boolean().optional(),
});
export type SubscriptionView = z.infer<typeof subscriptionViewSchema>;

export const subscriptionPortalResultSchema = z.object({
  url: z.string(),
  expiresAt: z.string().nullable(),
});
export type SubscriptionPortalResult = z.infer<typeof subscriptionPortalResultSchema>;

/** What a downgrade dialog lets the customer choose from: their own active sites and questions. */
export const subscriptionKeepCandidatesSchema = z.object({
  sites: z.array(z.object({ id: z.string(), name: z.string(), domain: z.string() })),
  questions: z.array(z.object({ id: z.string(), monitoredSiteId: z.string(), text: z.string() })),
});
export type SubscriptionKeepCandidates = z.infer<typeof subscriptionKeepCandidatesSchema>;
