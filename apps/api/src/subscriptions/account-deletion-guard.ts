// Deleting an account must never leave Creem charging a card.
//
// Before the deletion transaction opens, every live subscription of the account
// (the base plan and the extra-site add-on) is cancelled IMMEDIATELY at Creem. If
// Creem cannot do it the deletion is aborted and nothing is erased, so the account
// is still there for the customer to retry. The customer is told, before they
// confirm, that the rest of the paid period is forfeited (web account screen).

import type { PrismaClient } from '@prisma/client';
import { TERMINAL_SUBSCRIPTION_STATUSES } from '@fluxradar/contracts';

import { conflict } from '../http/errors.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import type { SubscriptionRuntime } from './runtime.ts';

export async function hasLiveSubscription(
  prisma: PrismaClient,
  accountId: string,
): Promise<boolean> {
  const count = await prisma.subscription.count({
    where: { accountId, status: { notIn: [...TERMINAL_SUBSCRIPTION_STATUSES] } },
  });
  return count > 0;
}

export async function cancelSubscriptionsBeforeDeletion(
  runtime: SubscriptionRuntime | null,
  prisma: PrismaClient,
  accountId: string,
): Promise<void> {
  const live = await prisma.subscription.findMany({
    where: { accountId, status: { notIn: [...TERMINAL_SUBSCRIPTION_STATUSES] } },
  });
  if (live.length === 0) return;
  if (runtime === null) {
    throw conflict(
      'ACCOUNT_HAS_ACTIVE_SUBSCRIPTION',
      'this account has a subscription that cannot be cancelled right now; try again later',
    );
  }
  for (const row of live) {
    if (row.addonProviderSubscriptionId !== null && row.addonStatus !== 'canceled') {
      await cancelOne(runtime, row.addonProviderSubscriptionId);
    }
    await cancelOne(runtime, row.providerSubscriptionId);
  }
}

/** A subscription Creem already ended counts as cancelled; anything else must succeed. */
async function cancelOne(
  runtime: SubscriptionRuntime,
  providerSubscriptionId: string,
): Promise<void> {
  const snapshot = await runtime.client.getSubscription(providerSubscriptionId);
  if (snapshot !== null && snapshot.status !== 'canceled' && snapshot.status !== 'expired') {
    await runtime.client.cancel(providerSubscriptionId, 'immediate');
  }
  await fetchAndApply(runtime, providerSubscriptionId, 'account-deletion');
}
