// The weekly-runs cap of a billing period, set from the calendar and the tier and
// from nothing else.
//
// The cap opens whole: ceil(days / 7) x the tier's weekly bound (D-C17). A tier
// change inside the period raises it once, by the weeks still to come times the
// difference of the two bounds, and never lowers it (D-C24). It is never derived
// from what has been committed or from which sites are active: pausing, swapping
// or removing a site must not be able to move it.
//
// "Once" is a marker row per tier seen in the period (`weekly-cap:<sub>:<start>:<tier>`).
// A tier already marked changes nothing, so a repeated tick, a downgrade followed by
// an upgrade back, or any other tier ping-pong cannot raise the cap twice; a tier
// raises it only by what it adds over the highest bound the period has had.

import type { PrismaClient, Subscription } from '@prisma/client';
import type { SubscriptionTier } from '@fluxradar/contracts';

import { lockAccountRow } from '../../subscriptions/sync-types.ts';
import { addToBudgetCap, ensureBudget, type PeriodBudgetKey } from '../costs/period-budget-rows.ts';
import type { MonitoringTiersConfig } from '../config.ts';
import { utcTimestamp } from '../db-time.ts';
import { DAY_MS } from './periods.ts';
import { weeklyRunsPerPeriod, type BillingPeriod } from './billing-periods.ts';

export const WEEKLY_CAP_JOB_KIND = 'weekly-cap';

const WEEK_MS = 7 * DAY_MS;

/** The weekly slots a period still has at `now`: calendar weeks from `now` to its end, never more than it holds. */
export function weeksLeftInPeriod(period: Pick<BillingPeriod, 'start' | 'end'>, now: Date): number {
  const total = weeklyRunsPerPeriod(period);
  const leftMs = period.end.getTime() - Math.max(now.getTime(), period.start.getTime());
  return Math.min(total, Math.max(0, Math.ceil(leftMs / WEEK_MS)));
}

function markerPrefix(key: PeriodBudgetKey): string {
  return `${WEEKLY_CAP_JOB_KIND}:${key.subscriptionId}:${key.billingPeriodStart.toISOString()}:`;
}

interface TierMarker {
  readonly tier: SubscriptionTier;
}

/**
 * Opens the period's weekly-runs budget on the first call and, when the tier has
 * changed since, raises it for the weeks still to come. Idempotent per tier.
 */
export async function provisionWeeklyCap(
  prisma: PrismaClient,
  subscription: Subscription,
  period: BillingPeriod,
  key: PeriodBudgetKey,
  tiers: MonitoringTiersConfig,
  now: Date,
): Promise<void> {
  const tier = subscription.tier as SubscriptionTier;
  const prefix = markerPrefix(key);
  const dedupKey = `${prefix}${tier}`;
  if ((await prisma.monitoringJob.findUnique({ where: { dedupKey } })) !== null) return;

  await prisma.$transaction(async (tx) => {
    const bound = BigInt(tiers.tiers[tier].weeklyRunBoundMicroUsd);
    // The account row comes before everything else: account deletion takes it first and
    // then deletes the budget rows, so a transaction that held the budget row and then
    // needed the account (the marker below references it) would deadlock with it.
    await lockAccountRow(tx, subscription.accountId);
    // That lock also makes two schedulers that see two different tiers on the first
    // tick take turns, so the second one reads the first one's marker below and raises
    // the cap to the higher bound, instead of both believing they are first. The budget
    // row is locked too, for the rest of the transaction.
    await ensureBudget(tx, key, 'weekly-runs', BigInt(weeklyRunsPerPeriod(period)) * bound);
    await tx.$queryRaw`
      SELECT "id" FROM "MonitoringBudget"
      WHERE "subscriptionId" = ${key.subscriptionId}
        AND "billingPeriodStart" = ${utcTimestamp(key.billingPeriodStart)} AND "kind" = 'weekly-runs'
      FOR UPDATE`;
    const { count } = await tx.monitoringJob.createMany({
      data: [
        {
          kind: WEEKLY_CAP_JOB_KIND,
          dedupKey,
          accountId: subscription.accountId,
          // A marker is a finished job with no finish time: the sweep of finished
          // jobs never matches it, and it must outlive the period it describes.
          status: 'done',
          statusReason: 'marker',
          payloadJson: JSON.stringify({ tier } satisfies TierMarker),
          notBefore: now,
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return;
    const earlier = await tx.monitoringJob.findMany({
      where: { kind: WEEKLY_CAP_JOB_KIND, dedupKey: { startsWith: prefix }, NOT: { dedupKey } },
      select: { payloadJson: true },
    });
    if (earlier.length === 0) return;
    const highestBound = earlier.reduce((highest, marker) => {
      const earlierTier = (JSON.parse(marker.payloadJson) as TierMarker).tier;
      return Math.max(highest, tiers.tiers[earlierTier].weeklyRunBoundMicroUsd);
    }, 0);
    const added = bound - BigInt(highestBound);
    if (added > 0n) {
      await addToBudgetCap(tx, key, 'weekly-runs', BigInt(weeksLeftInPeriod(period, now)) * added);
    }
  });
}
