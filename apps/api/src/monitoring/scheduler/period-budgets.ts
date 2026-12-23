// Opening the money for a paid period and for each service month inside it.
//
//  * Weekly runs are bounded per billing period (weekly-cap.ts): the cap opens
//    whole, because the number of runs is fixed by the calendar, and a tier
//    change raises it once for the runs still to come.
//  * Monthly runs, grant scans and generation are per service month. Their caps
//    grow by one month's allowance when the month is opened, once, so an annual
//    customer cannot spend the year in its first month and a prorated upgrade
//    cannot buy a month of extra spend (D-C17). The allowance is the whole
//    month's, not one grant's: deleting a site profile (and its grant row) can
//    never reopen it, and a site activated on day 0 can generate questions the
//    same day (D-C22).
//
// "Opening" a month also freezes what the month includes: the tier, the site
// limit and the sites that are members at that moment, stored as a marker row.
// An upgrade, or add-on units, later in the month change nothing for it; the
// next month's marker sees them.

import type { PrismaClient, Subscription } from '@prisma/client';
import type { SubscriptionBillingPeriod, SubscriptionTier } from '@fluxradar/contracts';

import {
  addToBudgetCap,
  ensureBudget,
  type AccountBudgetKind,
  type PeriodBudgetKey,
} from '../costs/period-budget-rows.ts';
import type { MonitoringTiersConfig } from '../config.ts';
import { type BillingPeriod, type ServiceMonthSlice } from './billing-periods.ts';
import { provisionWeeklyCap } from './weekly-cap.ts';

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

const MONTHLY_KINDS: readonly AccountBudgetKind[] = ['monthly-runs', 'grant-scans', 'generation'];

/**
 * Opens the period's budget rows (a no-op when they exist) and applies a tier
 * change to the weekly cap. The monthly kinds start empty: a service month's
 * allowance is added when the month is opened.
 */
export async function provisionPeriodBudgets(
  prisma: PrismaClient,
  subscription: Subscription,
  tiers: MonitoringTiersConfig,
  now: Date,
): Promise<void> {
  const key = budgetKeyOf(subscription);
  await provisionWeeklyCap(prisma, subscription, billingPeriodOf(subscription), key, tiers, now);
  for (const kind of MONTHLY_KINDS) await ensureBudget(prisma, key, kind, 0n);
}

export interface OpenServiceMonth {
  /** The tier the month was opened with: what its monthly items are priced and sized by. */
  readonly tier: SubscriptionTier;
  /** The site limit at that moment: how many sites may get this month's grants. */
  readonly siteLimit: number;
  /**
   * The sites that were active when the month opened, oldest activation first,
   * at most `siteLimit`. Their grant slots are reserved for them: a site swapped
   * in later cannot take the slot of one that is merely waiting for its day.
   */
  readonly memberSiteIds: readonly string[];
}

function markerKey(subscriptionId: string, slice: ServiceMonthSlice): string {
  return `${MONTH_OPEN_JOB_KIND}:${subscriptionId}:${slice.key}`;
}

function parseMarker(payloadJson: string): OpenServiceMonth {
  const parsed = JSON.parse(payloadJson) as Partial<OpenServiceMonth> &
    Pick<OpenServiceMonth, 'tier' | 'siteLimit'>;
  return {
    tier: parsed.tier,
    siteLimit: parsed.siteLimit,
    memberSiteIds: parsed.memberSiteIds ?? [],
  };
}

/**
 * What one service month's grant scans and question generation may cost for the
 * frozen terms: the tier's own site slots at the tier's budgets, the slots beyond
 * them (Agency extra sites) at the extra-site budgets. Generation is the plan's
 * $0.07 a site, which covers D-C22's two generations per site.
 */
export function monthlyAllowance(
  tiers: MonitoringTiersConfig,
  terms: Pick<OpenServiceMonth, 'tier' | 'siteLimit'>,
): { readonly grantScans: bigint; readonly generation: bigint } {
  const config = tiers.tiers[terms.tier];
  const ownSlots = BigInt(Math.min(terms.siteLimit, config.siteLimit));
  const extraSlots = BigInt(Math.max(0, terms.siteLimit - config.siteLimit));
  return {
    grantScans:
      ownSlots * BigInt(config.grantScanBudgetMicroUsd) +
      extraSlots * BigInt(tiers.extraSite.grantScanBudgetMicroUsd),
    generation:
      ownSlots * BigInt(config.generationBudgetMicroUsd) +
      extraSlots * BigInt(tiers.extraSite.generationBudgetMicroUsd),
  };
}

async function memberSitesOf(
  prisma: PrismaClient,
  subscription: Subscription,
  slice: ServiceMonthSlice,
): Promise<string[]> {
  const sites = await prisma.monitoredSite.findMany({
    where: {
      accountId: subscription.accountId,
      status: 'active',
      activatedAt: { lt: slice.end },
    },
    orderBy: [{ activatedAt: 'asc' }, { id: 'asc' }],
    take: subscription.siteLimit,
    select: { id: true },
  });
  return sites.map((site) => site.id);
}

/** The frozen terms of a service month that has been opened, or null when nobody has looked at it yet. */
export async function openedServiceMonth(
  prisma: PrismaClient,
  subscription: Subscription,
  slice: ServiceMonthSlice,
): Promise<OpenServiceMonth | null> {
  const marker = await prisma.monitoringJob.findUnique({
    where: { dedupKey: markerKey(subscription.id, slice) },
  });
  return marker === null ? null : parseMarker(marker.payloadJson);
}

/**
 * The frozen terms of a service month, opened now if this is the first look at it.
 * The first opening also adds the whole month's allowance to the budgets: monthly
 * runs, grant scans and generation. Nothing else ever adds to them.
 */
export async function openServiceMonth(
  prisma: PrismaClient,
  subscription: Subscription,
  slice: ServiceMonthSlice,
  tiers: MonitoringTiersConfig,
  now: Date,
): Promise<OpenServiceMonth> {
  const opened = await openedServiceMonth(prisma, subscription, slice);
  if (opened !== null) return opened;
  const dedupKey = markerKey(subscription.id, slice);

  const terms: OpenServiceMonth = {
    tier: subscription.tier as SubscriptionTier,
    siteLimit: subscription.siteLimit,
    memberSiteIds: await memberSitesOf(prisma, subscription, slice),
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
    const key = budgetKeyOf(subscription);
    const monthlyBound = tiers.tiers[terms.tier].monthlyRunBoundMicroUsd;
    if (monthlyBound > 0) await addToBudgetCap(tx, key, 'monthly-runs', BigInt(monthlyBound));
    const allowance = monthlyAllowance(tiers, terms);
    await addToBudgetCap(tx, key, 'grant-scans', allowance.grantScans);
    await addToBudgetCap(tx, key, 'generation', allowance.generation);
    return terms;
  });
}
