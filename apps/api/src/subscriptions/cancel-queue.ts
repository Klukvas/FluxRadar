// The durable record of a cancellation at Creem (decision D-C29).
//
// Written on the caller's transaction, in the same commit that ends the customer's
// access locally, so a single failed call to Creem can never leave a subscription
// charging after a refund, a dispute or a duplicate. The record is what the sweep
// retries until Creem confirms (see cancel-requests.ts); the returned effect only
// makes the first attempt happen right after the commit.

import type { Prisma } from '@prisma/client';

import type { SubscriptionEffect } from './effect-types.ts';

export interface QueueCancelParams {
  readonly providerSubscriptionId: string;
  readonly reason: string;
  /** Creem transactions to refund once the cancellation is confirmed (no local payment row exists for them). */
  readonly refundTransactionIds?: readonly string[];
  /** Open the request again even if it was settled: Creem still reports the subscription live. */
  readonly reopen?: boolean;
}

export function parseTransactionIds(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export async function queueImmediateCancel(
  tx: Prisma.TransactionClient,
  params: QueueCancelParams,
): Promise<SubscriptionEffect> {
  const transactionIds = [...(params.refundTransactionIds ?? [])];
  const existing = await tx.subscriptionCancelRequest.findUnique({
    where: { providerSubscriptionId: params.providerSubscriptionId },
  });
  if (existing === null) {
    await tx.subscriptionCancelRequest.create({
      data: {
        providerSubscriptionId: params.providerSubscriptionId,
        reason: params.reason,
        refundTransactionIdsJson: JSON.stringify(transactionIds),
      },
    });
  } else if (existing.status === 'ignored') {
    // Only an alert was recorded for it so far: now there is a reason to act.
    await tx.subscriptionCancelRequest.update({
      where: { id: existing.id },
      data: {
        reason: params.reason,
        refundTransactionIdsJson: JSON.stringify(transactionIds),
        status: 'pending',
        resolvedAt: null,
        alertedAt: null,
      },
    });
  } else {
    const known = parseTransactionIds(existing.refundTransactionIdsJson);
    const added = transactionIds.filter((id) => !known.includes(id));
    // A settled request is opened again only for a reason: a transaction it has not
    // refunded yet, or Creem still reporting the subscription as live.
    const reopen = existing.status === 'done' && (added.length > 0 || params.reopen === true);
    if (added.length > 0 || reopen) {
      await tx.subscriptionCancelRequest.update({
        where: { id: existing.id },
        data: {
          refundTransactionIdsJson: JSON.stringify([...known, ...added]),
          ...(reopen ? { status: 'pending', resolvedAt: null, alertedAt: null } : {}),
        },
      });
    }
  }
  return {
    kind: 'cancel-immediately',
    providerSubscriptionId: params.providerSubscriptionId,
    reason: params.reason,
  };
}
