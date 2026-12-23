// The daily check of our subscription state against Creem.
//
// Webhooks can be lost, delayed or reordered, so once a day every live subscription
// is re-read and applied, the payments Creem lists for those customers are compared
// with ours (a payment we never heard of is recorded; a refund we never heard of is
// acted on), checkouts whose events never arrived are claimed from Creem's own list,
// and refund requests that could not be sent are sent again.

import type { Prisma } from '@prisma/client';

import { CREEM_PROVIDER } from '../billing/creem/config.ts';
import { describeError } from '../http/logger.ts';
import { refreshSubscriptionNow } from './access-refresh.ts';
import { applySnapshot } from './apply-snapshot.ts';
import type { CreemTransactionSnapshot } from './creem-subscription-client.ts';
import { applyPaymentRefund, runRefundRequests } from './refunds.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import { isPaidLike, recordSubscriptionPayment } from './subscription-payments.ts';
import { DAY_MS } from './subscription-state.ts';
import type { SubscriptionEffect } from './effect-types.ts';

const MAX_PAGES = 5;
const LIVE_STATUSES = ['incomplete', 'active', 'past_due', 'scheduled_cancel', 'paused'];
const CLAIMABLE_PROVIDER_STATUSES = [
  'active',
  'trialing',
  'past_due',
  'paused',
  'scheduled_cancel',
];
const LOST_CHECKOUT_LOOKBACK_DAYS = 3;

export interface ReconciliationResult {
  readonly subscriptionsRefreshed: number;
  readonly paymentsRecorded: number;
  readonly refundsApplied: number;
  readonly checkoutsClaimed: number;
  readonly refundRequestsSent: number;
}

export async function runReconciliation(
  runtime: SubscriptionRuntime,
): Promise<ReconciliationResult> {
  const live = await runtime.prisma.subscription.findMany({
    where: { status: { in: LIVE_STATUSES } },
    select: {
      providerSubscriptionId: true,
      addonProviderSubscriptionId: true,
      providerCustomerId: true,
    },
    take: 1000,
  });
  let subscriptionsRefreshed = 0;
  for (const row of live) {
    for (const id of [row.providerSubscriptionId, row.addonProviderSubscriptionId]) {
      if (id === null) continue;
      if (await guarded(runtime, () => refreshSubscriptionNow(runtime, id, 'reconciliation'))) {
        subscriptionsRefreshed += 1;
      }
    }
  }
  let paymentsRecorded = 0;
  let refundsApplied = 0;
  for (const customerId of new Set(live.map((row) => row.providerCustomerId))) {
    const counts = await guarded(runtime, () => reconcileTransactions(runtime, customerId));
    paymentsRecorded += counts?.recorded ?? 0;
    refundsApplied += counts?.refunds ?? 0;
  }
  const checkoutsClaimed = await claimLostCheckouts(runtime);
  const refundRequestsSent = await runRefundRequests(runtime);
  return {
    subscriptionsRefreshed,
    paymentsRecorded,
    refundsApplied,
    checkoutsClaimed,
    refundRequestsSent,
  };
}

async function guarded<T>(runtime: SubscriptionRuntime, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    runtime.logger.warn('reconciliation step failed', { error: describeError(error) });
    return null;
  }
}

async function reconcileTransactions(
  runtime: SubscriptionRuntime,
  customerId: string,
): Promise<{ recorded: number; refunds: number }> {
  const transactions: CreemTransactionSnapshot[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await runtime.client.searchTransactions({ customerId, page });
    transactions.push(...result.items);
    if (result.nextPage === null) break;
  }
  let recorded = 0;
  let refunds = 0;
  for (const transaction of transactions) {
    if (transaction.subscriptionId === null || !isPaidLike(transaction)) continue;
    const effects: SubscriptionEffect[] = [];
    const outcome = await runtime.prisma.$transaction((tx) =>
      reconcileOne(tx, runtime, transaction, effects),
    );
    recorded += outcome.recorded ? 1 : 0;
    refunds += outcome.refunded ? 1 : 0;
    await runSubscriptionEffects(runtime, effects);
  }
  return { recorded, refunds };
}

async function reconcileOne(
  tx: Prisma.TransactionClient,
  runtime: SubscriptionRuntime,
  transaction: CreemTransactionSnapshot,
  effects: SubscriptionEffect[],
): Promise<{ recorded: boolean; refunded: boolean }> {
  const subscriptionId = transaction.subscriptionId;
  if (subscriptionId === null) return { recorded: false, refunded: false };
  const owner = await tx.subscription.findFirst({
    where: {
      OR: [
        { providerSubscriptionId: subscriptionId },
        { addonProviderSubscriptionId: subscriptionId },
      ],
    },
  });
  if (owner === null) return { recorded: false, refunded: false };
  const isAddon = owner.addonProviderSubscriptionId === subscriptionId;
  const recorded = await recordSubscriptionPayment(tx, transaction, {
    subscriptionId: owner.id,
    now: runtime.now(),
    periodStart: transaction.periodStart,
    periodEnd: transaction.periodEnd,
    isAddon,
  });
  const payment = await tx.subscriptionPayment.findUnique({
    where: {
      provider_providerTransactionId: {
        provider: CREEM_PROVIDER,
        providerTransactionId: transaction.id,
      },
    },
    include: { subscription: true },
  });
  if (payment === null) return { recorded: false, refunded: false };
  if (transaction.refundedCents <= payment.refundedCents) {
    return { recorded: recorded?.isNew ?? false, refunded: false };
  }
  const applied = await applyPaymentRefund(
    tx,
    payment,
    Math.min(payment.amountCents, transaction.refundedCents),
    null,
    runtime.now(),
  );
  effects.push(...applied.effects);
  return { recorded: recorded?.isNew ?? false, refunded: true };
}

/**
 * A checkout the customer finished but whose events we never received: Creem still lists
 * the subscription with our reference in its metadata, so it is applied from there.
 */
async function claimLostCheckouts(runtime: SubscriptionRuntime): Promise<number> {
  const since = new Date(runtime.now().getTime() - LOST_CHECKOUT_LOOKBACK_DAYS * DAY_MS);
  const open = await runtime.prisma.subscriptionCheckout.findMany({
    where: { status: { in: ['created', 'expired'] }, createdAt: { gte: since } },
    select: { productId: true },
    distinct: ['productId'],
  });
  let claimed = 0;
  for (const { productId } of open) {
    const count = await guarded(runtime, () => claimProduct(runtime, productId));
    claimed += count ?? 0;
  }
  return claimed;
}

async function claimProduct(runtime: SubscriptionRuntime, productId: string): Promise<number> {
  let claimed = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await runtime.client.searchSubscriptions({
      productId,
      page,
      statuses: CLAIMABLE_PROVIDER_STATUSES,
    });
    for (const snapshot of result.items) {
      const known = await runtime.prisma.subscription.count({
        where: {
          OR: [
            { providerSubscriptionId: snapshot.id },
            { addonProviderSubscriptionId: snapshot.id },
          ],
        },
      });
      if (known > 0) continue;
      const outcome = await applySnapshot(runtime, snapshot, 'reconciliation');
      await runSubscriptionEffects(runtime, outcome.effects);
      if (outcome.resolution === 'applied') claimed += 1;
    }
    if (result.nextPage === null) break;
  }
  return claimed;
}
