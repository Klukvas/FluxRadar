// Creem subscription payloads for tests and the QA harness: the webhook
// envelope and the subscription object, in the shapes docs.creem.io documents
// (docs/monitoring/FACTS.md section A.3). No Creem account and no network are
// needed; the signature is the same HMAC the real webhook handler verifies.

import type { FetchLike } from '../billing/fetch-like.ts';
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
    items: [
      {
        id: `item_${options.subscriptionId}`,
        product_id: options.productId,
        units: options.units ?? 1,
      },
    ],
    current_period_start_date: options.periodStart.toISOString(),
    current_period_end_date: options.periodEnd.toISOString(),
    created_at: options.periodStart.toISOString(),
    updated_at: (options.updatedAt ?? options.periodStart).toISOString(),
    metadata:
      options.reference === undefined
        ? {}
        : { reference: options.reference, fluxradarSubscriptionRef: options.reference },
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

// ---------------------------------------------------------------------------
// A stateful stand-in for the Creem REST API, behind the same `FetchLike` the
// real client takes. It keeps subscriptions and transactions in memory, applies
// cancel / resume / upgrade / units / refund the way Creem documents them, and
// records every call, so lifecycle tests drive the production client end to end.
// ---------------------------------------------------------------------------

export interface FakeTransaction {
  readonly id: string;
  readonly subscriptionId: string;
  readonly customerId: string;
  readonly amountCents: number;
  readonly createdAt: Date;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  /** Creem sometimes states no period on a transaction: render it without `period_start` / `period_end`. */
  readonly omitPeriodDates?: boolean;
  status?: string;
  refundedCents?: number;
}

export interface FakeApiCall {
  readonly method: string;
  readonly path: string;
  readonly body: Record<string, unknown> | null;
}

interface StoredSubscription {
  readonly options: FakeSubscriptionOptions;
  status: FakeSubscriptionStatus;
  productId: string;
  units: number;
  updatedAt: Date;
  canceledAt: Date | null;
  lastTransactionId: string | null;
}

export interface FakeCreemApiOptions {
  readonly now: () => Date;
  /** Prorated amount an immediate-charge plan change creates a transaction for. */
  readonly prorationCents?: number;
}

export class FakeCreemApi {
  readonly calls: FakeApiCall[] = [];
  readonly transactions: FakeTransaction[] = [];
  private readonly subs = new Map<string, StoredSubscription>();
  private readonly failures = new Map<string, number>();
  private counter = 0;

  private readonly config: FakeCreemApiOptions;

  constructor(config: FakeCreemApiOptions) {
    this.config = config;
  }

  /** The next request whose path starts with `prefix` is answered with this HTTP status. */
  failNext(prefix: string, status: number): void {
    this.failures.set(prefix, status);
  }

  callsTo(pathPart: string): FakeApiCall[] {
    return this.calls.filter((call) => call.path.includes(pathPart));
  }

  addSubscription(
    options: FakeSubscriptionOptions,
    payment?: { readonly transactionId: string; readonly amountCents?: number },
  ): void {
    this.subs.set(options.subscriptionId, {
      options,
      status: options.status ?? 'active',
      productId: options.productId,
      units: options.units ?? 1,
      updatedAt: options.updatedAt ?? this.config.now(),
      canceledAt: null,
      lastTransactionId: null,
    });
    if (payment !== undefined) {
      this.addTransaction({
        id: payment.transactionId,
        subscriptionId: options.subscriptionId,
        customerId: options.customerId ?? 'cust_fake',
        amountCents: payment.amountCents ?? options.priceCents ?? 7900,
        createdAt: options.periodStart,
        periodStart: options.periodStart,
        periodEnd: options.periodEnd,
      });
    }
  }

  addTransaction(transaction: FakeTransaction): void {
    this.transactions.push(transaction);
    const sub = this.subs.get(transaction.subscriptionId);
    if (sub !== undefined) sub.lastTransactionId = transaction.id;
  }

  /** The subscription no longer names its latest transaction (as when Creem omits `last_transaction`). */
  detachLastTransaction(subscriptionId: string): void {
    this.require(subscriptionId).lastTransactionId = null;
  }

  /** Makes an earlier transaction the subscription's latest again (Creem rolled the period on without a new charge). */
  pointLastTransactionAt(subscriptionId: string, transactionId: string): void {
    this.require(subscriptionId).lastTransactionId = transactionId;
  }

  /** A renewal: a new period and a new paid transaction, as Creem records it. */
  renew(subscriptionId: string, transactionId: string, periodStart: Date, periodEnd: Date): void {
    const sub = this.require(subscriptionId);
    this.subs.set(subscriptionId, {
      ...sub,
      options: { ...sub.options, periodStart, periodEnd },
      updatedAt: this.config.now(),
    });
    this.addTransaction({
      id: transactionId,
      subscriptionId,
      customerId: sub.options.customerId ?? 'cust_fake',
      amountCents: sub.options.priceCents ?? 7900,
      createdAt: periodStart,
      periodStart,
      periodEnd,
    });
  }

  setStatus(subscriptionId: string, status: FakeSubscriptionStatus, updatedAt?: Date): void {
    const sub = this.require(subscriptionId);
    sub.status = status;
    sub.updatedAt = updatedAt ?? this.config.now();
  }

  statusOf(subscriptionId: string): FakeSubscriptionStatus {
    return this.require(subscriptionId).status;
  }

  productOf(subscriptionId: string): string {
    return this.require(subscriptionId).productId;
  }

  snapshot(subscriptionId: string): Record<string, unknown> {
    return this.render(this.require(subscriptionId));
  }

  readonly fetch: FetchLike = async (input, init) => {
    const url = new URL(input);
    const path = `${url.pathname}${url.search}`;
    const body = init.body === '' ? null : (JSON.parse(init.body) as Record<string, unknown>);
    this.calls.push({ method: init.method, path, body });
    for (const [prefix, status] of this.failures) {
      if (path.startsWith(prefix)) {
        this.failures.delete(prefix);
        return json(status, { message: 'injected failure' });
      }
    }
    return this.route(init.method, url, body);
  };

  private require(subscriptionId: string): StoredSubscription {
    const sub = this.subs.get(subscriptionId);
    if (sub === undefined) throw new Error(`fake Creem has no subscription ${subscriptionId}`);
    return sub;
  }

  private route(method: string, url: URL, body: Record<string, unknown> | null): Response {
    const path = url.pathname;
    if (method === 'GET' && path === '/v1/subscriptions') {
      const id = url.searchParams.get('subscription_id') ?? '';
      const sub = this.subs.get(id);
      return sub === undefined ? json(404, { message: 'not found' }) : json(200, this.render(sub));
    }
    if (method === 'GET' && path === '/v1/subscriptions/search')
      return this.searchSubscriptions(url);
    if (method === 'GET' && path === '/v1/transactions/search') return this.searchTransactions(url);
    if (method === 'POST' && path === '/v1/refunds') return this.refund(body);
    if (method === 'POST' && path === '/v1/customers/billing') {
      return json(200, {
        customer_portal_link: `https://billing.creem.io/portal/${String(body?.['customer_id'])}`,
        expires_at: new Date(this.config.now().getTime() + 3_600_000).toISOString(),
      });
    }
    if (method === 'POST' && path === '/v1/checkouts') return this.checkout(body);
    const match = /^\/v1\/subscriptions\/([^/]+)(?:\/(cancel|resume|upgrade))?$/.exec(path);
    if (method === 'POST' && match !== null) {
      return this.mutate(decodeURIComponent(match[1] ?? ''), match[2] ?? null, body ?? {});
    }
    return json(404, { message: `fake Creem has no route ${method} ${path}` });
  }

  private mutate(id: string, action: string | null, body: Record<string, unknown>): Response {
    const sub = this.subs.get(id);
    if (sub === undefined) return json(404, { message: 'not found' });
    const now = this.config.now();
    if (action === 'cancel') {
      if (body['mode'] === 'immediate') {
        sub.status = 'canceled';
        sub.canceledAt = now;
      } else {
        sub.status = 'scheduled_cancel';
      }
    } else if (action === 'resume') {
      // Creem resumes a paused or scheduled-to-cancel subscription and refuses the rest.
      if (sub.status !== 'paused' && sub.status !== 'scheduled_cancel') {
        return json(400, { message: `cannot resume a ${sub.status} subscription` });
      }
      sub.status = 'active';
    } else if (action === 'upgrade') {
      sub.productId = String(body['product_id']);
      if (body['update_behavior'] === 'proration-charge-immediately') this.chargeProration(id, sub);
    } else {
      const items = body['items'] as Array<{ units?: number }> | undefined;
      sub.units = items?.[0]?.units ?? sub.units;
      if (body['update_behavior'] === 'proration-charge-immediately') this.chargeProration(id, sub);
    }
    sub.updatedAt = now;
    return json(200, this.render(sub));
  }

  private chargeProration(id: string, sub: StoredSubscription): void {
    this.counter += 1;
    this.addTransaction({
      id: `txn_proration_${this.counter}`,
      subscriptionId: id,
      customerId: sub.options.customerId ?? 'cust_fake',
      amountCents: this.config.prorationCents ?? 1000,
      createdAt: this.config.now(),
      periodStart: sub.options.periodStart,
      periodEnd: sub.options.periodEnd,
    });
  }

  private refund(body: Record<string, unknown> | null): Response {
    const transaction = this.transactions.find((entry) => entry.id === body?.['transaction_id']);
    if (transaction === undefined) return json(404, { message: 'transaction not found' });
    if ((transaction.refundedCents ?? 0) >= transaction.amountCents) {
      return json(400, { message: 'already refunded' });
    }
    transaction.refundedCents = transaction.amountCents;
    transaction.status = 'refunded';
    this.counter += 1;
    return json(200, { id: `refund_${this.counter}`, status: 'succeeded' });
  }

  private checkout(body: Record<string, unknown> | null): Response {
    this.counter += 1;
    return json(200, {
      id: `ch_${this.counter}`,
      checkout_url: `https://checkout.example.test/pay/ch_${this.counter}`,
      status: 'pending',
      request_id: body?.['request_id'],
      product: { id: body?.['product_id'] },
    });
  }

  private searchSubscriptions(url: URL): Response {
    const productId = url.searchParams.get('product_id');
    const statuses = url.searchParams.getAll('status');
    const items = [...this.subs.values()]
      .filter((sub) => productId === null || sub.productId === productId)
      .filter((sub) => statuses.length === 0 || statuses.includes(sub.status))
      .map((sub) => this.render(sub));
    return json(200, { items, pagination: { next_page: null } });
  }

  private searchTransactions(url: URL): Response {
    const customerId = url.searchParams.get('customer_id');
    const items = this.transactions
      .filter((entry) => customerId === null || entry.customerId === customerId)
      .map((entry) => this.renderTransaction(entry));
    return json(200, { items, pagination: { next_page: null } });
  }

  private render(sub: StoredSubscription): Record<string, unknown> {
    const base = fakeSubscriptionObject({
      ...sub.options,
      productId: sub.productId,
      status: sub.status,
      units: sub.units,
      updatedAt: sub.updatedAt,
    });
    const last = this.transactions.find((entry) => entry.id === sub.lastTransactionId);
    return {
      ...base,
      canceled_at: sub.canceledAt?.toISOString() ?? null,
      ...(last === undefined ? {} : { last_transaction: this.renderTransaction(last) }),
    };
  }

  private renderTransaction(entry: FakeTransaction): Record<string, unknown> {
    return {
      id: entry.id,
      object: 'transaction',
      subscription: entry.subscriptionId,
      customer: entry.customerId,
      order: `ord_${entry.id}`,
      amount: entry.amountCents,
      amount_paid: entry.amountCents,
      refunded_amount: entry.refundedCents ?? 0,
      currency: 'USD',
      status: entry.status ?? 'paid',
      type: 'invoice',
      created_at: entry.createdAt.getTime(),
      ...(entry.omitPeriodDates === true
        ? {}
        : {
            period_start: entry.periodStart.getTime(),
            period_end: entry.periodEnd.getTime(),
          }),
    };
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
