// The Agency extra-site add-on, as the lifecycle sees it.
//
// An add-on is a separate Creem subscription, coupled to the base one: it only
// ever ADDS site slots, its access never exceeds the base plan's, and it ends
// whenever the base plan ends, shrinks or is refunded. Its payments are recorded
// on the base row (kind `addon`). It has its own period and its own ordering key.

import type { Prisma, Subscription } from '@prisma/client';

import { queueImmediateCancel } from './cancel-queue.ts';
import { enforceInTransaction } from './enforce-limits.ts';
import type { CreemSubscriptionSnapshot } from './creem-subscription-client.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import { requestRefundOfPayment } from './payment-refund.ts';
import {
  applyRecordedRefund,
  isPaidLike,
  recordSubscriptionPayment,
} from './subscription-payments.ts';
import { nextServiceMonthStart } from '../monitoring/service-month.ts';
import {
  EXTRA_SITE_TIER,
  addonCarriesUnits,
  isAccessibleStatus,
  DAY_MS,
  isEndedAtCreem,
  limitsFor,
} from './subscription-state.ts';
import { lockSubscription, type SyncContext, type SyncOutcome } from './sync-types.ts';

function result(
  resolution: SyncOutcome['resolution'],
  base: Pick<Subscription, 'id' | 'accountId'> | null,
  reason: string | null,
  effects: readonly SubscriptionEffect[] = [],
): SyncOutcome {
  return {
    resolution,
    reason,
    accountId: base?.accountId ?? null,
    subscriptionId: base?.id ?? null,
    effects,
  };
}

function unitsOf(snapshot: CreemSubscriptionSnapshot): number {
  if (snapshot.items.length === 0) return 1;
  return snapshot.items.reduce((sum, item) => sum + Math.max(0, item.units), 0);
}

/**
 * A paid add-on that cannot be attached is cancelled and its payment refunded, both
 * recorded durably. With a base plan to hold it, the payment is recorded there as a
 * refund request of its own; without one, the cancellation request carries the
 * transaction to refund.
 */
async function cancelAndRefund(
  tx: Prisma.TransactionClient,
  snapshot: CreemSubscriptionSnapshot,
  accountId: string,
  base: Subscription | null,
  why: string,
  now: Date,
  graceDays: number,
): Promise<SubscriptionEffect[]> {
  const paid = snapshot.lastTransaction;
  const hasPayment = paid !== null && isPaidLike(paid);
  const effects: SubscriptionEffect[] = [
    await queueImmediateCancel(tx, {
      providerSubscriptionId: snapshot.id,
      reason: 'addon-refused',
      refundTransactionIds: base === null && hasPayment ? [paid.id] : [],
    }),
    {
      kind: 'owner-alert',
      subject: 'Extra-site add-on could not be attached',
      detail: `Account ${accountId}: add-on ${snapshot.id} could not be attached (${why}). Its cancellation and a refund of its payment have been requested.`,
    },
  ];
  if (base !== null && hasPayment) {
    const recorded = await recordSubscriptionPayment(tx, paid, {
      subscriptionId: base.id,
      now,
      periodStart: snapshot.periodStart,
      periodEnd: snapshot.periodEnd,
      isAddon: true,
      kindOverride: 'addon-refused',
    });
    if (recorded !== null) {
      effects.push(...(await applyRecordedRefund(tx, recorded, base, now, graceDays)));
      if (await requestRefundOfPayment(tx, base.id, 'addon-refused', recorded.payment)) {
        effects.push({ kind: 'refund-requests', subscriptionId: base.id });
      }
    }
  }
  return effects;
}

export async function attachAddonFromCheckout(
  tx: Prisma.TransactionClient,
  checkout: Prisma.SubscriptionCheckoutGetPayload<object>,
  snapshot: CreemSubscriptionSnapshot,
  context: SyncContext,
): Promise<SyncOutcome> {
  const live = await tx.subscription.findFirst({
    where: { accountId: checkout.accountId, accountActiveKey: checkout.accountId },
    select: { id: true },
  });
  const refuse = async (why: string, base: Subscription | null): Promise<SyncOutcome> => {
    await tx.subscriptionCheckout.updateMany({
      where: { id: checkout.id, status: { in: ['created', 'expired'] } },
      data: { status: 'rejected', statusReason: why },
    });
    return {
      resolution: 'rejected',
      reason: why,
      accountId: checkout.accountId,
      subscriptionId: live?.id ?? null,
      effects: await cancelAndRefund(
        tx,
        snapshot,
        checkout.accountId,
        base,
        why,
        context.now,
        context.config.graceDays,
      ),
    };
  };
  if (live === null) return refuse('no live base subscription', null);
  const base = await lockSubscription(tx, live.id);
  if (base.tier !== EXTRA_SITE_TIER) return refuse('extra sites belong to the Agency plan', base);
  if (base.addonProviderSubscriptionId !== null && base.addonStatus !== 'canceled') {
    return refuse('the account already has an extra-site add-on', base);
  }
  await tx.subscriptionCheckout.update({
    where: { id: checkout.id },
    data: { status: 'completed', subscriptionId: base.id },
  });
  const attached = await tx.subscription.update({
    where: { id: base.id },
    data: {
      addonProviderSubscriptionId: snapshot.id,
      addonStatus: null,
      addonSnapshotUpdatedAt: null,
      addonCurrentPeriodEnd: null,
    },
  });
  return applyAddonSnapshot(tx, attached, snapshot, context);
}

export async function applyAddonSnapshot(
  tx: Prisma.TransactionClient,
  base: Subscription,
  snapshot: CreemSubscriptionSnapshot,
  context: SyncContext,
): Promise<SyncOutcome> {
  const now = context.now;
  const recorded = await recordSubscriptionPayment(tx, snapshot.lastTransaction, {
    subscriptionId: base.id,
    now,
    periodStart: snapshot.periodStart,
    periodEnd: snapshot.periodEnd,
    isAddon: true,
  });
  const refundEffects =
    recorded === null
      ? []
      : await applyRecordedRefund(tx, recorded, base, now, context.config.graceDays);
  if (refundEffects.length > 0) {
    return result('applied', base, 'add-on payment already refunded: add-on ended', refundEffects);
  }
  const olderThanApplied =
    base.addonSnapshotUpdatedAt !== null &&
    snapshot.updatedAt !== null &&
    snapshot.updatedAt.getTime() < base.addonSnapshotUpdatedAt.getTime();
  if (olderThanApplied || base.addonStatus === 'canceled') {
    // An add-on that ended here but that Creem still reports live is cancelled again.
    if (base.addonStatus === 'canceled' && !isEndedAtCreem(snapshot.status)) {
      const cancel = await queueImmediateCancel(tx, {
        providerSubscriptionId: snapshot.id,
        reason: 'addon-ended',
        reopen: true,
      });
      return result('applied', base, 'add-on ended here but still live at Creem', [cancel]);
    }
    return result('unchanged', base, 'add-on snapshot is not newer than the applied one');
  }

  const effects: SubscriptionEffect[] = [];
  // Creem's `unpaid` (retries exhausted, not yet canceled) is the same grace situation as
  // `past_due`: the units stay through the grace window and are dropped, as `unpaid`, after it.
  const status = snapshot.status === 'unpaid' ? 'past_due' : snapshot.status;
  const carries = addonCarriesUnits(status);
  const baseCanCarry = isAccessibleStatus(base.status) && base.tier === EXTRA_SITE_TIER;
  const pastDueSince = addonPastDueSince(base, status, now);
  const graceRanOut =
    pastDueSince !== null &&
    now.getTime() >= pastDueSince.getTime() + context.config.graceDays * DAY_MS;
  let addonStatus: string = status === 'trialing' ? 'active' : status;
  let target = 0;
  if (carries && baseCanCarry) {
    // A past-due add-on keeps its units for the grace window only, like the base plan's access.
    target = graceRanOut ? 0 : unitsOf(snapshot);
  } else if (carries && base.status === 'incomplete') {
    addonStatus = 'held'; // paid before the base plan: waits until the base is active
  } else if (carries) {
    addonStatus = 'canceled';
    effects.push(
      await queueImmediateCancel(tx, {
        providerSubscriptionId: snapshot.id,
        reason: 'addon-ended',
      }),
    );
  }
  if (!carries && status !== 'canceled') addonStatus = status;
  if (status === 'canceled' || status === 'expired') addonStatus = 'canceled';

  const periodEnd = snapshot.periodEnd ?? base.addonCurrentPeriodEnd;
  const canHold = carries && baseCanCarry && !graceRanOut;
  const units =
    canHold && holdsDecrease(base, snapshot, target, now) ? base.extraSiteUnits : target;
  const pending = units === base.pendingExtraSiteUnits ? null : base.pendingExtraSiteUnits;
  // Units dropped for want of payment end any decrease that was waiting for the period end:
  // there is nothing left to decrease, and the add-on view must not offer to wait for it.
  const droppedUnpaid = carries && baseCanCarry && graceRanOut && units < base.extraSiteUnits;
  const clearedPending =
    addonStatus === 'canceled' || addonStatus === 'held' || droppedUnpaid ? null : pending;

  const monthly = addonMonthlyItems(base, units, now);
  const limits = limitsFor(base.tier as 'Agency', units);
  await tx.subscription.update({
    where: { id: base.id },
    data: {
      extraSiteUnits: units,
      pendingExtraSiteUnits: clearedPending,
      addonStatus,
      addonPastDueSince: pastDueSince,
      addonCurrentPeriodEnd: periodEnd,
      addonSnapshotUpdatedAt: snapshot.updatedAt ?? base.addonSnapshotUpdatedAt,
      siteLimit: limits.siteLimit,
      monthlyItemsTier: monthly.tier,
      monthlyItemsExtraSiteUnits: monthly.extraSiteUnits,
      monthlyItemsFrom: monthly.from,
    },
  });
  // More units bring back the sites an unpaid add-on had paused; fewer pause the surplus.
  if (units !== base.extraSiteUnits) {
    await enforceInTransaction(tx, {
      subscriptionId: base.id,
      now,
      graceDays: context.config.graceDays,
      // Sites that lose their slot because the add-on was not paid come back with the payment.
      ...(droppedUnpaid ? { surplusPauseReason: 'unpaid' as const } : {}),
    });
  }
  return result('applied', base, null, effects);
}

/** When the add-on went past due: never later than the end of its last paid period; null when it is not past due. */
function addonPastDueSince(base: Subscription, status: string, now: Date): Date | null {
  if (status !== 'past_due') return null;
  if (base.addonPastDueSince !== null) return base.addonPastDueSince;
  const lastPaidEnd = base.addonCurrentPeriodEnd;
  return lastPaidEnd !== null && lastPaidEnd.getTime() < now.getTime() ? lastPaidEnd : now;
}

/**
 * Creem lowers the units when we send the decrease, 72 hours before the add-on's period
 * ends, but the customer paid for the old count until then. The old count is held only
 * until the period END STORED WHEN THE DECREASE WAS SENT: once that moment has passed, or
 * the snapshot's period has started a new one, the lower count is what the add-on is.
 *
 * A decrease is outstanding when Creem holds fewer units than the row while a stored
 * `pending` is at or below that count. The stored value may be lower than Creem's: after a
 * decrease 5 to 2 was sent, a request for none (0) or for fewer than 2 changes only the
 * stored value, and the paid 5 still run to the period end.
 */
function holdsDecrease(
  base: Subscription,
  snapshot: CreemSubscriptionSnapshot,
  target: number,
  now: Date,
): boolean {
  const pending = base.pendingExtraSiteUnits;
  if (pending === null || pending > target || target >= base.extraSiteUnits) return false;
  const sentPeriodEnd = base.addonCurrentPeriodEnd ?? snapshot.periodEnd;
  if (sentPeriodEnd === null || now.getTime() >= sentPeriodEnd.getTime()) return false;
  const renewed =
    snapshot.periodStart !== null && snapshot.periodStart.getTime() >= sentPeriodEnd.getTime();
  return !renewed;
}

/** D-C17 for units: more sites switch on at once, their monthly items wait for the next service month. */
function addonMonthlyItems(
  base: Subscription,
  units: number,
  now: Date,
): { tier: string | null; extraSiteUnits: number | null; from: Date | null } {
  const waiting = base.monthlyItemsFrom !== null && now.getTime() < base.monthlyItemsFrom.getTime();
  if (waiting) {
    return {
      tier: base.monthlyItemsTier,
      extraSiteUnits: base.monthlyItemsExtraSiteUnits,
      from: base.monthlyItemsFrom,
    };
  }
  if (units > base.extraSiteUnits && base.status === 'active') {
    return {
      tier: base.tier,
      extraSiteUnits: base.extraSiteUnits,
      from: nextServiceMonthStart(
        base.billingPeriod as 'month' | 'year',
        base.currentPeriodStart,
        base.currentPeriodEnd,
        now,
      ),
    };
  }
  return { tier: null, extraSiteUnits: null, from: null };
}
