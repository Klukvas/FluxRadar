// Service months: the monthly slices a billing period is divided into.
//
// A monthly subscription has one slice. An annual one has twelve, counted from
// `currentPeriodStart`: the per-month work (rotation runs, monthly full scans,
// the site swap allowance) is keyed to the slice, not to the year, so an annual
// customer gets the same monthly service as a monthly one.
//
// Everything here is pure and takes the time as an argument.

import type { SubscriptionBillingPeriod } from '@fluxradar/contracts';

const SLICES_PER_PERIOD: Readonly<Record<SubscriptionBillingPeriod, number>> = {
  month: 1,
  year: 12,
};

/** Adds calendar months in UTC, clamping to the last day (31 Jan + 1 month = 28/29 Feb). */
export function addUtcMonths(date: Date, months: number): Date {
  const targetMonthIndex = date.getUTCMonth() + months;
  const year = date.getUTCFullYear() + Math.floor(targetMonthIndex / 12);
  const month = ((targetMonthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(date.getUTCDate(), lastDay),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}

export function serviceMonthsPerPeriod(billingPeriod: SubscriptionBillingPeriod): number {
  return SLICES_PER_PERIOD[billingPeriod];
}

/** Start of slice `index` of the billing period that began at `periodStart`. */
export function serviceMonthStart(periodStart: Date, index: number): Date {
  return addUtcMonths(periodStart, index);
}

/**
 * The slice `now` falls in: 0-based, never beyond the last slice of the period,
 * and 0 for a moment before the period began (a clock skew must not go negative).
 */
export function serviceMonthIndex(
  billingPeriod: SubscriptionBillingPeriod,
  periodStart: Date,
  now: Date,
): number {
  const last = serviceMonthsPerPeriod(billingPeriod) - 1;
  let index = 0;
  while (index < last && serviceMonthStart(periodStart, index + 1).getTime() <= now.getTime()) {
    index += 1;
  }
  return index;
}

/** The stable key of a slice: its start date, so a grant or a run can be looked up by it. */
export function serviceMonthKey(periodStart: Date, index: number): string {
  return `sm-${serviceMonthStart(periodStart, index).toISOString().slice(0, 10)}`;
}

export function currentServiceMonthKey(
  billingPeriod: SubscriptionBillingPeriod,
  periodStart: Date,
  now: Date,
): string {
  return serviceMonthKey(periodStart, serviceMonthIndex(billingPeriod, periodStart, now));
}

/**
 * Where the per-service-month items of a changed plan begin (D-C17).
 *
 * After a mid-period upgrade or added add-on units, weekly answers and the
 * question and site limits switch at once, but the new tier's monthly-run
 * budget, the grant scans of added sites and the generation budget start with
 * the next service month, so a prorated payment never buys a month of extra
 * spend. That is the start of the next slice, or the end of the billing period
 * when `now` is in its last slice.
 */
export function nextServiceMonthStart(
  billingPeriod: SubscriptionBillingPeriod,
  periodStart: Date,
  periodEnd: Date,
  now: Date,
): Date {
  const next = serviceMonthIndex(billingPeriod, periodStart, now) + 1;
  return next < serviceMonthsPerPeriod(billingPeriod)
    ? serviceMonthStart(periodStart, next)
    : periodEnd;
}
