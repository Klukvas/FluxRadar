// Generation money, opened when a generation asks for it (D-C22).
//
// The scheduler opens a period's budgets on its tick, so a subscription that was
// activated a moment ago has no generation budget until that tick: the first
// question generation would be refused. The ledger therefore opens the period's
// budgets and the current service month on demand, through the very functions
// the scheduler uses (both are idempotent, so the tick that follows finds them).
// It does so only when the generation row is missing: a row that exists belongs to
// the scheduler, and the ledger then only reads the month's terms.
//
// A service month's generation allowance is sized by the site limit frozen when
// the month opened. After a mid-month upgrade the sites above that limit would
// get nothing, so each such site gets its own slot's allowance once, as a marker
// row (`gen-site:<subscription>:<month>:<site>`). The markers are bounded by the
// current site limit, so swapping sites cannot buy more than the plan allows.

import type { MonitoredSite, PrismaClient, Subscription } from '@prisma/client';
import type { SubscriptionTier } from '@fluxradar/contracts';

import { lockAccountRow } from '../../subscriptions/sync-types.ts';
import type { MonitoringTiersConfig } from '../config.ts';
import {
  currentServiceMonthSlice,
  generationBudgetFor,
  type ServiceMonthSlice,
} from '../scheduler/billing-periods.ts';
import {
  billingPeriodOf,
  budgetKeyOf,
  openedServiceMonth,
  openServiceMonth,
  provisionPeriodBudgets,
} from '../scheduler/period-budgets.ts';
import { addToBudgetCap, budgetRemaining } from './period-budget-rows.ts';

export const GENERATION_SITE_JOB_KIND = 'gen-site';

function topUpPrefix(subscriptionId: string, slice: ServiceMonthSlice): string {
  return `${GENERATION_SITE_JOB_KIND}:${subscriptionId}:${slice.key}:`;
}

/**
 * Makes sure the money a generation for `monitoredSiteId` may draw on exists, for
 * a subscription whose access is active. Safe to call before every reservation.
 */
export async function openGenerationMoney(
  prisma: PrismaClient,
  subscription: Subscription,
  monitoredSiteId: string | undefined,
  tiers: MonitoringTiersConfig,
  now: Date,
): Promise<void> {
  const key = budgetKeyOf(subscription);
  const hasRow =
    (await budgetRemaining(prisma, subscription.id, key.billingPeriodStart, 'generation')) !== null;
  const slice = currentServiceMonthSlice(billingPeriodOf(subscription), now);
  // Opening is for a subscription the scheduler has not reached yet. Once its rows
  // exist the scheduler owns them: this call only reads the month's frozen terms.
  if (!hasRow) await provisionPeriodBudgets(prisma, subscription, tiers, now);
  const terms = hasRow
    ? await openedServiceMonth(prisma, subscription, slice)
    : await openServiceMonth(prisma, subscription, slice, tiers, now);
  if (terms === null || monitoredSiteId === undefined) return;
  if (subscription.siteLimit <= terms.siteLimit) return;
  if (terms.memberSiteIds.includes(monitoredSiteId)) return;
  await topUpSite(prisma, subscription, slice, terms.siteLimit, monitoredSiteId, tiers, now);
}

async function activeSiteOf(
  prisma: PrismaClient,
  subscription: Subscription,
  monitoredSiteId: string,
): Promise<MonitoredSite | null> {
  const site = await prisma.monitoredSite.findUnique({ where: { id: monitoredSiteId } });
  return site !== null && site.accountId === subscription.accountId && site.status === 'active'
    ? site
    : null;
}

async function topUpSite(
  prisma: PrismaClient,
  subscription: Subscription,
  slice: ServiceMonthSlice,
  frozenSiteLimit: number,
  monitoredSiteId: string,
  tiers: MonitoringTiersConfig,
  now: Date,
): Promise<void> {
  const prefix = topUpPrefix(subscription.id, slice);
  const dedupKey = `${prefix}${monitoredSiteId}`;
  if ((await prisma.monitoringJob.findUnique({ where: { dedupKey } })) !== null) return;
  if ((await activeSiteOf(prisma, subscription, monitoredSiteId)) === null) return;
  const key = budgetKeyOf(subscription);
  await prisma.$transaction(async (tx) => {
    // The account row first, as account deletion and every limit-changing write take it:
    // the marker below references the account, and holding the budget row while waiting
    // for the account would deadlock against a deletion that holds the account and wants
    // the budget rows.
    await lockAccountRow(tx, subscription.accountId);
    // The row lock serialises two top-ups, so the count below is the truth.
    await tx.$queryRaw`
      SELECT "id" FROM "MonitoringBudget"
      WHERE "subscriptionId" = ${key.subscriptionId}
        AND "billingPeriodStart" = ${key.billingPeriodStart} AND "kind" = 'generation'
      FOR UPDATE`;
    const toppedUp = await tx.monitoringJob.count({
      where: { kind: GENERATION_SITE_JOB_KIND, dedupKey: { startsWith: prefix } },
    });
    const slotRank = frozenSiteLimit + toppedUp;
    if (slotRank >= subscription.siteLimit) return;
    const { count } = await tx.monitoringJob.createMany({
      data: [
        {
          kind: GENERATION_SITE_JOB_KIND,
          dedupKey,
          accountId: subscription.accountId,
          // The site id is in the key, not in the column: a marker must outlive its
          // site (the column would cascade it away), or a deleted site could be topped up again.
          // A finished job with no finish time: the sweep never matches it.
          status: 'done',
          statusReason: 'marker',
          payloadJson: '{}',
          notBefore: now,
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return;
    const allowance = generationBudgetFor(tiers, subscription.tier as SubscriptionTier, slotRank);
    await addToBudgetCap(tx, key, 'generation', BigInt(allowance));
  });
}
