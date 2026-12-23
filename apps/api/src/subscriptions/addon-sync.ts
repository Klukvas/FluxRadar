// The Agency extra-site add-on, as the lifecycle sees it.
//
// An add-on is a separate Creem subscription, coupled to the base one: it only
// ever ADDS site slots, its access never exceeds the base plan's, and it ends
// whenever the base plan ends, shrinks or is refunded. Its payments are recorded
// on the base row (kind `addon`). It has its own period and its own ordering key.

import type { Prisma, Subscription } from '@prisma/client';

import type { CreemSubscriptionSnapshot } from './creem-subscription-client.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import { recordSubscriptionPayment } from './subscription-payments.ts';
import { nextServiceMonthStart } from '../monitoring/service-month.ts';
import {
  EXTRA_SITE_TIER,
  addonCarriesUnits,
  isAccessibleStatus,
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

/** A paid add-on that cannot be attached is cancelled and its payment refunded. */
function cancelAndRefund(
  snapshot: CreemSubscriptionSnapshot,
  accountId: string,
  why: string,
): SubscriptionEffect[] {
  const effects: SubscriptionEffect[] = [
    { kind: 'cancel-immediately', providerSubscriptionId: snapshot.id, reason: why },
    {
      kind: 'owner-alert',
      subject: 'Extra-site add-on could not be attached',
      detail: `Account ${accountId}: add-on ${snapshot.id} was cancelled and is being refunded: ${why}.`,
    },
  ];
  if (snapshot.lastTransaction !== null) {
    effects.push({ kind: 'refund-transaction', transactionId: snapshot.lastTransaction.id });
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
  const refuse = async (why: string): Promise<SyncOutcome> => {
    await tx.subscriptionCheckout.updateMany({
      where: { id: checkout.id, status: { in: ['created', 'expired'] } },
      data: { status: 'rejected', statusReason: why },
    });
    return {
      resolution: 'rejected',
      reason: why,
      accountId: checkout.accountId,
      subscriptionId: live?.id ?? null,
      effects: cancelAndRefund(snapshot, checkout.accountId, why),
    };
  };
  if (live === null) return refuse('no live base subscription');
  const base = await lockSubscription(tx, live.id);
  if (base.tier !== EXTRA_SITE_TIER) return refuse('extra sites belong to the Agency plan');
  if (base.addonProviderSubscriptionId !== null && base.addonStatus !== 'canceled') {
    return refuse('the account already has an extra-site add-on');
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
  await recordSubscriptionPayment(tx, snapshot.lastTransaction, {
    subscriptionId: base.id,
    now,
    periodStart: snapshot.periodStart,
    periodEnd: snapshot.periodEnd,
    isAddon: true,
  });
  const olderThanApplied =
    base.addonSnapshotUpdatedAt !== null &&
    snapshot.updatedAt !== null &&
    snapshot.updatedAt.getTime() < base.addonSnapshotUpdatedAt.getTime();
  if (olderThanApplied || base.addonStatus === 'canceled') {
    return result('unchanged', base, 'add-on snapshot is not newer than the applied one');
  }

  const effects: SubscriptionEffect[] = [];
  const carries = addonCarriesUnits(snapshot.status);
  const baseTerminal = base.status === 'canceled';
  const baseCanCarry = isAccessibleStatus(base.status) && base.tier === EXTRA_SITE_TIER;
  let addonStatus: string = snapshot.status === 'trialing' ? 'active' : snapshot.status;
  let target = 0;
  if (carries && baseCanCarry) {
    target = unitsOf(snapshot);
  } else if (carries && base.status === 'incomplete') {
    addonStatus = 'held'; // paid before the base plan: waits until the base is active
  } else if (carries) {
    addonStatus = 'canceled';
    effects.push({
      kind: 'cancel-immediately',
      providerSubscriptionId: snapshot.id,
      reason: baseTerminal ? 'the base plan ended' : 'the base plan does not carry extra sites',
    });
  }
  if (!carries && snapshot.status !== 'canceled') addonStatus = snapshot.status;
  if (snapshot.status === 'canceled' || snapshot.status === 'expired') addonStatus = 'canceled';

  const periodEnd = snapshot.periodEnd ?? base.addonCurrentPeriodEnd;
  const decreaseInFlight =
    base.pendingExtraSiteUnits === target &&
    target < base.extraSiteUnits &&
    periodEnd !== null &&
    now.getTime() < periodEnd.getTime();
  const units = decreaseInFlight ? base.extraSiteUnits : target;
  const pending = units === base.pendingExtraSiteUnits ? null : base.pendingExtraSiteUnits;
  const clearedPending = addonStatus === 'canceled' || addonStatus === 'held' ? null : pending;

  const monthly = addonMonthlyItems(base, units, now);
  const limits = limitsFor(base.tier as 'Agency', units);
  await tx.subscription.update({
    where: { id: base.id },
    data: {
      extraSiteUnits: units,
      pendingExtraSiteUnits: clearedPending,
      addonStatus,
      addonCurrentPeriodEnd: periodEnd,
      addonSnapshotUpdatedAt: snapshot.updatedAt ?? base.addonSnapshotUpdatedAt,
      siteLimit: limits.siteLimit,
      monthlyItemsTier: monthly.tier,
      monthlyItemsExtraSiteUnits: monthly.extraSiteUnits,
      monthlyItemsFrom: monthly.from,
    },
  });
  if (units < base.extraSiteUnits) {
    effects.push({ kind: 'enforce', subscriptionId: base.id, keep: null });
  }
  return result('applied', base, null, effects);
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
