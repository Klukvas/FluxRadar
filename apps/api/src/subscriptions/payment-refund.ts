// What a refunded (or disputed) subscription payment means for the subscription.
//
// Shared by the refund webhook, the dispute webhook, the daily reconciliation and a
// payment that is first seen already refunded, all inside the caller's transaction.
// Access ends LOCALLY in that same transaction and the cancellation at Creem is
// recorded durably (cancel-queue.ts): a single failed call to Creem can never leave
// a customer entitled to, or charged for, a plan they were refunded (D-C29).

import type { Prisma, Subscription, SubscriptionPayment } from '@prisma/client';
import type { SubscriptionTier } from '@fluxradar/contracts';

import { queueImmediateCancel } from './cancel-queue.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import { enforceInTransaction } from './enforce-limits.ts';
import { lockAccountRow, lockSubscription } from './sync-types.ts';
import { limitsFor } from './subscription-state.ts';

const OPEN_REQUEST_STATUSES = ['requested', 'sent', 'owner-action'];

export type PaymentWithSubscription = SubscriptionPayment & { subscription: Subscription };

/** Voids what the period's payment bought: its monthly scan grants. */
export async function voidPeriodGrants(
  tx: Prisma.TransactionClient,
  subscriptionId: string,
  billingPeriodStart: Date,
  reason: 'refund' | 'dispute',
  now: Date,
): Promise<void> {
  await tx.monthlyScanGrant.updateMany({
    where: { subscriptionId, billingPeriodStart, status: { not: 'void' } },
    data: { status: 'void', voidReason: reason, voidedAt: now },
  });
}

/** Ends the add-on locally (its units go, the site limit shrinks) and records its cancellation. */
async function endAddonLocally(
  tx: Prisma.TransactionClient,
  subscription: Subscription,
  reason: string,
): Promise<SubscriptionEffect[]> {
  const addonId = subscription.addonProviderSubscriptionId;
  if (addonId === null || subscription.addonStatus === 'canceled') return [];
  const limits = limitsFor(subscription.tier as SubscriptionTier, 0);
  await tx.subscription.update({
    where: { id: subscription.id },
    data: {
      addonStatus: 'canceled',
      extraSiteUnits: 0,
      pendingExtraSiteUnits: null,
      addonEndForDowngrade: false,
      siteLimit: limits.siteLimit,
    },
  });
  return [await queueImmediateCancel(tx, { providerSubscriptionId: addonId, reason })];
}

/**
 * Ends the subscription's access now (and its add-on's) and records the cancellations
 * Creem still has to confirm. The paid time that is left is forfeited: the money is
 * going back or was disputed.
 */
export async function endAccessLocally(
  tx: Prisma.TransactionClient,
  subscription: Subscription,
  now: Date,
  reason: string,
): Promise<SubscriptionEffect[]> {
  const effects = await endAddonLocally(tx, subscription, `${reason}-addon`);
  const periodEnd =
    now.getTime() < subscription.currentPeriodEnd.getTime() ? now : subscription.currentPeriodEnd;
  await tx.subscription.update({
    where: { id: subscription.id },
    data: {
      status: 'canceled',
      canceledAt: now,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: periodEnd,
      accountActiveKey: null,
      pendingTier: null,
      pendingKeepJson: null,
      pendingChangeAt: null,
      pendingChangeSentAt: null,
      pendingChangeAlertedAt: null,
      pendingExtraSiteUnits: null,
      endReason: subscription.endReason ?? reason,
    },
  });
  effects.push(
    await queueImmediateCancel(tx, {
      providerSubscriptionId: subscription.providerSubscriptionId,
      reason,
    }),
  );
  return effects;
}

/** Marks our own requests that this refund answers; false when none was open (an unmatched refund). */
async function settleRequests(
  tx: Prisma.TransactionClient,
  subscriptionId: string,
  paymentId: string,
  refundId: string | null,
  now: Date,
): Promise<boolean> {
  const requests = await tx.subscriptionRefundRequest.findMany({
    where: { subscriptionId, status: { in: OPEN_REQUEST_STATUSES } },
  });
  let matched = false;
  for (const request of requests) {
    const paymentIds = JSON.parse(request.paymentIdsJson) as string[];
    if (!paymentIds.includes(paymentId)) continue;
    matched = true;
    const refunds = new Set(JSON.parse(request.providerRefundIdsJson ?? '[]') as string[]);
    if (refundId !== null) refunds.add(refundId);
    const payments = await tx.subscriptionPayment.findMany({ where: { id: { in: paymentIds } } });
    const allBack = payments.every((payment) => payment.refundedCents >= payment.amountCents);
    // An annual request is settled by the owner's refund, whatever its amount.
    const done = allBack || request.kind === 'annual-prorata';
    await tx.subscriptionRefundRequest.update({
      where: { id: request.id },
      data: {
        providerRefundIdsJson: JSON.stringify([...refunds]),
        ...(done ? { status: 'succeeded', resolvedAt: now } : {}),
      },
    });
  }
  return matched;
}

/**
 * Records that a payment has been refunded up to `refundedCents` and does what that
 * means for the subscription: its grants are voided on a full refund, access ends now,
 * the cancellation at Creem is queued, and the owner hears of a refund nobody asked for here.
 * The sites and questions that access no longer covers are paused in the same transaction,
 * under the account lock, so there is no commit where a refunded plan still runs.
 */
export async function applyPaymentRefund(
  tx: Prisma.TransactionClient,
  payment: PaymentWithSubscription,
  refundedCents: number,
  refundId: string | null,
  now: Date,
  graceDays: number,
): Promise<{ effects: SubscriptionEffect[]; reason: string }> {
  await lockAccountRow(tx, payment.subscription.accountId);
  // The rows the caller read were read before this lock: a snapshot, another refund or a
  // cancellation may have committed while it was awaited. Decide on what is there now.
  const subscription = await lockSubscription(tx, payment.subscriptionId);
  const stored = await tx.subscriptionPayment.findUniqueOrThrow({ where: { id: payment.id } });
  const refunded = Math.min(stored.amountCents, Math.max(stored.refundedCents, refundedCents));
  await tx.subscriptionPayment.update({
    where: { id: payment.id },
    data: { refundedCents: refunded },
  });
  const full = refunded >= stored.amountCents;
  const matched = await settleRequests(tx, subscription.id, payment.id, refundId, now);

  // A refused add-on's payment belongs to no add-on of this account: only its request settles.
  if (stored.kind === 'addon-refused') {
    return { effects: [], reason: 'refused add-on payment refunded' };
  }
  if (stored.kind === 'addon') {
    const effects = full ? await endAddonLocally(tx, subscription, 'addon-refunded') : [];
    if (effects.length > 0) {
      await enforceInTransaction(tx, { subscriptionId: subscription.id, now, graceDays });
    }
    return { effects, reason: 'add-on payment refunded' };
  }

  if (full) await voidPeriodGrants(tx, subscription.id, payment.periodStart, 'refund', now);
  const effects: SubscriptionEffect[] =
    subscription.status === 'canceled'
      ? []
      : await endAccessLocally(tx, subscription, now, 'refunded');
  await enforceInTransaction(tx, {
    subscriptionId: subscription.id,
    now,
    graceDays,
    endedReason: 'refunded',
  });
  if (!matched) {
    effects.push({
      kind: 'owner-alert',
      subject: 'Refund nobody requested in FluxRadar',
      detail: `Subscription ${subscription.providerSubscriptionId} (account ${subscription.accountId}) had a ${full ? 'full' : 'partial'} refund made in Creem; access has ended and the cancellation at Creem has been requested.`,
    });
  }
  return { effects, reason: full ? 'payment fully refunded' : 'payment partly refunded' };
}

/**
 * Queues a full refund of one payment as our own request, merging into the request of
 * that kind the subscription already has. False when the payment is already refunded
 * or already part of a request.
 */
export async function requestRefundOfPayment(
  tx: Prisma.TransactionClient,
  subscriptionId: string,
  kind: 'full-14-day' | 'addon-refused',
  stored: SubscriptionPayment,
): Promise<boolean> {
  // Read again: the refund path may have just recorded a refund on this very row.
  const payment = await tx.subscriptionPayment.findUniqueOrThrow({ where: { id: stored.id } });
  const owed = payment.amountCents - payment.refundedCents;
  if (owed <= 0) return false;
  const existing = await tx.subscriptionRefundRequest.findUnique({
    where: { subscriptionId_kind: { subscriptionId, kind } },
  });
  if (existing === null) {
    await tx.subscriptionRefundRequest.create({
      data: {
        subscriptionId,
        kind,
        paymentIdsJson: JSON.stringify([payment.id]),
        amountCents: owed,
      },
    });
    return true;
  }
  const ids = JSON.parse(existing.paymentIdsJson) as string[];
  if (ids.includes(payment.id)) return false;
  await tx.subscriptionRefundRequest.update({
    where: { id: existing.id },
    data: {
      paymentIdsJson: JSON.stringify([...ids, payment.id]),
      amountCents: existing.amountCents + owed,
      status: 'requested',
      resolvedAt: null,
    },
  });
  return true;
}
