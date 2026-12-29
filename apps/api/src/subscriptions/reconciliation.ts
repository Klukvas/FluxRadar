// The daily check of our subscription state against Creem.
//
// Webhooks can be lost, delayed or reordered, so once a day every live subscription
// is re-read and applied, the payments Creem lists for those customers are compared
// with ours (a payment we never heard of is recorded; a refund we never heard of is
// acted on), checkouts whose events never arrived are claimed from Creem's own list,
// and cancellations and refunds that could not be sent are sent again. Subscriptions
// that ended locally in the last 30 days are re-read too: if Creem still reports one
// live (a cancel that failed once), its cancellation is queued again.

import type { Prisma } from '@prisma/client';

import { CREEM_PROVIDER } from '../billing/creem/config.ts';
import { describeError } from '../http/logger.ts';
import { refreshSubscriptionNow } from './access-refresh.ts';
import { applySnapshot } from './apply-snapshot.ts';
import type {
  CreemSubscriptionSnapshot,
  CreemTransactionSnapshot,
} from './creem-subscription-client.ts';
import { applyPaymentRefund } from './payment-refund.ts';
import { runCancelRequests } from './cancel-requests.ts';
import { runRefundRequests } from './refunds.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { lockAccountRow } from './sync-types.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import {
  isPaidLike,
  recordSubscriptionPayment,
  snapshotPeriodAppliesTo,
} from './subscription-payments.ts';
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
/** How long after ending locally a subscription is still checked against Creem. */
const ENDED_RECHECK_DAYS = 30;

export interface ReconciliationResult {
  readonly subscriptionsRefreshed: number;
  readonly paymentsRecorded: number;
  readonly refundsApplied: number;
  readonly checkoutsClaimed: number;
  readonly refundRequestsSent: number;
  readonly cancelRequestsSettled: number;
}

export async function runReconciliation(
  runtime: SubscriptionRuntime,
): Promise<ReconciliationResult> {
  const since = new Date(runtime.now().getTime() - ENDED_RECHECK_DAYS * DAY_MS);
  const tracked = await runtime.prisma.subscription.findMany({
    where: {
      OR: [{ status: { in: LIVE_STATUSES } }, { status: 'canceled', updatedAt: { gte: since } }],
    },
    select: {
      providerSubscriptionId: true,
      addonProviderSubscriptionId: true,
      providerCustomerId: true,
    },
    take: 1000,
  });
  // Payments first: a renewal recorded here is what lets the refresh below move the period.
  let paymentsRecorded = 0;
  let refundsApplied = 0;
  for (const customerId of new Set(tracked.map((row) => row.providerCustomerId))) {
    const counts = await guarded(runtime, () => reconcileTransactions(runtime, customerId));
    paymentsRecorded += counts?.recorded ?? 0;
    refundsApplied += counts?.refunds ?? 0;
  }
  let subscriptionsRefreshed = 0;
  for (const row of tracked) {
    for (const id of [row.providerSubscriptionId, row.addonProviderSubscriptionId]) {
      if (id === null) continue;
      if (await guarded(runtime, () => refreshSubscriptionNow(runtime, id, 'reconciliation'))) {
        subscriptionsRefreshed += 1;
      }
    }
  }
  const checkoutsClaimed = await claimLostCheckouts(runtime);
  const cancelRequestsSettled = await runCancelRequests(runtime, runSubscriptionEffects);
  const refundRequestsSent = await runRefundRequests(runtime);
  return {
    subscriptionsRefreshed,
    paymentsRecorded,
    refundsApplied,
    checkoutsClaimed,
    refundRequestsSent,
    cancelRequestsSettled,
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
  const snapshots = new Map<string, CreemSubscriptionSnapshot | null>();
  for (const transaction of transactions) {
    if (transaction.subscriptionId === null || !isPaidLike(transaction)) continue;
    const period = await owningPeriod(runtime, transaction, snapshots);
    const effects: SubscriptionEffect[] = [];
    const outcome = await runtime.prisma.$transaction((tx) =>
      reconcileOne(tx, runtime, transaction, period, effects),
    );
    recorded += outcome.recorded ? 1 : 0;
    refunds += outcome.refunded ? 1 : 0;
    await runSubscriptionEffects(runtime, effects);
  }
  return { recorded, refunds };
}

interface PaymentPeriod {
  readonly start: Date | null;
  readonly end: Date | null;
}

/**
 * The period of a transaction that states none: the owning subscription's, but only when
 * that subscription's latest transaction is this very one (an older transaction's period
 * is not the current one). Read before the database transaction opens.
 */
async function owningPeriod(
  runtime: SubscriptionRuntime,
  transaction: CreemTransactionSnapshot,
  snapshots: Map<string, CreemSubscriptionSnapshot | null>,
): Promise<PaymentPeriod> {
  const own = { start: transaction.periodStart, end: transaction.periodEnd };
  const subscriptionId = transaction.subscriptionId;
  if (subscriptionId === null || (own.start !== null && own.end !== null)) return own;
  if (!snapshots.has(subscriptionId)) {
    snapshots.set(
      subscriptionId,
      await guarded(runtime, () => runtime.client.getSubscription(subscriptionId)),
    );
  }
  const snapshot = snapshots.get(subscriptionId) ?? null;
  if (
    snapshot === null ||
    snapshot.lastTransaction?.id !== transaction.id ||
    !snapshotPeriodAppliesTo(transaction, snapshot.periodStart)
  ) {
    return own;
  }
  return { start: own.start ?? snapshot.periodStart, end: own.end ?? snapshot.periodEnd };
}

async function reconcileOne(
  tx: Prisma.TransactionClient,
  runtime: SubscriptionRuntime,
  transaction: CreemTransactionSnapshot,
  period: PaymentPeriod,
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
  // The account lock first, before the payment row's foreign key takes a share lock on the
  // subscription: snapshots lock the account and then the subscription row, and a refund
  // here locks the account too, so a different order would deadlock against them.
  await lockAccountRow(tx, owner.accountId);
  const isAddon = owner.addonProviderSubscriptionId === subscriptionId;
  const recorded = await recordSubscriptionPayment(tx, transaction, {
    subscriptionId: owner.id,
    now: runtime.now(),
    periodStart: period.start,
    periodEnd: period.end,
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
    runtime.config.graceDays,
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
