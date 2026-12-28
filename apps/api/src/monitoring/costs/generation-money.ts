// Generation money, opened when a generation asks for it (D-C22).
//
// The scheduler opens a period's budgets on its tick, so a subscription that was
// activated a moment ago has no generation budget until that tick: the first
// question generation would be refused. The ledger therefore opens the period's
// budgets and the current service month on demand, through the very functions
// the scheduler uses (both are idempotent, so the tick that follows finds them).
// Both are cheap no-ops once the scheduler (or an earlier call) has opened them, and
// the opening is serialised on the month's marker row, so concurrent first spends of a
// period all see the month's allowance (D-C79).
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
import { utcTimestamp } from '../db-time.ts';
import {
  currentServiceMonthSlice,
  generationBudgetFor,
  type ServiceMonthSlice,
} from '../scheduler/billing-periods.ts';
import {
  billingPeriodOf,
  budgetKeyOf,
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
  // The period's rows belong to the scheduler once they exist, but the month's opening
  // never does: the rows are created with cap 0 and the opening raises the cap together
  // with its marker row, in one transaction. A caller that finds the row from a
  // concurrent first spend must not skip the opening (D-C79): it would reserve against
  // cap 0 and be refused as spent. Opening is idempotent and waits for the winner's
  // marker, so every caller leaves with the month's allowance already in the row.
  if (!hasRow) await provisionPeriodBudgets(prisma, subscription, tiers, now);
  const terms = await openServiceMonth(prisma, subscription, slice, tiers, now);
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
        AND "billingPeriodStart" = ${utcTimestamp(key.billingPeriodStart)} AND "kind" = 'generation'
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
