// What an erased account leaves behind so that late Creem events are recognised (D-C30).
//
// Deleting an account removes its checkouts and subscriptions, but Creem keeps sending
// events about them (the cancellation we just asked for, a resend, a renewal that was
// already in flight) and an unfinished checkout may still be paid. Two things survive
// the account, neither holding anything personal:
//  * one cancel request per subscription and add-on id, reason `account-deleted`: it is
//    the cancellation WE asked for, so an event about that subscription is never
//    mistaken for a stranger's payment and never refunded;
//  * the SHA-256 of each checkout reference that never finished, kept 30 days: a payment
//    that arrives with one of them after the deletion was made for the deleted account.
//    A finished checkout is not one of them. It was linked to a subscription, and the
//    subscriptions the account still holds got their own cancel request above; a late
//    event about an earlier, already used add-on (its id since overwritten by a later
//    one) must reach the owner as an alert, never be refunded as if it were unpaid.
// Refunds the account still had queued travel with the cancel request, because the
// refund request itself is removed with the subscription.

import { createHash } from 'node:crypto';

import type { Prisma } from '@prisma/client';

import { parseTransactionIds } from './cancel-queue.ts';
import { DAY_MS } from './subscription-state.ts';

export const ACCOUNT_DELETED_REASON = 'account-deleted';
/** How long a checkout reference is remembered after its account was erased. */
export const REFERENCE_TOMBSTONE_DAYS = 30;

export function hashCheckoutReference(reference: string): string {
  return createHash('sha256').update(reference).digest('hex');
}

export function referenceTombstoneExpiry(now: Date): Date {
  return new Date(now.getTime() - REFERENCE_TOMBSTONE_DAYS * DAY_MS);
}

/** Runs inside the account-deletion transaction, before the account's rows are removed. */
export async function writeDeletionTombstones(
  tx: Prisma.TransactionClient,
  accountId: string,
  now: Date = new Date(),
): Promise<void> {
  const checkouts = await tx.subscriptionCheckout.findMany({
    where: { accountId, status: { not: 'completed' } },
    select: { reference: true },
  });
  if (checkouts.length > 0) {
    await tx.deletedCheckoutReference.createMany({
      data: checkouts.map(({ reference }) => ({
        referenceHash: hashCheckoutReference(reference),
        createdAt: now,
      })),
      skipDuplicates: true,
    });
  }
  const subscriptions = await tx.subscription.findMany({
    where: { accountId },
    select: { id: true, providerSubscriptionId: true, addonProviderSubscriptionId: true },
  });
  for (const row of subscriptions) {
    const pendingRefunds = await pendingRefundTransactionIds(tx, row.id);
    await recordCancelTombstone(tx, row.providerSubscriptionId, pendingRefunds, now);
    if (row.addonProviderSubscriptionId !== null) {
      await recordCancelTombstone(tx, row.addonProviderSubscriptionId, [], now);
    }
  }
}

/** The Creem transactions of refund requests that were asked for and not yet sent. */
async function pendingRefundTransactionIds(
  tx: Prisma.TransactionClient,
  subscriptionId: string,
): Promise<string[]> {
  const requests = await tx.subscriptionRefundRequest.findMany({
    where: { subscriptionId, status: 'requested' },
    select: { paymentIdsJson: true },
  });
  const paymentIds = requests.flatMap((request) => parseTransactionIds(request.paymentIdsJson));
  if (paymentIds.length === 0) return [];
  const payments = await tx.subscriptionPayment.findMany({ where: { id: { in: paymentIds } } });
  return payments
    .filter((payment) => payment.refundedCents < payment.amountCents)
    .map((payment) => payment.providerTransactionId);
}

async function recordCancelTombstone(
  tx: Prisma.TransactionClient,
  providerSubscriptionId: string,
  refundTransactionIds: readonly string[],
  now: Date,
): Promise<void> {
  const existing = await tx.subscriptionCancelRequest.findUnique({
    where: { providerSubscriptionId },
  });
  if (existing === null) {
    const hasRefunds = refundTransactionIds.length > 0;
    await tx.subscriptionCancelRequest.create({
      data: {
        providerSubscriptionId,
        reason: ACCOUNT_DELETED_REASON,
        refundTransactionIdsJson: JSON.stringify(refundTransactionIds),
        status: hasRefunds ? 'pending' : 'done',
        resolvedAt: hasRefunds ? null : now,
      },
    });
    return;
  }
  const known = parseTransactionIds(existing.refundTransactionIdsJson);
  const added = refundTransactionIds.filter((id) => !known.includes(id));
  const reopen = existing.status === 'done' && added.length > 0;
  await tx.subscriptionCancelRequest.update({
    where: { id: existing.id },
    data: {
      reason: ACCOUNT_DELETED_REASON,
      refundTransactionIdsJson: JSON.stringify([...known, ...added]),
      ...(reopen ? { status: 'pending', resolvedAt: null, alertedAt: null } : {}),
    },
  });
}
