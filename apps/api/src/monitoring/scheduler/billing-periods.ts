// The paid billing period and its service months, as the scheduler sees them.
//
// A billing period is what the customer paid for (`currentPeriodStart ..
// currentPeriodEnd`). Weekly work is bounded per period, monthly work per service
// month: a monthly plan has one slice, an annual plan twelve. Money caps follow
// the same split, which is what keeps one prepaid year from being spent in its
// first month.

import type { SubscriptionBillingPeriod, SubscriptionTier } from '@fluxradar/contracts';

import type { MonitoringTiersConfig } from '../config.ts';
import {
  serviceMonthIndex,
  serviceMonthKey,
  serviceMonthsPerPeriod,
  serviceMonthStart,
} from '../service-month.ts';
import { DAY_MS } from './periods.ts';

export interface BillingPeriod {
  readonly billingPeriod: SubscriptionBillingPeriod;
  readonly start: Date;
  readonly end: Date;
}

export interface ServiceMonthSlice {
  readonly index: number;
  readonly key: string;
  readonly start: Date;
  /** The next slice's start, or the end of the billing period for the last slice. */
  readonly end: Date;
}

/** Weekly runs a paid period may hold, baseline included: ceil(days / 7), 4-5 monthly, 53 annual. */
export function weeklyRunsPerPeriod(period: Pick<BillingPeriod, 'start' | 'end'>): number {
  const days = (period.end.getTime() - period.start.getTime()) / DAY_MS;
  return Math.max(1, Math.ceil(days / 7));
}

export function serviceMonthSlices(period: BillingPeriod): readonly ServiceMonthSlice[] {
  const count = serviceMonthsPerPeriod(period.billingPeriod);
  return Array.from({ length: count }, (_unused, index) => ({
    index,
    key: serviceMonthKey(period.start, index),
    start: serviceMonthStart(period.start, index),
    end: index + 1 < count ? serviceMonthStart(period.start, index + 1) : period.end,
  }));
}

/** The slice `now` falls in; the last one for a moment past the period's end (grace). */
export function currentServiceMonthSlice(period: BillingPeriod, now: Date): ServiceMonthSlice {
  const index = serviceMonthIndex(period.billingPeriod, period.start, now);
  const slices = serviceMonthSlices(period);
  return slices[index] ?? slices[slices.length - 1]!;
}

/** The slice before `slice` in the same period, or null for the first one. */
export function previousServiceMonthSlice(
  period: BillingPeriod,
  slice: ServiceMonthSlice,
): ServiceMonthSlice | null {
  return slice.index === 0 ? null : (serviceMonthSlices(period)[slice.index - 1] ?? null);
}

/** What a tier's weekly work may cost over a whole billing period, in micro-USD. */
export function weeklyRunsBudgetFor(
  tiers: MonitoringTiersConfig,
  tier: SubscriptionTier,
  period: Pick<BillingPeriod, 'start' | 'end'>,
): bigint {
  return BigInt(weeklyRunsPerPeriod(period)) * BigInt(tiers.tiers[tier].weeklyRunBoundMicroUsd);
}

/** Sites beyond the tier's own site limit are extra Agency sites and carry the extra-site budgets. */
export function grantBudgetFor(
  tiers: MonitoringTiersConfig,
  tier: SubscriptionTier,
  siteRank: number,
): number {
  const config = tiers.tiers[tier];
  return siteRank < config.siteLimit
    ? config.grantScanBudgetMicroUsd
    : tiers.extraSite.grantScanBudgetMicroUsd;
}

export function generationBudgetFor(
  tiers: MonitoringTiersConfig,
  tier: SubscriptionTier,
  siteRank: number,
): number {
  const config = tiers.tiers[tier];
  return siteRank < config.siteLimit
    ? config.generationBudgetMicroUsd
    : tiers.extraSite.generationBudgetMicroUsd;
}
