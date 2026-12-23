// Opening the money for a paid period and for each service month inside it.
//
//  * Weekly runs are bounded per billing period: the cap opens whole
//    (ceil(days/7) x the tier's run bound), because the number of runs is fixed
//    by the calendar. An upgrade raises it only for the runs still to come.
//  * Monthly runs, grant scans and generation are per service month. Their caps
//    grow by one month's allowance when the month is opened, once, so an annual
//    customer cannot spend the year in its first month and a prorated upgrade
//    cannot buy a month of extra spend (D-C17).
//
// "Opening" a month also freezes what the month includes: the tier and the site
// limit at that moment, stored as a marker row. An upgrade, or add-on units,
// later in the month change nothing for it; the next month's marker sees them.

import type { PrismaClient, Subscription } from '@prisma/client';
import type { SubscriptionBillingPeriod, SubscriptionTier } from '@fluxradar/contracts';

import {
  addToBudgetCap,
  ensureBudget,
  raiseBudgetCapTo,
  type AccountBudgetKind,
  type PeriodBudgetKey,
} from '../costs/budget.ts';
import type { MonitoringTiersConfig } from '../config.ts';
import {
  weeklyRunsBudgetFor,
  weeklyRunsPerPeriod,
  type BillingPeriod,
  type ServiceMonthSlice,
} from './billing-periods.ts';

export const MONTH_OPEN_JOB_KIND = 'month-open';

export function billingPeriodOf(subscription: Subscription): BillingPeriod {
  return {
    billingPeriod: subscription.billingPeriod as SubscriptionBillingPeriod,
    start: subscription.currentPeriodStart,
    end: subscription.currentPeriodEnd,
  };
}

export function budgetKeyOf(subscription: Subscription): PeriodBudgetKey {
  return {
    accountId: subscription.accountId,
    subscriptionId: subscription.id,
    billingPeriodStart: subscription.currentPeriodStart,
  };
}

const ALL_KINDS: readonly AccountBudgetKind[] = [
  'weekly-runs',
  'monthly-runs',
  'grant-scans',
  'generation',
];

/**
 * Opens the period's budget rows (a no-op when they exist) and, after an upgrade,
 * lifts the weekly cap to cover the runs still to come at the new tier's bound.
 * `runsDone` is the number of weekly runs the busiest site has had this period.
 */
export async function provisionPeriodBudgets(
  prisma: PrismaClient,
  subscription: Subscription,
  tiers: MonitoringTiersConfig,
  runsDone: number,
): Promise<void> {
  const tier = subscription.tier as SubscriptionTier;
  const period = billingPeriodOf(subscription);
  const key = budgetKeyOf(subscription);
  await ensureBudget(prisma, key, 'weekly-runs', weeklyRunsBudgetFor(tiers, tier, period));
  for (const kind of ALL_KINDS.filter((candidate) => candidate !== 'weekly-runs')) {
    await ensureBudget(prisma, key, kind, 0n);
  }
  const remaining = Math.max(0, weeklyRunsPerPeriod(period) - runsDone);
  const row = await prisma.monitoringBudget.findUnique({
    where: {
      subscriptionId_billingPeriodStart_kind: {
        subscriptionId: key.subscriptionId,
        billingPeriodStart: key.billingPeriodStart,
        kind: 'weekly-runs',
      },
    },
    select: { committedMicroUsd: true },
  });
  if (row === null) return;
  const floor =
    row.committedMicroUsd + BigInt(remaining) * BigInt(tiers.tiers[tier].weeklyRunBoundMicroUsd);
  await raiseBudgetCapTo(prisma, key, 'weekly-runs', floor);
}

export interface OpenServiceMonth {
  /** The tier the month was opened with: what its monthly items are priced and sized by. */
  readonly tier: SubscriptionTier;
  /** The site limit at that moment: how many sites may get this month's grants. */
  readonly siteLimit: number;
}

function markerKey(subscriptionId: string, slice: ServiceMonthSlice): string {
  return `${MONTH_OPEN_JOB_KIND}:${subscriptionId}:${slice.key}`;
}

function parseMarker(payloadJson: string): OpenServiceMonth {
  const parsed = JSON.parse(payloadJson) as OpenServiceMonth;
  return { tier: parsed.tier, siteLimit: parsed.siteLimit };
}

/**
 * The frozen terms of a service month, opened now if this is the first look at it.
 * The first opening also adds the month's monthly-run allowance to the budget.
 */
export async function openServiceMonth(
  prisma: PrismaClient,
  subscription: Subscription,
  slice: ServiceMonthSlice,
  tiers: MonitoringTiersConfig,
  now: Date,
): Promise<OpenServiceMonth> {
  const dedupKey = markerKey(subscription.id, slice);
  const opened = await prisma.monitoringJob.findUnique({ where: { dedupKey } });
  if (opened !== null) return parseMarker(opened.payloadJson);

  const terms: OpenServiceMonth = {
    tier: subscription.tier as SubscriptionTier,
    siteLimit: subscription.siteLimit,
  };
  return prisma.$transaction(async (tx) => {
    // A marker is a finished job with no finish time: the 30-day sweep of
    // finished jobs never matches it, and it must outlive the month it describes.
    const { count } = await tx.monitoringJob.createMany({
      data: [
        {
          kind: MONTH_OPEN_JOB_KIND,
          dedupKey,
          accountId: subscription.accountId,
          status: 'done',
          statusReason: 'marker',
          payloadJson: JSON.stringify(terms),
          notBefore: now,
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) {
      const winner = await tx.monitoringJob.findUniqueOrThrow({ where: { dedupKey } });
      return parseMarker(winner.payloadJson);
    }
    const monthlyBound = tiers.tiers[terms.tier].monthlyRunBoundMicroUsd;
    if (monthlyBound > 0) {
      await addToBudgetCap(tx, budgetKeyOf(subscription), 'monthly-runs', BigInt(monthlyBound));
    }
    return terms;
  });
}
