// Subscription payments, keyed on the provider's transaction id.
//
// A payment is recorded once however many events, resends or reconciliation
// passes mention it, so a manual resend under a new event id can never count
// money twice. Only transactions that actually took money are recorded.

import type { Prisma, SubscriptionPayment } from '@prisma/client';
import type { SubscriptionPaymentKind } from '@fluxradar/contracts';

import { CREEM_PROVIDER } from '../billing/creem/config.ts';
import type { CreemTransactionSnapshot } from './creem-subscription-client.ts';

const PAID_LIKE_STATUSES = ['paid', 'partialRefund', 'refunded', 'chargedBack', 'chargeback'];

export interface PaymentContext {
  readonly subscriptionId: string;
  readonly now: Date;
  /** The snapshot's period, used when the transaction states none. */
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
  readonly isAddon: boolean;
}

export interface RecordedPayment {
  readonly payment: SubscriptionPayment;
  readonly isNew: boolean;
}

export function isPaidLike(transaction: CreemTransactionSnapshot): boolean {
  return PAID_LIKE_STATUSES.includes(transaction.status);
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
  if (existing !== null) return { payment: existing, isNew: false };
  const periodStart = transaction.periodStart ?? context.periodStart ?? context.now;
  const kind = context.isAddon
    ? 'addon'
    : await paymentKind(tx, context.subscriptionId, periodStart);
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
      periodEnd: transaction.periodEnd ?? context.periodEnd ?? periodStart,
      paidAt: transaction.createdAt ?? context.now,
      refundedCents: transaction.refundedCents,
    },
  });
  return { payment, isNew: true };
}

/** First payment is the initial one; a later period is a renewal; the same period is a proration. */
async function paymentKind(
  tx: Prisma.TransactionClient,
  subscriptionId: string,
  periodStart: Date,
): Promise<SubscriptionPaymentKind> {
  const latest = await tx.subscriptionPayment.findFirst({
    where: { subscriptionId, kind: { not: 'addon' } },
    orderBy: { periodStart: 'desc' },
    select: { periodStart: true },
  });
  if (latest === null) return 'initial';
  return periodStart.getTime() > latest.periodStart.getTime() ? 'renewal' : 'proration';
}
