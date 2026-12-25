// Deleting an account must never leave Creem charging a card, nor let a payment land
// on an account that no longer exists.
//
// Before the deletion transaction opens:
//  * the deletion is REFUSED while the account has an unexpired open checkout (D-C30):
//    the customer finishes it or waits for it to expire. (A checkout that is paid later
//    anyway finds no account and is cancelled and refunded, see orphan-subscription.ts.)
//  * every live subscription of the account (the base plan and the extra-site add-on)
//    is cancelled IMMEDIATELY at Creem. If Creem cannot do it the deletion is aborted
//    and nothing is erased, so the account is still there for the customer to retry.
//    A subscription Creem will not return (unknown, or from the other mode) is still sent
//    the cancel first: only when that cancel is refused for good too is it marked
//    cancelled here, the owner told, and the deletion let go on. A read that merely failed
//    to find it must never be taken for "it is gone" while Creem keeps charging the card.
// The customer is told, before they confirm, that the rest of the paid period is
// forfeited (web account screen).

import type { PrismaClient, Subscription } from '@prisma/client';
import { TERMINAL_SUBSCRIPTION_STATUSES } from '@fluxradar/contracts';

import { conflict } from '../http/errors.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import { queueImmediateCancel } from './cancel-queue.ts';
import { isFinalRefusal } from './cancel-requests.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { isEndedAtCreem } from './subscription-state.ts';

export async function hasLiveSubscription(
  prisma: PrismaClient,
  accountId: string,
): Promise<boolean> {
  const count = await prisma.subscription.count({
    where: { accountId, status: { notIn: [...TERMINAL_SUBSCRIPTION_STATUSES] } },
  });
  return count > 0;
}

export async function hasOpenCheckout(
  prisma: PrismaClient,
  accountId: string,
  now: Date,
): Promise<boolean> {
  const count = await prisma.subscriptionCheckout.count({
    where: { accountId, status: 'created', expiresAt: { gt: now } },
  });
  return count > 0;
}

export async function cancelSubscriptionsBeforeDeletion(
  runtime: SubscriptionRuntime | null,
  prisma: PrismaClient,
  accountId: string,
  now: Date = runtime?.now() ?? new Date(),
): Promise<void> {
  if (await hasOpenCheckout(prisma, accountId, now)) {
    throw conflict(
      'ACCOUNT_HAS_OPEN_CHECKOUT',
      'this account has an unfinished checkout; finish it, or wait until it expires, before deleting the account',
    );
  }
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
      await cancelOne(runtime, row, row.addonProviderSubscriptionId);
    }
    await cancelOne(runtime, row, row.providerSubscriptionId);
  }
}

/** A subscription Creem already ended counts as cancelled; anything else must succeed. */
async function cancelOne(
  runtime: SubscriptionRuntime,
  row: Subscription,
  providerSubscriptionId: string,
): Promise<void> {
  const snapshot = await runtime.client.getSubscription(providerSubscriptionId);
  if (snapshot === null) {
    await cancelUnreadable(runtime, row, providerSubscriptionId, 'creem-unknown');
    return;
  }
  if (snapshot.isLive !== null && snapshot.isLive !== runtime.config.creem.liveMode) {
    await cancelUnreadable(runtime, row, providerSubscriptionId, 'creem-other-mode');
    return;
  }
  if (!isEndedAtCreem(snapshot.status)) {
    await runtime.client.cancel(providerSubscriptionId, 'immediate');
  }
  await fetchAndApply(runtime, providerSubscriptionId, 'account-deletion');
}

/**
 * Creem would not return this subscription. The cancel is sent anyway: if Creem accepts it
 * the subscription is ended, and if Creem refuses it for good there is nothing to cancel
 * and the deletion goes on. Any other outcome (an outage, a rate limit) aborts the deletion
 * like a failed cancel of a readable subscription, and leaves a durable cancel request so
 * the hourly pass keeps trying.
 */
async function cancelUnreadable(
  runtime: SubscriptionRuntime,
  row: Subscription,
  providerSubscriptionId: string,
  reason: 'creem-unknown' | 'creem-other-mode',
): Promise<void> {
  try {
    await runtime.client.cancel(providerSubscriptionId, 'immediate');
  } catch (error) {
    if (!isFinalRefusal(error)) {
      await runtime.prisma.$transaction((tx) =>
        queueImmediateCancel(tx, { providerSubscriptionId, reason: `account-deletion-${reason}` }),
      );
      throw error;
    }
  }
  await abandonUnreadable(runtime, row, providerSubscriptionId, reason);
}

/**
 * Creem will not return this subscription (HTTP 404, or it belongs to the other mode) and
 * the cancel that followed ended too: record that, tell the owner, and let the deletion go on.
 */
async function abandonUnreadable(
  runtime: SubscriptionRuntime,
  row: Subscription,
  providerSubscriptionId: string,
  reason: 'creem-unknown' | 'creem-other-mode',
): Promise<void> {
  const isAddon = providerSubscriptionId !== row.providerSubscriptionId;
  await runtime.prisma.subscription.update({
    where: { id: row.id },
    data: isAddon
      ? { addonStatus: 'canceled', extraSiteUnits: 0, pendingExtraSiteUnits: null }
      : {
          status: 'canceled',
          canceledAt: runtime.now(),
          accountActiveKey: null,
          endReason: reason,
        },
  });
  await runtime.ownerAlert.notify({
    subject: 'Subscription Creem could not return, account deleted anyway',
    detail: `Creem subscription ${providerSubscriptionId} could not be read (${reason === 'creem-unknown' ? 'Creem does not know it' : 'it belongs to the other Creem mode'}); it was marked cancelled locally so the customer's account deletion could proceed. Check it in the Creem dashboard.`,
  });
}
