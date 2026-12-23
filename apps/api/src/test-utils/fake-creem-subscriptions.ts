// Creem subscription payloads for tests and the QA harness: the webhook
// envelope and the subscription object, in the shapes docs.creem.io documents
// (docs/monitoring/FACTS.md section A.3). No Creem account and no network are
// needed; the signature is the same HMAC the real webhook handler verifies.

import { signCreemWebhook } from '../billing/creem/signature.ts';

export type FakeSubscriptionStatus =
  'active' | 'canceled' | 'unpaid' | 'paused' | 'trialing' | 'scheduled_cancel' | 'past_due';

export const FAKE_CREEM_SUBSCRIPTION_EVENTS = [
  'subscription.active',
  'subscription.paid',
  'subscription.canceled',
  'subscription.scheduled_cancel',
  'subscription.past_due',
  'subscription.unpaid',
  'subscription.expired',
  'subscription.update',
  'subscription.paused',
] as const;
export type FakeSubscriptionEvent = (typeof FAKE_CREEM_SUBSCRIPTION_EVENTS)[number];

export interface FakeSubscriptionOptions {
  readonly subscriptionId: string;
  readonly customerId?: string;
  readonly customerEmail?: string;
  readonly productId: string;
  readonly status?: FakeSubscriptionStatus;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly priceCents?: number;
  readonly units?: number;
  /** Our checkout reference, echoed by Creem as `request_id` and in metadata. */
  readonly reference?: string;
  readonly mode?: string;
  readonly updatedAt?: Date;
}

/** The subscription entity as the webhook `object` and the GET endpoint return it. */
export function fakeSubscriptionObject(options: FakeSubscriptionOptions): Record<string, unknown> {
  const customerId = options.customerId ?? 'cust_fake';
  return {
    id: options.subscriptionId,
    object: 'subscription',
    mode: options.mode ?? 'test',
    status: options.status ?? 'active',
    product: { id: options.productId, price: options.priceCents ?? 7900, currency: 'USD' },
    customer: {
      id: customerId,
      email: options.customerEmail ?? 'customer@example.test',
      country: 'UA',
    },
    items: [{ product_id: options.productId, units: options.units ?? 1 }],
    current_period_start_date: options.periodStart.toISOString(),
    current_period_end_date: options.periodEnd.toISOString(),
    created_at: options.periodStart.toISOString(),
    updated_at: (options.updatedAt ?? options.periodStart).toISOString(),
    metadata: options.reference === undefined ? {} : { reference: options.reference },
    ...(options.reference === undefined ? {} : { request_id: options.reference }),
  };
}

export interface FakeSubscriptionDelivery {
  readonly rawBody: string;
  readonly signature: string;
}

/** A signed delivery: envelope `{ id, eventType, created_at (epoch ms), object }`. */
export function signedFakeSubscriptionDelivery(
  eventType: FakeSubscriptionEvent,
  object: Record<string, unknown>,
  secret: string,
  options: { readonly eventId?: string; readonly createdAt?: Date } = {},
): FakeSubscriptionDelivery {
  const rawBody = JSON.stringify({
    id: options.eventId ?? `evt_${Math.random().toString(36).slice(2, 14)}`,
    eventType,
    created_at: (options.createdAt ?? new Date()).getTime(),
    object,
  });
  return { rawBody, signature: signCreemWebhook(rawBody, secret) };
}
