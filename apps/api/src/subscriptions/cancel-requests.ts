// Carries out the cancellations recorded in cancel-queue.ts, and keeps trying.
//
// One request is settled in this order: make sure Creem has the subscription
// cancelled (immediately, never "at period end"), record what Creem then reports,
// refund the transactions the request names, mark it done. A failure at any step
// leaves the request pending for the next hourly pass; after three failed passes the
// owner is told once. Nothing here throws: a sweep must go on to the next request.

import { CreemApiError } from '../billing/creem/client.ts';
import { describeError } from '../http/logger.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import { parseTransactionIds } from './cancel-queue.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { DAY_MS, isEndedAtCreem } from './subscription-state.ts';

const MAX_REQUESTS_PER_PASS = 50;
const ALERT_AFTER_ATTEMPTS = 3;
const KEEP_SETTLED_DAYS = 90;
const MAX_ERROR_LENGTH = 300;

export type EffectRunner = (
  runtime: SubscriptionRuntime,
  effects: readonly SubscriptionEffect[],
) => Promise<void>;

/** Requests being settled in this process, so a snapshot that shows the subscription live cannot recurse. */
const settling = new Set<string>();

export function isFinalRefusal(error: unknown): error is CreemApiError {
  return (
    error instanceof CreemApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 401 &&
    error.status !== 403 &&
    error.status !== 429
  );
}

/** Settles one request; true once Creem has confirmed the cancellation and the refunds are sent. */
export async function settleCancelRequest(
  runtime: SubscriptionRuntime,
  providerSubscriptionId: string,
  runEffects: EffectRunner,
): Promise<boolean> {
  if (settling.has(providerSubscriptionId)) return false;
  const request = await runtime.prisma.subscriptionCancelRequest.findUnique({
    where: { providerSubscriptionId },
  });
  if (request === null || request.status === 'done') return true;
  if (request.status !== 'pending') return false;
  settling.add(providerSubscriptionId);
  try {
    await confirmCancelled(runtime, providerSubscriptionId, runEffects);
    await refundListed(runtime, request.id, providerSubscriptionId);
    await runtime.prisma.subscriptionCancelRequest.update({
      where: { id: request.id },
      data: { status: 'done', resolvedAt: runtime.now(), lastError: null },
    });
    return true;
  } catch (error) {
    await recordFailure(runtime, request.id, request.attemptCount, error);
    return false;
  } finally {
    settling.delete(providerSubscriptionId);
  }
}

async function confirmCancelled(
  runtime: SubscriptionRuntime,
  providerSubscriptionId: string,
  runEffects: EffectRunner,
): Promise<void> {
  const snapshot = await runtime.client.getSubscription(providerSubscriptionId);
  if (snapshot === null || !isEndedAtCreem(snapshot.status)) {
    try {
      await runtime.client.cancel(providerSubscriptionId, 'immediate');
    } catch (error) {
      // A subscription Creem does not know (the read said 404 and the cancel is refused
      // for good too) has nothing left to cancel; anything else is tried again.
      if (snapshot !== null || !isFinalRefusal(error)) throw error;
    }
  }
  const outcome = await fetchAndApply(runtime, providerSubscriptionId, 'cancel-request');
  if (outcome !== null) await runEffects(runtime, outcome.effects);
}

async function refundListed(
  runtime: SubscriptionRuntime,
  requestId: string,
  providerSubscriptionId: string,
): Promise<void> {
  const fresh = await runtime.prisma.subscriptionCancelRequest.findUniqueOrThrow({
    where: { id: requestId },
  });
  const remaining = parseTransactionIds(fresh.refundTransactionIdsJson);
  while (remaining.length > 0) {
    const transactionId = remaining[0] as string;
    try {
      await runtime.client.refundTransaction(transactionId);
    } catch (error) {
      if (!isFinalRefusal(error)) throw error;
      await runtime.ownerAlert.notify({
        subject: 'Refund refused by Creem',
        detail: `Subscription ${providerSubscriptionId}, transaction ${transactionId}: ${error.detail ?? error.message}. It is cancelled; refund the payment by hand if it is still owed.`,
      });
    }
    remaining.shift();
    await runtime.prisma.subscriptionCancelRequest.update({
      where: { id: requestId },
      data: { refundTransactionIdsJson: JSON.stringify(remaining) },
    });
  }
}

async function recordFailure(
  runtime: SubscriptionRuntime,
  requestId: string,
  previousAttempts: number,
  error: unknown,
): Promise<void> {
  const attempts = previousAttempts + 1;
  const described = describeError(error).slice(0, MAX_ERROR_LENGTH);
  runtime.logger.warn('subscription cancellation could not be completed; it will be retried', {
    attempts,
    error: described,
  });
  const request = await runtime.prisma.subscriptionCancelRequest.update({
    where: { id: requestId },
    data: { attemptCount: attempts, lastError: described },
  });
  if (attempts < ALERT_AFTER_ATTEMPTS || request.alertedAt !== null) return;
  await runtime.prisma.subscriptionCancelRequest.update({
    where: { id: requestId },
    data: { alertedAt: runtime.now() },
  });
  await runtime.ownerAlert.notify({
    subject: 'A subscription cancellation keeps failing',
    detail: `Creem subscription ${request.providerSubscriptionId} (${request.reason}) is still not confirmed cancelled after ${attempts} tries: ${described}. Cancel it in the Creem dashboard if it keeps failing.`,
  });
}

/** The sweep: every pending request once, oldest first; returns how many were settled. */
export async function runCancelRequests(
  runtime: SubscriptionRuntime,
  runEffects: EffectRunner,
): Promise<number> {
  const pending = await runtime.prisma.subscriptionCancelRequest.findMany({
    where: { status: 'pending' },
    orderBy: { createdAt: 'asc' },
    take: MAX_REQUESTS_PER_PASS,
    select: { providerSubscriptionId: true },
  });
  let settled = 0;
  for (const { providerSubscriptionId } of pending) {
    if (await settleCancelRequest(runtime, providerSubscriptionId, runEffects)) settled += 1;
  }
  await runtime.prisma.subscriptionCancelRequest.deleteMany({
    where: {
      status: 'done',
      resolvedAt: { lt: new Date(runtime.now().getTime() - KEEP_SETTLED_DAYS * DAY_MS) },
    },
  });
  return settled;
}
