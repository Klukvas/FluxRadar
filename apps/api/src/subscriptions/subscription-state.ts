// Pure rules about what a subscription row grants. No database, no clock.

import { SUBSCRIPTION_TIERS, type SubscriptionTier } from '@fluxradar/contracts';

import { monitoringTiers } from '../monitoring/config.ts';

export const SUBSCRIPTION_REFERENCE_KEY = 'fluxradarSubscriptionRef';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;

/**
 * A pending downgrade starts being sent this long before the period ends (or the
 * configured lead, if that is longer), and is retried every pass, so one failed call
 * or a short outage cannot make it miss the period.
 */
export const DOWNGRADE_SEND_WINDOW_HOURS = 72;

/** The owner is told when a downgrade is still unsent this long before the period ends. */
export const DOWNGRADE_UNSENT_ALERT_HOURS = 6;

/** How long before a period end a downgrade or an add-on decrease is sent: never under the 72 h floor (D-C32). */
export function downgradeLeadMs(configuredLeadHours: number): number {
  return Math.max(configuredLeadHours, DOWNGRADE_SEND_WINDOW_HOURS) * HOUR_MS;
}

/** When a downgrade stored now becomes due to be sent. */
export function downgradeSendAt(periodEnd: Date, configuredLeadHours: number): Date {
  return new Date(periodEnd.getTime() - downgradeLeadMs(configuredLeadHours));
}

/**
 * A renewal Creem charges a little after the period end must not pause the customer's sites
 * in the meantime: an active subscription whose period just ended is given this long before
 * its sites are paused (and is re-read from Creem first).
 */
export const LATE_RENEWAL_SITE_PAUSE_DELAY_HOURS = 48;

/** The 14-day withdrawal window of a monthly plan, counted from its first payment. */
export const REFUND_WINDOW_DAYS = 14;

/** Only Agency may buy extra sites; they add site slots, never questions (questions are per account). */
export const EXTRA_SITE_TIER: SubscriptionTier = 'Agency';

export function tierRank(tier: string): number {
  return SUBSCRIPTION_TIERS.indexOf(tier as SubscriptionTier);
}

export function isUpgrade(from: string, to: string): boolean {
  return tierRank(to) > tierRank(from);
}

export interface SubscriptionLimits {
  readonly siteLimit: number;
  readonly questionLimit: number;
}

export function limitsFor(tier: SubscriptionTier, extraSiteUnits: number): SubscriptionLimits {
  const config = monitoringTiers().tiers[tier];
  const extra = tier === EXTRA_SITE_TIER ? extraSiteUnits : 0;
  return { siteLimit: config.siteLimit + extra, questionLimit: config.questionLimit };
}

export interface MonthlyItemsSource {
  readonly tier: string;
  readonly extraSiteUnits: number;
  readonly monthlyItemsTier: string | null;
  readonly monthlyItemsExtraSiteUnits: number | null;
  readonly monthlyItemsFrom: Date | null;
}

/**
 * The tier and extra sites the per-service-month items (monthly runs, grant
 * scans, generation) follow right now (D-C17). Weekly answers and the question
 * and site limits follow the row at once; these wait for the next service month.
 */
export function effectiveMonthlyItems(
  subscription: MonthlyItemsSource,
  now: Date,
): { readonly tier: SubscriptionTier; readonly extraSiteUnits: number } {
  const waiting =
    subscription.monthlyItemsFrom !== null &&
    now.getTime() < subscription.monthlyItemsFrom.getTime();
  return waiting
    ? {
        tier: (subscription.monthlyItemsTier ?? subscription.tier) as SubscriptionTier,
        extraSiteUnits: subscription.monthlyItemsExtraSiteUnits ?? subscription.extraSiteUnits,
      }
    : { tier: subscription.tier as SubscriptionTier, extraSiteUnits: subscription.extraSiteUnits };
}

/** States in which the account still has (or is within grace of) a paid plan. */
export const ACCESSIBLE_STATUSES = ['active', 'scheduled_cancel', 'past_due'] as const;

export function isAccessibleStatus(status: string): boolean {
  return (ACCESSIBLE_STATUSES as readonly string[]).includes(status);
}

/** The subscription statuses Creem reports for an add-on that still carries its units. */
export function addonCarriesUnits(status: string): boolean {
  return (
    status === 'active' ||
    status === 'scheduled_cancel' ||
    status === 'past_due' ||
    status === 'trialing'
  );
}

/** Creem's own terminal subscription statuses: nothing is left to cancel. */
export function isEndedAtCreem(status: string): boolean {
  return status === 'canceled' || status === 'expired';
}
