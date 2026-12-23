// A paid subscription whose checkout we cannot find (D-C30).
//
// The checkout row is gone for one of three reasons, and only the first may ever cost a
// refund:
//  1. the account was deleted: a subscription that carries one of its checkout references
//     (still remembered) and was never cancelled by us at deletion was never linked to us,
//     whenever it was paid (the event can be delayed past the checkout's expiry and the
//     deletion), so it is cancelled, refunded in full and reported to the owner, durably
//     (the request outlives the account);
//  2. the subscription is the cancellation WE asked for at deletion, or an old one of the
//     account (its id was left as a cancel request): nothing is done, it is not a payment;
//  3. anything else (another deployment sharing the store, a restored backup, a reference
//     this deployment never issued): the owner is told and nothing is cancelled or
//     refunded, because our own records being incomplete must never cost a customer money.
//     The owner is told once per subscription: an `ignored` cancel request remembers it
//     (it does no money action and is purged with the reference tombstones).

import type { Prisma } from '@prisma/client';

import { queueImmediateCancel } from './cancel-queue.ts';
import type { CreemSubscriptionSnapshot } from './creem-subscription-client.ts';
import {
  ACCOUNT_DELETED_REASON,
  hashCheckoutReference,
  referenceTombstoneExpiry,
} from './deletion-tombstones.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import { isPaidLike } from './subscription-payments.ts';
import type { SyncOutcome } from './sync-types.ts';

export const ORPHAN_CHECKOUT_REASON = 'orphan-checkout';
export const UNKNOWN_REFERENCE_REASON = 'unknown-reference';
export const IGNORED_STATUS = 'ignored';

function outcome(
  resolution: SyncOutcome['resolution'],
  reason: string,
  effects: readonly SubscriptionEffect[] = [],
): SyncOutcome {
  return { resolution, reason, accountId: null, subscriptionId: null, effects };
}

export async function resolveUnknownCheckout(
  tx: Prisma.TransactionClient,
  snapshot: CreemSubscriptionSnapshot,
  reference: string | null,
  now: Date,
): Promise<SyncOutcome> {
  const known = await tx.subscriptionCancelRequest.findUnique({
    where: { providerSubscriptionId: snapshot.id },
  });
  if (known?.reason === ACCOUNT_DELETED_REASON) {
    return outcome('rejected', 'subscription of a deleted account; its cancellation was requested');
  }
  const deletedAt = await deletionTimeOfReference(tx, reference, now);
  if (deletedAt === null) return alertOnce(tx, snapshot, known !== null, now);
  return cancelAndRefund(tx, snapshot, deletedAt, known?.reason === ORPHAN_CHECKOUT_REASON);
}

async function deletionTimeOfReference(
  tx: Prisma.TransactionClient,
  reference: string | null,
  now: Date,
): Promise<Date | null> {
  if (reference === null) return null;
  const tombstone = await tx.deletedCheckoutReference.findUnique({
    where: { referenceHash: hashCheckoutReference(reference) },
  });
  if (tombstone === null || tombstone.createdAt < referenceTombstoneExpiry(now)) return null;
  return tombstone.createdAt;
}

/** Unknown to us: the owner decides; one already told about it (or a cancel queued for it) is not told again. */
async function alertOnce(
  tx: Prisma.TransactionClient,
  snapshot: CreemSubscriptionSnapshot,
  alreadyHandled: boolean,
  now: Date,
): Promise<SyncOutcome> {
  const reason = 'checkout reference is unknown here; nothing was cancelled or refunded';
  if (alreadyHandled) return outcome('unlinked', reason);
  await tx.subscriptionCancelRequest.create({
    data: {
      providerSubscriptionId: snapshot.id,
      reason: UNKNOWN_REFERENCE_REASON,
      status: IGNORED_STATUS,
      createdAt: now,
    },
  });
  return outcome('unlinked', reason, [
    {
      kind: 'owner-alert',
      subject: 'Subscription with an unknown checkout reference',
      detail: `Creem subscription ${snapshot.id} carries a FluxRadar checkout reference and one of our products, but this deployment has no such checkout and never erased one (another deployment sharing the Creem store, or a restored backup). Nothing was cancelled or refunded; check it in the Creem dashboard.`,
    },
  ]);
}

async function cancelAndRefund(
  tx: Prisma.TransactionClient,
  snapshot: CreemSubscriptionSnapshot,
  deletedAt: Date,
  alreadyAlerted: boolean,
): Promise<SyncOutcome> {
  const paid = snapshot.lastTransaction;
  const refundTransactionIds =
    paid !== null && isPaidLike(paid) && paid.refundedCents < paid.amountCents ? [paid.id] : [];
  const cancel = await queueImmediateCancel(tx, {
    providerSubscriptionId: snapshot.id,
    reason: ORPHAN_CHECKOUT_REASON,
    refundTransactionIds,
  });
  const effects: SubscriptionEffect[] = [cancel];
  if (!alreadyAlerted) {
    effects.push({
      kind: 'owner-alert',
      subject: 'Payment for a deleted account',
      detail: `Creem subscription ${snapshot.id} carries a checkout reference of an account that was deleted at ${deletedAt.toISOString()}, and it was never linked to us. Cancellation and a full refund of its payment have been requested.`,
    });
  }
  return outcome(
    'rejected',
    'subscription paid for a checkout whose account no longer exists',
    effects,
  );
}
