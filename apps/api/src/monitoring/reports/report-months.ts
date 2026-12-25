// Which service months of a monitored site have a monthly report (D-C64): the finished ones, at
// most the last 12, each with the terms it was opened with.
//
// Service months are cut from the subscription's billing periods (service-month.ts), not from the
// calendar. The billing periods a site lived through are found where they were recorded: the
// account's subscriptions (their current period) and the site's own grants and runs (each stores
// the billing period it belongs to). A month counts only when it was opened: the month-open
// marker holds the tier the month was sold at (period-budgets.ts), which decides whether it has a
// PDF and whether that PDF carries a brand. A later upgrade or downgrade never changes a month.
//
// One convention for a month's end everywhere (7a carry-over): `end` is the month's LAST
// INCLUDED instant, the next service month's start minus 1 ms. The same Date is handed to
// `actionsForReport`, `monthFinalAt`, `isMonthFinal` and the dashboard's clock.
//
// A month is listed, and its PDF offered, only while everything it reads is still kept (D-C75):
// retention empties answers' evidence and deletes grant scans and health runs after 365 days, so a
// month whose evidence window began earlier would silently lose sections. Such a month is neither
// listed nor downloadable (404), never printed half empty.

import type { MonthlyScanGrant, Prisma, PrismaClient, Subscription } from '@prisma/client';
import {
  MONTHLY_REPORTS_MAX_ITEMS,
  type SubscriptionBillingPeriod,
  type SubscriptionTier,
} from '@fluxradar/contracts';

import { monthFinalAt } from '../actions/top-actions.ts';
import { ROLLING_WEEKS } from '../metrics/visibility-metrics.ts';
import { MONITORING_RETENTION_DAYS } from '../retention.ts';
import {
  currentServiceMonthSlice,
  serviceMonthSlices,
  type ServiceMonthSlice,
} from '../scheduler/billing-periods.ts';
import { billingPeriodOf, openedServiceMonth } from '../scheduler/period-budgets.ts';
import { DAY_MS, isoWeekStartOf } from '../scheduler/periods.ts';
import { addUtcMonths, serviceMonthsPerPeriod } from '../service-month.ts';

type Db = PrismaClient | Prisma.TransactionClient;

export interface ReportSite {
  readonly id: string;
  readonly accountId: string;
  readonly subscriptionId: string | null;
  readonly activatedAt: Date;
}

export interface ReportMonth {
  readonly periodKey: string;
  readonly subscriptionId: string;
  readonly billingPeriod: SubscriptionBillingPeriod;
  /** The month's first instant. */
  readonly start: Date;
  /** The next service month's start (exclusive). */
  readonly nextStart: Date;
  /** The month's last included instant: `nextStart` − 1 ms. */
  readonly end: Date;
  /** `monthFinalAt(end)`: from then on the report never changes (D-C70). */
  readonly finalAt: Date;
  /** The tier the month was opened with. */
  readonly tier: SubscriptionTier;
  readonly grant: MonthlyScanGrant | null;
}

/** The last included instant of a month that runs until `nextStart`. */
export function monthEndOf(nextStart: Date): Date {
  return new Date(nextStart.getTime() - 1);
}

/** The shortest time retention keeps anything a monthly report reads. */
const EVIDENCE_KEPT_MS =
  Math.min(
    MONITORING_RETENTION_DAYS.answerText,
    MONITORING_RETENTION_DAYS.grantScan,
    MONITORING_RETENTION_DAYS.health,
  ) * DAY_MS;

/**
 * The first instant a month's report reads: the month's first ISO week is a trend point that pools
 * the rolling window ending with it, which begins `ROLLING_WEEKS - 1` weeks earlier.
 */
export function evidenceWindowStart(monthStart: Date): Date {
  return new Date(isoWeekStartOf(monthStart).getTime() - (ROLLING_WEEKS - 1) * 7 * DAY_MS);
}

/** Whether retention still keeps the whole evidence window of a month that began at `monthStart`. */
export function isEvidenceKept(monthStart: Date, now: Date): boolean {
  return evidenceWindowStart(monthStart).getTime() >= now.getTime() - EVIDENCE_KEPT_MS;
}

interface PeriodCandidate {
  readonly subscription: Subscription;
  readonly start: Date;
}

/** The billing periods the site's grants and runs were recorded in, and the subscriptions' own. */
async function periodCandidates(db: Db, site: ReportSite): Promise<PeriodCandidate[]> {
  const [subscriptions, grantPeriods, runPeriods] = await Promise.all([
    db.subscription.findMany({ where: { accountId: site.accountId } }),
    db.monthlyScanGrant.findMany({
      where: { monitoredSiteId: site.id, accountId: site.accountId },
      select: { subscriptionId: true, billingPeriodStart: true },
      distinct: ['subscriptionId', 'billingPeriodStart'],
    }),
    db.visibilityRun.findMany({
      where: { monitoredSiteId: site.id, accountId: site.accountId },
      select: { subscriptionId: true, billingPeriodStart: true },
      distinct: ['subscriptionId', 'billingPeriodStart'],
    }),
  ]);
  const byId = new Map(subscriptions.map((subscription) => [subscription.id, subscription]));
  const live = subscriptions.find((subscription) => subscription.accountActiveKey !== null);
  // A row written without a subscription belongs to the site's, or else the live one.
  const fallback = byId.get(site.subscriptionId ?? '') ?? live;
  const seen = new Map<string, PeriodCandidate>();
  const add = (subscription: Subscription | undefined, start: Date): void => {
    if (subscription === undefined) return;
    const key = `${subscription.id}:${start.getTime()}`;
    if (!seen.has(key)) seen.set(key, { subscription, start });
  };
  for (const subscription of subscriptions) add(subscription, subscription.currentPeriodStart);
  for (const row of [...grantPeriods, ...runPeriods]) {
    add(
      row.subscriptionId === null ? fallback : (byId.get(row.subscriptionId) ?? fallback),
      row.billingPeriodStart,
    );
  }
  return [...seen.values()];
}

/**
 * Every service month of the candidates' billing periods. A past period ends where the next known
 * period of the same subscription begins, and never later than its length.
 */
function candidateSlices(
  candidates: readonly PeriodCandidate[],
): { subscription: Subscription; slice: ServiceMonthSlice }[] {
  const result: { subscription: Subscription; slice: ServiceMonthSlice }[] = [];
  for (const candidate of candidates) {
    const { subscription, start } = candidate;
    const billingPeriod = subscription.billingPeriod as SubscriptionBillingPeriod;
    const isCurrent = start.getTime() === subscription.currentPeriodStart.getTime();
    const laterStarts = candidates
      .filter(
        (other) =>
          other.subscription.id === subscription.id && other.start.getTime() > start.getTime(),
      )
      .map((other) => other.start.getTime());
    const fullLength = addUtcMonths(start, serviceMonthsPerPeriod(billingPeriod)).getTime();
    const end = isCurrent
      ? subscription.currentPeriodEnd
      : new Date(Math.min(fullLength, ...laterStarts));
    for (const slice of serviceMonthSlices({ billingPeriod, start, end })) {
      if (slice.end.getTime() > slice.start.getTime()) result.push({ subscription, slice });
    }
  }
  return result;
}

/**
 * The site's finished service months, newest first, at most 12: each ended before `now`, began
 * after the site was switched on, still has its whole evidence window kept, and was opened (its
 * frozen tier is known).
 */
export async function finishedServiceMonths(
  db: Db,
  site: ReportSite,
  now: Date,
): Promise<readonly ReportMonth[]> {
  const slices = candidateSlices(await periodCandidates(db, site))
    .filter(
      ({ slice }) =>
        slice.end.getTime() <= now.getTime() &&
        site.activatedAt.getTime() < slice.end.getTime() &&
        isEvidenceKept(slice.start, now),
    )
    .sort((a, b) => b.slice.start.getTime() - a.slice.start.getTime());
  const months: ReportMonth[] = [];
  const seenKeys = new Set<string>();
  for (const { subscription, slice } of slices) {
    if (months.length >= MONTHLY_REPORTS_MAX_ITEMS) break;
    if (seenKeys.has(slice.key)) continue;
    const terms = await openedServiceMonth(db as PrismaClient, subscription, slice);
    if (terms === null) continue;
    seenKeys.add(slice.key);
    const end = monthEndOf(slice.end);
    months.push({
      periodKey: slice.key,
      subscriptionId: subscription.id,
      billingPeriod: subscription.billingPeriod as SubscriptionBillingPeriod,
      start: slice.start,
      nextStart: slice.end,
      end,
      finalAt: monthFinalAt(end),
      tier: terms.tier,
      grant: null,
    });
  }
  if (months.length === 0) return months;
  const grants = await db.monthlyScanGrant.findMany({
    where: {
      monitoredSiteId: site.id,
      accountId: site.accountId,
      periodKey: { in: months.map((month) => month.periodKey) },
    },
  });
  const grantOf = new Map(grants.map((grant) => [grant.periodKey, grant]));
  return months.map((month) => ({ ...month, grant: grantOf.get(month.periodKey) ?? null }));
}

/** The finished month with this key, or null when the site has none (404, never a guess). */
export async function findFinishedMonth(
  db: Db,
  site: ReportSite,
  periodKey: string,
  now: Date,
): Promise<ReportMonth | null> {
  const months = await finishedServiceMonths(db, site, now);
  return months.find((month) => month.periodKey === periodKey) ?? null;
}

/**
 * While no month of the site has finished: when its first report will be final, the current
 * service month's `finalAt`. Null without a live subscription.
 */
export async function firstReportDate(db: Db, site: ReportSite, now: Date): Promise<Date | null> {
  const live = await db.subscription.findFirst({
    where: { accountId: site.accountId, accountActiveKey: site.accountId },
  });
  if (live === null) return null;
  const slice = currentServiceMonthSlice(billingPeriodOf(live), now);
  if (site.activatedAt.getTime() >= slice.end.getTime()) return null;
  return monthFinalAt(monthEndOf(slice.end));
}
