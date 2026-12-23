// The Creem API calls the subscription lifecycle makes, and the snapshots they return.
//
// Every request goes through an injected `FetchLike`: there is deliberately no
// fallback to the global `fetch`, so a test (or a QA run against the fake Creem
// server) can never reach the real API by forgetting to inject one. The API key
// is put on the x-api-key header and never appears in an error, a log line or a
// return value; Creem's own error text is the operator's detail, never the
// customer's message.

import { z } from 'zod';

import type { FetchLike } from '../billing/fetch-like.ts';
import { CreemApiError, CREEM_LIVE_MODE } from '../billing/creem/client.ts';

const REQUEST_TIMEOUT_MS = 8_000;
const USER_AGENT = 'FluxRadar/0.1 (+https://fluxradar.net)';
const PAGE_SIZE = 50;

export type CreemSubscriptionStatus =
  | 'active'
  | 'canceled'
  | 'unpaid'
  | 'paused'
  | 'trialing'
  | 'scheduled_cancel'
  | 'past_due'
  | 'incomplete'
  | 'expired';

export interface CreemTransactionSnapshot {
  readonly id: string;
  readonly orderId: string | null;
  readonly subscriptionId: string | null;
  readonly customerId: string | null;
  /** Cents, in the product currency. */
  readonly amountCents: number;
  /** What the buyer was charged, cents; null when Creem does not say. */
  readonly amountPaidCents: number | null;
  readonly refundedCents: number;
  readonly currency: string;
  readonly status: string;
  readonly type: string | null;
  readonly createdAt: Date | null;
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
}

export interface CreemSubscriptionItem {
  readonly id: string | null;
  readonly productId: string | null;
  readonly units: number;
}

export interface CreemSubscriptionSnapshot {
  readonly id: string;
  readonly status: CreemSubscriptionStatus;
  readonly isLive: boolean | null;
  readonly productId: string | null;
  readonly customerId: string | null;
  readonly customerEmail: string | null;
  readonly periodStart: Date | null;
  readonly periodEnd: Date | null;
  readonly canceledAt: Date | null;
  readonly createdAt: Date | null;
  /** The ordering key: a snapshot older than the one applied is ignored. */
  readonly updatedAt: Date | null;
  readonly items: readonly CreemSubscriptionItem[];
  readonly metadata: Readonly<Record<string, string>>;
  readonly requestId: string | null;
  readonly lastTransaction: CreemTransactionSnapshot | null;
}

export interface CreemSubscriptionClientDeps {
  readonly apiBaseUrl: string;
  readonly apiKey: string;
  /** Required: see the header comment. */
  readonly fetchImpl: FetchLike;
  readonly timeoutMs?: number;
}

export interface UpgradeSubscriptionParams {
  readonly subscriptionId: string;
  readonly productId: string;
  readonly updateBehavior: 'proration-charge-immediately' | 'proration-none';
}

export interface UpdateUnitsParams {
  readonly subscriptionId: string;
  readonly itemId: string;
  readonly units: number;
  readonly updateBehavior: 'proration-charge-immediately' | 'proration-none';
}

export interface CreateSubscriptionCheckoutParams {
  readonly productId: string;
  readonly units: number;
  readonly requestId: string;
  readonly referenceKey: string;
  readonly successUrl: string;
  readonly customerEmail: string | null;
  readonly expectedPriceCents: number;
  readonly expectedCurrency: string;
  readonly liveMode: boolean;
}

export interface CreatedSubscriptionCheckout {
  readonly checkoutId: string;
  readonly checkoutUrl: string;
}

export interface CreemRefundResult {
  readonly refundId: string | null;
  readonly status: string;
}

export interface CreemPage<T> {
  readonly items: readonly T[];
  readonly nextPage: number | null;
}

const lenientDate = z.union([z.string(), z.number()]).transform((value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
});

const transactionSchema = z
  .object({
    id: z.string().min(1),
    order: z.union([z.string(), z.object({ id: z.string() }).passthrough()]).nullish(),
    subscription: z.union([z.string(), z.object({ id: z.string() }).passthrough()]).nullish(),
    customer: z.union([z.string(), z.object({ id: z.string() }).passthrough()]).nullish(),
    amount: z.number().int().nonnegative(),
    amount_paid: z.number().int().nonnegative().nullish(),
    refunded_amount: z.number().int().nonnegative().nullish(),
    currency: z.string().min(1),
    status: z.string().min(1),
    type: z.string().nullish(),
    created_at: lenientDate.nullish(),
    period_start: lenientDate.nullish(),
    period_end: lenientDate.nullish(),
  })
  .passthrough();

type IdOrObject = string | { readonly id: string };

const subscriptionSchema = z
  .object({
    id: z.string().min(1),
    mode: z.string().nullish(),
    status: z.string().min(1),
    product: z.union([z.string(), z.object({ id: z.string().optional() }).passthrough()]).nullish(),
    customer: z
      .union([
        z.string(),
        z.object({ id: z.string().optional(), email: z.string().nullish() }).passthrough(),
      ])
      .nullish(),
    items: z
      .array(
        z
          .object({
            id: z.string().nullish(),
            product_id: z.string().nullish(),
            units: z.number().nullish(),
          })
          .passthrough(),
      )
      .nullish(),
    current_period_start_date: lenientDate.nullish(),
    current_period_end_date: lenientDate.nullish(),
    canceled_at: lenientDate.nullish(),
    created_at: lenientDate.nullish(),
    updated_at: lenientDate.nullish(),
    metadata: z.record(z.string(), z.unknown()).nullish(),
    request_id: z.string().nullish(),
    last_transaction: transactionSchema.nullish(),
  })
  .passthrough();

const pageSchema = z
  .object({
    items: z.array(z.unknown()),
    pagination: z.object({ next_page: z.number().nullish() }).partial().nullish(),
  })
  .passthrough();

const checkoutSchema = z
  .object({
    id: z.string().min(1),
    checkout_url: z.string().min(1),
    status: z.string().optional(),
    mode: z.string().optional(),
    request_id: z.string().optional(),
    product: z
      .union([
        z.string(),
        z
          .object({
            id: z.string().optional(),
            price: z.number().optional(),
            currency: z.string().optional(),
          })
          .passthrough(),
      ])
      .optional(),
  })
  .passthrough();

const refundSchema = z
  .object({ id: z.string().nullish(), status: z.string().nullish() })
  .passthrough();

const portalSchema = z
  .object({ customer_portal_link: z.string().min(1), expires_at: lenientDate.nullish() })
  .passthrough();

function idOf(value: IdOrObject | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : value.id;
}

function toTransaction(raw: z.infer<typeof transactionSchema>): CreemTransactionSnapshot {
  return {
    id: raw.id,
    orderId: idOf(raw.order),
    subscriptionId: idOf(raw.subscription),
    customerId: idOf(raw.customer),
    amountCents: raw.amount,
    amountPaidCents: raw.amount_paid ?? null,
    refundedCents: raw.refunded_amount ?? 0,
    currency: raw.currency.toUpperCase(),
    status: raw.status,
    type: raw.type ?? null,
    createdAt: raw.created_at ?? null,
    periodStart: raw.period_start ?? null,
    periodEnd: raw.period_end ?? null,
  };
}

function stringMetadata(raw: Record<string, unknown> | null | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(raw ?? {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** Reads a subscription object, from a webhook body or an API answer; null when it is not one. */
export function parseCreemSubscription(payload: unknown): CreemSubscriptionSnapshot | null {
  const parsed = subscriptionSchema.safeParse(payload);
  if (!parsed.success) return null;
  const raw = parsed.data;
  const product = raw.product;
  const customer = raw.customer;
  return {
    id: raw.id,
    status: raw.status as CreemSubscriptionStatus,
    isLive: raw.mode === undefined || raw.mode === null ? null : raw.mode === CREEM_LIVE_MODE,
    productId:
      (typeof product === 'string' ? product : product?.id) ??
      raw.items?.find((item) => item.product_id)?.product_id ??
      null,
    customerId: typeof customer === 'string' ? customer : (customer?.id ?? null),
    customerEmail:
      typeof customer === 'object' && customer !== null ? (customer.email ?? null) : null,
    periodStart: raw.current_period_start_date ?? null,
    periodEnd: raw.current_period_end_date ?? null,
    canceledAt: raw.canceled_at ?? null,
    createdAt: raw.created_at ?? null,
    updatedAt: raw.updated_at ?? null,
    items: (raw.items ?? []).map((item) => ({
      id: item.id ?? null,
      productId: item.product_id ?? null,
      units: item.units ?? 1,
    })),
    metadata: stringMetadata(raw.metadata),
    requestId: raw.request_id ?? null,
    lastTransaction: raw.last_transaction ? toTransaction(raw.last_transaction) : null,
  };
}

export function createCreemSubscriptionClient(deps: CreemSubscriptionClientDeps) {
  const base = deps.apiBaseUrl.replace(/\/+$/, '');

  async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), deps.timeoutMs ?? REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await deps.fetchImpl(`${base}${path}`, {
        method,
        headers: {
          'x-api-key': deps.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
        },
        body: body === undefined ? '' : JSON.stringify(body),
        signal: controller.signal,
        // The API key travels in a header: an answer that redirects elsewhere must fail, not follow.
        redirect: 'error',
      });
    } catch {
      // The caught error may embed the request and its x-api-key header.
      throw new CreemApiError(0, 'Creem could not be reached');
    } finally {
      clearTimeout(timeout);
    }
    const text = await response.text().catch(() => '');
    if (!response.ok) throw failure(response.status, text);
    if (text.trim() === '') return {};
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new CreemApiError(502, 'Creem returned a response that is not JSON');
    }
  }

  function failure(status: number, body: string): CreemApiError {
    if (status === 429) return new CreemApiError(429, 'Creem rate limit reached, retry shortly');
    if (status >= 500) {
      return new CreemApiError(
        status,
        'Creem is temporarily unavailable',
        `Creem answered HTTP ${status}`,
      );
    }
    if (status === 401 || status === 403) {
      return new CreemApiError(
        status,
        'Billing is temporarily unavailable',
        `Creem rejected the API key (HTTP ${status})`,
      );
    }
    return new CreemApiError(
      status,
      `Creem refused the request (HTTP ${status})`,
      providerMessage(status, body),
    );
  }

  function providerMessage(status: number, body: string): string {
    try {
      const parsed = JSON.parse(body) as { message?: unknown };
      const message = Array.isArray(parsed.message) ? parsed.message.join('; ') : parsed.message;
      if (typeof message === 'string' && message.length > 0 && message.length <= 200) {
        return `Creem answered HTTP ${status}: ${message}`;
      }
    } catch {
      // not JSON: fall through
    }
    return `Creem answered HTTP ${status} with no message`;
  }

  const requireSnapshot = (payload: unknown): CreemSubscriptionSnapshot => {
    const snapshot = parseCreemSubscription(payload);
    if (snapshot === null)
      throw new CreemApiError(502, 'Creem returned a subscription that could not be read');
    return snapshot;
  };

  return {
    /** GET /v1/subscriptions?subscription_id=; null when Creem does not know it (HTTP 404). */
    async getSubscription(subscriptionId: string): Promise<CreemSubscriptionSnapshot | null> {
      try {
        const snapshot = requireSnapshot(
          await call(
            'GET',
            `/v1/subscriptions?subscription_id=${encodeURIComponent(subscriptionId)}`,
          ),
        );
        // An answer for another subscription must never be applied as this one.
        if (snapshot.id !== subscriptionId) {
          throw new CreemApiError(502, 'Creem returned a different subscription than requested');
        }
        return snapshot;
      } catch (error) {
        if (error instanceof CreemApiError && error.status === 404) return null;
        throw error;
      }
    },

    async searchSubscriptions(params: {
      readonly productId: string;
      readonly page: number;
      readonly statuses?: readonly string[];
    }): Promise<CreemPage<CreemSubscriptionSnapshot>> {
      const query = new URLSearchParams({
        page_number: String(params.page),
        page_size: String(PAGE_SIZE),
        product_id: params.productId,
      });
      for (const status of params.statuses ?? []) query.append('status', status);
      const page = pageSchema.safeParse(
        await call('GET', `/v1/subscriptions/search?${query.toString()}`),
      );
      if (!page.success)
        throw new CreemApiError(502, 'Creem returned a page that could not be read');
      return {
        items: page.data.items.map(requireSnapshot),
        nextPage: page.data.pagination?.next_page ?? null,
      };
    },

    /** GET /v1/transactions/search for one customer; Creem cannot filter by subscription. */
    async searchTransactions(params: {
      readonly customerId: string;
      readonly page: number;
    }): Promise<CreemPage<CreemTransactionSnapshot>> {
      const query = new URLSearchParams({
        customer_id: params.customerId,
        page_number: String(params.page),
        page_size: String(PAGE_SIZE),
      });
      const page = pageSchema.safeParse(
        await call('GET', `/v1/transactions/search?${query.toString()}`),
      );
      if (!page.success)
        throw new CreemApiError(502, 'Creem returned a page that could not be read');
      return {
        items: page.data.items.flatMap((item) => {
          const parsed = transactionSchema.safeParse(item);
          return parsed.success ? [toTransaction(parsed.data)] : [];
        }),
        nextPage: page.data.pagination?.next_page ?? null,
      };
    },

    /** Always sends `mode`: Creem's default is a store setting we do not control. */
    async cancel(subscriptionId: string, mode: 'immediate' | 'scheduled'): Promise<void> {
      await call('POST', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
        mode,
        ...(mode === 'scheduled' ? { onExecute: 'cancel' } : {}),
      });
    },

    async resume(subscriptionId: string): Promise<void> {
      await call('POST', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}/resume`, {});
    },

    /** Plan change: `proration-charge-immediately` up, `proration-none` for our own scheduled downgrade. */
    async upgrade(params: UpgradeSubscriptionParams): Promise<void> {
      await call('POST', `/v1/subscriptions/${encodeURIComponent(params.subscriptionId)}/upgrade`, {
        product_id: params.productId,
        update_behavior: params.updateBehavior,
      });
    },

    async updateUnits(params: UpdateUnitsParams): Promise<void> {
      await call('POST', `/v1/subscriptions/${encodeURIComponent(params.subscriptionId)}`, {
        items: [{ id: params.itemId, units: params.units }],
        update_behavior: params.updateBehavior,
      });
    },

    /** POST /v1/refunds: a full refund of one transaction; the API takes no amount. */
    async refundTransaction(transactionId: string): Promise<CreemRefundResult> {
      const parsed = refundSchema.safeParse(
        await call('POST', '/v1/refunds', { transaction_id: transactionId }),
      );
      if (!parsed.success)
        throw new CreemApiError(502, 'Creem returned a refund that could not be read');
      return { refundId: parsed.data.id ?? null, status: parsed.data.status ?? 'pending' };
    },

    /** POST /v1/customers/billing: a short-lived link to the customer portal. */
    async createPortalLink(customerId: string): Promise<{ url: string; expiresAt: Date | null }> {
      const parsed = portalSchema.safeParse(
        await call('POST', '/v1/customers/billing', { customer_id: customerId }),
      );
      if (!parsed.success)
        throw new CreemApiError(502, 'Creem returned a portal link that could not be read');
      return { url: parsed.data.customer_portal_link, expiresAt: parsed.data.expires_at ?? null };
    },

    async createCheckout(
      params: CreateSubscriptionCheckoutParams,
    ): Promise<CreatedSubscriptionCheckout> {
      const payload = await call('POST', '/v1/checkouts', {
        product_id: params.productId,
        request_id: params.requestId,
        success_url: params.successUrl,
        ...(params.units > 1 ? { units: params.units } : {}),
        metadata: { [params.referenceKey]: params.requestId },
        ...(params.customerEmail === null ? {} : { customer: { email: params.customerEmail } }),
      });
      const parsed = checkoutSchema.safeParse(payload);
      if (!parsed.success)
        throw new CreemApiError(502, 'Creem checkout response did not contain a checkout URL');
      const problem = describeUnusableCheckout(parsed.data, params);
      if (problem !== null)
        throw new CreemApiError(502, 'Checkout is temporarily unavailable', problem);
      return { checkoutId: parsed.data.id, checkoutUrl: parsed.data.checkout_url };
    },
  };
}

export type CreemSubscriptionClient = ReturnType<typeof createCreemSubscriptionClient>;

/** Why this checkout may not be handed to a buyer, or null when it may. */
function describeUnusableCheckout(
  checkout: z.infer<typeof checkoutSchema>,
  params: CreateSubscriptionCheckoutParams,
): string | null {
  if (!isHttpsUrl(checkout.checkout_url))
    return 'Creem returned a checkout URL that is not an https URL';
  if (checkout.status !== undefined && checkout.status !== 'pending') {
    return `Creem returned a checkout in state ${checkout.status}, not pending`;
  }
  if (checkout.mode !== undefined && (checkout.mode === CREEM_LIVE_MODE) !== params.liveMode) {
    return `Creem returned a checkout in mode ${checkout.mode}, which is not the configured mode`;
  }
  if (checkout.request_id !== undefined && checkout.request_id !== params.requestId) {
    return 'Creem did not keep the request_id the checkout reference travels in';
  }
  const product = checkout.product;
  if (product === undefined || typeof product === 'string') return null;
  if (product.id !== undefined && product.id !== params.productId) {
    return `Creem put product ${product.id} on the checkout, not the requested ${params.productId}`;
  }
  const currency = product.currency?.toUpperCase();
  if (currency !== undefined && currency !== params.expectedCurrency) {
    return `Creem product ${params.productId} is priced in ${currency}, not ${params.expectedCurrency}`;
  }
  if (product.price !== undefined && product.price !== params.expectedPriceCents) {
    return `Creem product ${params.productId} is priced at ${product.price} cents, not the tariff's ${params.expectedPriceCents}`;
  }
  return null;
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}
