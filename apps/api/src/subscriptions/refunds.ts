// Refunds and disputes of subscription payments.
//
// Money rules (plan section 14):
//  * a MONTHLY plan has a 14-day refund of everything paid in the current period
//    (upgrade prorations included), for a customer's first subscription only; it
//    cancels the subscription at once and goes out through Creem's full-refund API;
//  * an ANNUAL plan's pro-rata refund cannot be made through that API (it takes no
//    amount), so it becomes an owner-action request and an owner alert;
//  * a refund Creem reports for a subscription payment that nobody asked for here
//    cancels the subscription and tells the owner;
//  * a full refund of the period's payment, or a dispute, voids the period's
//    monthly scan grants, which denies reading their reports.
// Refunded amounts come from the transaction, so a resend under a new event id
// cannot count a refund twice.

import type { Prisma, PrismaClient, Subscription, SubscriptionPayment } from '@prisma/client';

import { CreemApiError } from '../billing/creem/client.ts';
import { CREEM_PROVIDER } from '../billing/creem/config.ts';
import type { CreemDisputeCreatedEvent, CreemRefundCreatedEvent } from '../billing/creem/events.ts';
import { NOTHING, WEBHOOK_OUTCOMES, type DispatchResult } from '../billing/webhook-outcomes.ts';
import { conflict, notFound } from '../http/errors.ts';
import { describeError } from '../http/logger.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import { enforceSubscriptionState } from './enforce-limits.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { DAY_MS, REFUND_WINDOW_DAYS } from './subscription-state.ts';

export type RefundRequestOutcome = 'refund-requested' | 'owner-notified';

const OPEN_REQUEST_STATUSES = ['requested', 'sent', 'owner-action'];

async function liveSubscription(
  tx: Prisma.TransactionClient,
  accountId: string,
): Promise<Subscription | null> {
  return tx.subscription.findFirst({ where: { accountId, accountActiveKey: accountId } });
}

/** Whether this customer had a subscription before: the 14-day refund is for a first one only. */
async function hadEarlierSubscription(
  tx: Pick<PrismaClient, 'subscription'>,
  row: Subscription,
): Promise<boolean> {
  const earlier = await tx.subscription.count({
    where: {
      id: { not: row.id },
      firstPaidAt: { not: null },
      OR: [
        { providerCustomerId: row.providerCustomerId },
        { customerEmailHash: row.customerEmailHash },
      ],
    },
  });
  return earlier > 0;
}

function paymentsOfPeriod(tx: Prisma.TransactionClient, row: Subscription) {
  return tx.subscriptionPayment.findMany({
    where: { subscriptionId: row.id, paidAt: { gte: row.currentPeriodStart } },
    orderBy: { paidAt: 'asc' },
  });
}

/** What the customer may ask for, for the cabinet's view. */
export async function refundEligibility(
  tx: Pick<PrismaClient, 'subscription' | 'subscriptionRefundRequest'>,
  row: Subscription,
  now: Date,
): Promise<{
  kind: 'full-14-day' | 'annual-prorata';
  automatic: boolean;
  requested: boolean;
} | null> {
  if (row.status === 'canceled' || row.status === 'incomplete' || row.firstPaidAt === null)
    return null;
  const requested =
    (await tx.subscriptionRefundRequest.count({ where: { subscriptionId: row.id } })) > 0;
  if (row.billingPeriod === 'year') return { kind: 'annual-prorata', automatic: false, requested };
  const insideWindow = now.getTime() - row.firstPaidAt.getTime() <= REFUND_WINDOW_DAYS * DAY_MS;
  if (!insideWindow || (await hadEarlierSubscription(tx, row))) return null;
  return { kind: 'full-14-day', automatic: true, requested };
}

export interface RefundRequestResult {
  readonly outcome: RefundRequestOutcome;
}

export async function requestRefund(
  runtime: SubscriptionRuntime,
  accountId: string,
): Promise<RefundRequestResult> {
  const now = runtime.now();
  const prepared = await runtime.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
    const row = await liveSubscription(tx, accountId);
    if (row === null) throw notFound('no subscription to refund');
    const eligibility = await refundEligibility(tx, row, now);
    if (eligibility === null) {
      throw conflict('REFUND_NOT_AVAILABLE', 'this subscription is not eligible for a refund');
    }
    if (eligibility.requested) {
      throw conflict(
        'REFUND_ALREADY_REQUESTED',
        'a refund was already requested for this subscription',
      );
    }
    const payments = await paymentsOfPeriod(tx, row);
    const owed = payments.filter((payment) => payment.refundedCents < payment.amountCents);
    if (owed.length === 0) throw conflict('REFUND_NOT_AVAILABLE', 'there is nothing to refund');
    if (eligibility.automatic) {
      await tx.subscriptionRefundRequest.create({
        data: {
          subscriptionId: row.id,
          kind: 'full-14-day',
          paymentIdsJson: JSON.stringify(owed.map((payment) => payment.id)),
          amountCents: owed.reduce(
            (sum, payment) => sum + payment.amountCents - payment.refundedCents,
            0,
          ),
        },
      });
      return { row, automatic: true, amountCents: 0 };
    }
    const amountCents = proRataAmount(row, owed, now);
    await tx.subscriptionRefundRequest.create({
      data: {
        subscriptionId: row.id,
        kind: 'annual-prorata',
        paymentIdsJson: JSON.stringify(owed.map((payment) => payment.id)),
        amountCents,
        status: 'owner-action',
      },
    });
    return { row, automatic: false, amountCents };
  });

  if (!prepared.automatic) {
    await runtime.ownerAlert.notify({
      subject: 'Annual refund to issue by hand',
      detail: `Account ${prepared.row.accountId}, subscription ${prepared.row.providerSubscriptionId}: the customer asked for a pro-rata refund of about ${prepared.amountCents} cents. Creem's refund API is full-only; issue it in the Creem dashboard.`,
    });
    return { outcome: 'owner-notified' };
  }
  await runRefundRequests(runtime, prepared.row.id);
  return { outcome: 'refund-requested' };
}

/** The unused part of the year, by days: an estimate for the owner, who decides the figure. */
function proRataAmount(row: Subscription, owed: readonly SubscriptionPayment[], now: Date): number {
  const total = row.currentPeriodEnd.getTime() - row.currentPeriodStart.getTime();
  const left = Math.max(0, row.currentPeriodEnd.getTime() - now.getTime());
  const paid = owed.reduce((sum, payment) => sum + payment.amountCents - payment.refundedCents, 0);
  return total <= 0 ? 0 : Math.floor((paid * left) / total);
}

/**
 * Sends every `requested` refund of one subscription (or all) to Creem, after making sure the
 * subscription itself is cancelled. Safe to run repeatedly: a payment already
 * refunded is skipped, and a request that cannot be sent stays `requested`.
 */
export async function runRefundRequests(
  runtime: SubscriptionRuntime,
  subscriptionId?: string,
): Promise<number> {
  const requests = await runtime.prisma.subscriptionRefundRequest.findMany({
    where: { status: 'requested', ...(subscriptionId === undefined ? {} : { subscriptionId }) },
    include: { subscription: true },
    take: 50,
  });
  let sent = 0;
  for (const request of requests) {
    try {
      if (await sendRequest(runtime, request)) sent += 1;
    } catch (error) {
      runtime.logger.warn('subscription refund request could not be sent', {
        subscriptionId: request.subscriptionId,
        error: describeError(error),
      });
    }
  }
  return sent;
}

async function sendRequest(
  runtime: SubscriptionRuntime,
  request: Prisma.SubscriptionRefundRequestGetPayload<{ include: { subscription: true } }>,
): Promise<boolean> {
  const subscription = request.subscription;
  await ensureCancelled(runtime, subscription.providerSubscriptionId);
  const ids = JSON.parse(request.paymentIdsJson) as string[];
  const payments = await runtime.prisma.subscriptionPayment.findMany({
    where: { id: { in: ids } },
  });
  const refundIds: string[] = [];
  for (const payment of payments) {
    if (payment.refundedCents >= payment.amountCents) continue;
    try {
      const refund = await runtime.client.refundTransaction(payment.providerTransactionId);
      if (refund.refundId !== null) refundIds.push(refund.refundId);
    } catch (error) {
      if (
        error instanceof CreemApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 429
      ) {
        await runtime.prisma.subscriptionRefundRequest.update({
          where: { id: request.id },
          data: { status: 'failed', providerRefundIdsJson: JSON.stringify(refundIds) },
        });
        await runtime.ownerAlert.notify({
          subject: 'Subscription refund refused by Creem',
          detail: `Subscription ${subscription.providerSubscriptionId}, transaction ${payment.providerTransactionId}: ${error.detail ?? error.message}. Refund it by hand.`,
        });
        return false;
      }
      throw error;
    }
  }
  await runtime.prisma.subscriptionRefundRequest.update({
    where: { id: request.id },
    data: { status: 'sent', providerRefundIdsJson: JSON.stringify(refundIds) },
  });
  await enforceSubscriptionState(runtime.prisma, {
    subscriptionId: subscription.id,
    now: runtime.now(),
    graceDays: runtime.config.graceDays,
    endedReason: 'refunded',
  });
  return true;
}

/** Cancels at Creem unless it already is, then records what Creem now says. */
export async function ensureCancelled(
  runtime: SubscriptionRuntime,
  providerSubscriptionId: string,
): Promise<void> {
  const snapshot = await runtime.client.getSubscription(providerSubscriptionId);
  if (snapshot !== null && snapshot.status !== 'canceled' && snapshot.status !== 'expired') {
    await runtime.client.cancel(providerSubscriptionId, 'immediate');
  }
  await fetchAndApply(runtime, providerSubscriptionId, 'refund');
}

// ---------------------------------------------------------------------------
// Webhook side: refund.created and dispute.created for a subscription payment.
// ---------------------------------------------------------------------------

export interface RefundHandlerContext {
  readonly now: Date;
  /** `object.transaction.refunded_amount`, when the event carries it. */
  readonly transactionRefundedCents: number | null;
}

export interface SubscriptionRefundResult {
  readonly result: DispatchResult;
  readonly effects: readonly SubscriptionEffect[];
}

async function findPayment(
  tx: Prisma.TransactionClient,
  transactionId: string | null,
  orderId: string | null,
): Promise<(SubscriptionPayment & { subscription: Subscription }) | null> {
  if (transactionId !== null) {
    const byTransaction = await tx.subscriptionPayment.findUnique({
      where: {
        provider_providerTransactionId: {
          provider: CREEM_PROVIDER,
          providerTransactionId: transactionId,
        },
      },
      include: { subscription: true },
    });
    if (byTransaction !== null) return byTransaction;
  }
  if (orderId === null) return null;
  return tx.subscriptionPayment.findFirst({
    where: { providerOrderId: orderId },
    include: { subscription: true },
  });
}

function handled(
  subscription: Subscription,
  orderId: string | null,
  reason: string | null,
): DispatchResult {
  return {
    ...NOTHING,
    outcome: WEBHOOK_OUTCOMES.processed,
    reason,
    accountId: subscription.accountId,
    orderId,
  };
}

/** Voids what the period's payment bought: its monthly scan grants. */
async function voidPeriodGrants(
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

/** Null when the refund is not for a subscription payment: the one-time path handles it. */
export async function handleSubscriptionRefund(
  tx: Prisma.TransactionClient,
  event: CreemRefundCreatedEvent,
  context: RefundHandlerContext,
): Promise<SubscriptionRefundResult | null> {
  const payment = await findPayment(tx, event.transactionId, event.orderId);
  if (payment === null) return null;
  const refundedCents = Math.min(
    payment.amountCents,
    Math.max(payment.refundedCents, context.transactionRefundedCents ?? event.refundAmount ?? 0),
  );
  const applied = await applyPaymentRefund(tx, payment, refundedCents, event.refundId, context.now);
  return {
    result: handled(payment.subscription, event.orderId, applied.reason),
    effects: applied.effects,
  };
}

/**
 * Records that a payment has been refunded up to `refundedCents` and does what that
 * means for the subscription. Shared by the refund webhook and the reconciliation
 * pass, so a refund whose event was lost is still acted on.
 */
export async function applyPaymentRefund(
  tx: Prisma.TransactionClient,
  payment: SubscriptionPayment & { subscription: Subscription },
  refundedCents: number,
  refundId: string | null,
  now: Date,
): Promise<{ effects: SubscriptionEffect[]; reason: string }> {
  const subscription = payment.subscription;
  await tx.subscriptionPayment.update({ where: { id: payment.id }, data: { refundedCents } });
  const full = refundedCents >= payment.amountCents;
  const effects: SubscriptionEffect[] = [];
  const matched = await settleRequests(tx, subscription.id, payment.id, refundId, now);

  if (payment.kind === 'addon') {
    if (
      full &&
      subscription.addonProviderSubscriptionId !== null &&
      subscription.addonStatus !== 'canceled'
    ) {
      effects.push({
        kind: 'cancel-immediately',
        providerSubscriptionId: subscription.addonProviderSubscriptionId,
        reason: 'the add-on payment was refunded',
      });
    }
    return { effects, reason: 'add-on payment refunded' };
  }
  if (full) await voidPeriodGrants(tx, subscription.id, payment.periodStart, 'refund', now);
  if (subscription.status !== 'canceled') {
    effects.push({
      kind: 'cancel-immediately',
      providerSubscriptionId: subscription.providerSubscriptionId,
      reason: 'a payment was refunded',
    });
  }
  effects.push({
    kind: 'enforce',
    subscriptionId: subscription.id,
    keep: null,
    endedReason: 'refunded',
  });
  if (!matched) {
    effects.push({
      kind: 'owner-alert',
      subject: 'Refund nobody requested in FluxRadar',
      detail: `Subscription ${subscription.providerSubscriptionId} (account ${subscription.accountId}) had a ${full ? 'full' : 'partial'} refund made in Creem; the subscription is being cancelled.`,
    });
  }
  return { effects, reason: full ? 'payment fully refunded' : 'payment partly refunded' };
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

export async function handleSubscriptionDispute(
  tx: Prisma.TransactionClient,
  event: CreemDisputeCreatedEvent,
  now: Date,
): Promise<SubscriptionRefundResult | null> {
  const payment = await findPayment(tx, null, event.orderId);
  if (payment === null) return null;
  const subscription = payment.subscription;
  await voidPeriodGrants(tx, subscription.id, payment.periodStart, 'dispute', now);
  const effects: SubscriptionEffect[] = [
    { kind: 'enforce', subscriptionId: subscription.id, keep: null, endedReason: 'refunded' },
    {
      kind: 'owner-alert',
      subject: 'Dispute on a subscription payment',
      detail: `Subscription ${subscription.providerSubscriptionId} (account ${subscription.accountId}) has a dispute; the subscription is being cancelled.`,
    },
  ];
  if (subscription.status !== 'canceled') {
    effects.unshift({
      kind: 'cancel-immediately',
      providerSubscriptionId: subscription.providerSubscriptionId,
      reason: 'a payment was disputed',
    });
  }
  return { result: handled(subscription, event.orderId, 'payment disputed'), effects };
}
