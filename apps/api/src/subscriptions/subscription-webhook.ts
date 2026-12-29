// The subscription half of the Creem webhook.
//
// Two steps, split around the webhook's database transaction:
//
//  1. `prepareSubscriptionEvent` runs BEFORE it and asks Creem for the subscription
//     the event is about. A Creem outage fails the delivery (HTTP 5xx), so Creem
//     retries it and the event id is not burned on an event we could not read.
//  2. `applyPreparedEvent` runs INSIDE it, applies that snapshot under the
//     subscription's row lock, and returns the effects to run after commit.
//
// A subscription checkout's `checkout.completed` is routed here too, so it never
// reaches the one-time `createPaidScan` path.

import type { PrismaClient, Prisma } from '@prisma/client';

import {
  CREEM_SUBSCRIPTION_TRIGGER_KIND,
  readCreemCheckoutReference,
  type CreemCheckoutCompletedEvent,
  type CreemSubscriptionTriggerEvent,
} from '../billing/creem/events.ts';
import { NOTHING, WEBHOOK_OUTCOMES, type DispatchResult } from '../billing/webhook-outcomes.ts';
import type { CreemSubscriptionSnapshot } from './creem-subscription-client.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { applySubscriptionSnapshot } from './subscription-sync.ts';

export type SubscriptionTrigger = CreemSubscriptionTriggerEvent | CreemCheckoutCompletedEvent;

export type PreparedSubscriptionEvent =
  | {
      readonly kind: 'snapshot';
      readonly snapshot: CreemSubscriptionSnapshot;
      readonly referenceHint: string | null;
    }
  | { readonly kind: 'missing'; readonly reason: string }
  | { readonly kind: 'disabled' };

/** Whether this checkout.completed belongs to the subscription lifecycle rather than a one-time scan. */
export async function isSubscriptionCheckout(
  prisma: PrismaClient,
  event: CreemCheckoutCompletedEvent,
): Promise<boolean> {
  if (event.subscriptionId !== null) return true;
  const reference = readCreemCheckoutReference(event);
  if (reference === null) return false;
  const row = await prisma.subscriptionCheckout.findUnique({
    where: { reference },
    select: { id: true },
  });
  return row !== null;
}

export async function prepareSubscriptionEvent(
  runtime: SubscriptionRuntime | null,
  event: SubscriptionTrigger,
): Promise<PreparedSubscriptionEvent> {
  if (runtime === null) return { kind: 'disabled' };
  const subscriptionId = event.subscriptionId;
  if (subscriptionId === null) {
    return { kind: 'missing', reason: 'subscription checkout names no subscription' };
  }
  const snapshot = await runtime.client.getSubscription(subscriptionId);
  if (snapshot === null)
    return { kind: 'missing', reason: 'Creem does not know this subscription' };
  const referenceHint =
    event.kind === CREEM_SUBSCRIPTION_TRIGGER_KIND
      ? event.metadataReference
      : readCreemCheckoutReference(event);
  return { kind: 'snapshot', snapshot, referenceHint };
}

export async function applyPreparedEvent(
  tx: Prisma.TransactionClient,
  runtime: SubscriptionRuntime | null,
  prepared: PreparedSubscriptionEvent,
  eventType: string,
  now: Date,
  effects: SubscriptionEffect[],
): Promise<DispatchResult> {
  if (prepared.kind === 'disabled' || runtime === null) {
    return { ...NOTHING, reason: 'subscriptions are not configured' };
  }
  if (prepared.kind === 'missing') {
    return { ...NOTHING, outcome: WEBHOOK_OUTCOMES.unlinked, reason: prepared.reason };
  }
  const outcome = await applySubscriptionSnapshot(tx, prepared.snapshot, {
    config: runtime.config,
    now,
    trigger: eventType,
    referenceHint: prepared.referenceHint,
  });
  effects.push(...outcome.effects);
  const base: DispatchResult = {
    ...NOTHING,
    reason: outcome.reason,
    accountId: outcome.accountId,
    orderId: prepared.snapshot.lastTransaction?.id ?? null,
  };
  switch (outcome.resolution) {
    case 'applied':
      return { ...base, outcome: WEBHOOK_OUTCOMES.processed };
    case 'unchanged':
      return { ...base, outcome: WEBHOOK_OUTCOMES.deduplicated };
    case 'unlinked':
      return { ...base, outcome: WEBHOOK_OUTCOMES.unlinked };
    case 'rejected':
      return { ...base, outcome: WEBHOOK_OUTCOMES.rejected };
  }
}
