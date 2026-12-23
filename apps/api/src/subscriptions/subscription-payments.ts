// Subscription payments, keyed on the provider's transaction id.
//
// A payment is recorded once however many events, resends or reconciliation
// passes mention it, so a manual resend under a new event id can never count
// money twice. Only transactions that actually took money are recorded.
//
// A payment is always inserted as "nothing refunded yet"; when Creem already shows a
// refund on it, `applyRecordedRefund` runs the refund path on the new row, so a
// payment first seen already refunded ends access instead of granting it.

import type { Prisma, Subscription, SubscriptionPayment } from '@prisma/client';
import type { SubscriptionPaymentKind } from '@fluxradar/contracts';

import { CREEM_PROVIDER } from '../billing/creem/config.ts';
import type { CreemTransactionSnapshot } from './creem-subscription-client.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import { applyPaymentRefund } from './payment-refund.ts';

const PAID_LIKE_STATUSES = ['paid', 'partialRefund', 'refunded', 'chargedBack', 'chargeback'];
const FULLY_REVERSED_STATUSES = ['refunded', 'chargedBack', 'chargeback'];

export interface PaymentContext {
  readonly subscriptionId: string;
  readonly now: Date;
  /** The snapshot's period, used when the transaction states none. */
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
  readonly isAddon: boolean;
  /** Records the payment under this kind instead of working it out (a refused add-on's payment). */
  readonly kindOverride?: SubscriptionPaymentKind;
}

export interface RecordedPayment {
  readonly payment: SubscriptionPayment;
  readonly isNew: boolean;
  /** What Creem says is already refunded on it (cents); the row itself starts at 0. */
  readonly providerRefundedCents: number;
  /** False for a transaction that is refunded or charged back: it never buys access. */
  readonly countsAsPaid: boolean;
}

const PERIOD_TOLERANCE_MS = 60 * 60 * 1000;

/**
 * A snapshot's period belongs to a transaction only when the transaction was paid for it:
 * if Creem has rolled the period forward while its latest transaction is still the old
 * payment, that payment does not cover the new period (D-C28).
 */
export function snapshotPeriodAppliesTo(
  transaction: CreemTransactionSnapshot,
  snapshotPeriodStart: Date | null,
): boolean {
  if (transaction.createdAt === null || snapshotPeriodStart === null) return true;
  return transaction.createdAt.getTime() >= snapshotPeriodStart.getTime() - PERIOD_TOLERANCE_MS;
}

export function isPaidLike(transaction: CreemTransactionSnapshot): boolean {
  return PAID_LIKE_STATUSES.includes(transaction.status);
}

function refundedAtProvider(transaction: CreemTransactionSnapshot, amountCents: number): number {
  return FULLY_REVERSED_STATUSES.includes(transaction.status)
    ? Math.max(transaction.refundedCents, amountCents)
    : transaction.refundedCents;
}

function describeTransaction(
  payment: SubscriptionPayment,
  transaction: CreemTransactionSnapshot,
  isNew: boolean,
): RecordedPayment {
  const providerRefundedCents = refundedAtProvider(transaction, payment.amountCents);
  return {
    payment,
    isNew,
    providerRefundedCents,
    countsAsPaid: providerRefundedCents < payment.amountCents || payment.amountCents === 0,
  };
}

/** Records the transaction when it took money; returns null for one that did not. */
export async function recordSubscriptionPayment(
  tx: Prisma.TransactionClient,
  transaction: CreemTransactionSnapshot | null,
  context: PaymentContext,
): Promise<RecordedPayment | null> {
  if (transaction === null || !isPaidLike(transaction)) return null;
  const existing = await tx.subscriptionPayment.findUnique({
    where: {
      provider_providerTransactionId: {
        provider: CREEM_PROVIDER,
        providerTransactionId: transaction.id,
      },
    },
  });
  // A refund is never folded in silently here: it changes what the customer may use, so
  // only the refund handlers (the webhook and the reconciliation) record and act on it.
  const contextPeriod = snapshotPeriodAppliesTo(transaction, context.periodStart)
    ? { start: context.periodStart, end: context.periodEnd }
    : { start: null, end: null };
  if (existing !== null) {
    return describeTransaction(
      await fillKnownPeriod(tx, existing, transaction, contextPeriod),
      transaction,
      false,
    );
  }
  // A transaction that states no period is recorded at the moment it was paid, and its dates
  // are filled in as soon as a snapshot of the owning subscription knows them.
  const statedStart = transaction.periodStart ?? contextPeriod.start;
  const periodStart = statedStart ?? transaction.createdAt ?? context.now;
  const kind =
    context.kindOverride ??
    (context.isAddon
      ? 'addon'
      : await paymentKind(tx, context.subscriptionId, periodStart, statedStart === null));
  const payment = await tx.subscriptionPayment.create({
    data: {
      subscriptionId: context.subscriptionId,
      provider: CREEM_PROVIDER,
      providerTransactionId: transaction.id,
      providerOrderId: transaction.orderId,
      kind,
      amountCents: transaction.amountPaidCents ?? transaction.amountCents,
      currency: transaction.currency,
      periodStart,
      periodEnd: transaction.periodEnd ?? contextPeriod.end ?? periodStart,
      paidAt: transaction.createdAt ?? context.now,
    },
  });
  return describeTransaction(payment, transaction, true);
}

/** A payment recorded without its period (zero length) takes the dates a later snapshot states. */
async function fillKnownPeriod(
  tx: Prisma.TransactionClient,
  payment: SubscriptionPayment,
  transaction: CreemTransactionSnapshot,
  snapshotPeriod: { readonly start: Date | null; readonly end: Date | null },
): Promise<SubscriptionPayment> {
  const start = transaction.periodStart ?? snapshotPeriod.start;
  const end = transaction.periodEnd ?? snapshotPeriod.end;
  const isPlaceholder = payment.periodEnd.getTime() <= payment.periodStart.getTime();
  if (!isPlaceholder || start === null || end === null || end.getTime() <= start.getTime()) {
    return payment;
  }
  return tx.subscriptionPayment.update({
    where: { id: payment.id },
    data: { periodStart: start, periodEnd: end },
  });
}

/**
 * Runs the refund path for a payment that was first seen already refunded. Returns
 * the effects to run after the commit; empty when the payment arrived unrefunded.
 */
export async function applyRecordedRefund(
  tx: Prisma.TransactionClient,
  recorded: RecordedPayment,
  subscription: Subscription,
  now: Date,
  graceDays: number,
): Promise<SubscriptionEffect[]> {
  if (!recorded.isNew || recorded.providerRefundedCents <= 0) return [];
  const applied = await applyPaymentRefund(
    tx,
    { ...recorded.payment, subscription },
    recorded.providerRefundedCents,
    null,
    now,
    graceDays,
  );
  return applied.effects;
}

/**
 * First payment is the initial one; a later period is a renewal; the same period is a
 * proration. A charge that states no period is a renewal only when it was paid at the end
 * of the current period (1 h early at most), otherwise it is a mid-period proration.
 */
async function paymentKind(
  tx: Prisma.TransactionClient,
  subscriptionId: string,
  periodStart: Date,
  isDateless: boolean,
): Promise<SubscriptionPaymentKind> {
  const latest = await tx.subscriptionPayment.findFirst({
    where: { subscriptionId, kind: { not: 'addon' } },
    orderBy: { periodStart: 'desc' },
    select: { periodStart: true },
  });
  if (latest === null) return 'initial';
  if (isDateless) {
    const row = await tx.subscription.findUnique({
      where: { id: subscriptionId },
      select: { currentPeriodEnd: true },
    });
    if (
      row !== null &&
      periodStart.getTime() < row.currentPeriodEnd.getTime() - PERIOD_TOLERANCE_MS
    ) {
      return 'proration';
    }
  }
  return periodStart.getTime() > latest.periodStart.getTime() ? 'renewal' : 'proration';
}
