// The HTTP face of the fake Creem API: the lifecycle calls under /v1, and a few
// /__ paths a QA run uses to seed or change state from outside. Loopback only.
//
// The checkout URL it hands out is the https one the fake API makes up, exactly as
// the subscription client insists on: it is never rewritten to a local http address.
// A local run completes a purchase by seeding the subscription for the checkout's
// reference (GET /__checkouts lists them) instead of by paying on a page.

import { createServer, type IncomingMessage, type Server } from 'node:http';

import { FakeCreemApi, type FakeSubscriptionStatus } from './fake-creem-subscriptions.ts';

export interface FakeCreemCheckout {
  readonly id: string;
  /** The FluxRadar checkout reference, to seed the matching subscription with. */
  readonly reference: string | null;
  readonly productId: string | null;
  readonly checkoutUrl: string;
}

interface SeedBody {
  readonly productId?: string;
  readonly customerId?: string;
  readonly customerEmail?: string;
  readonly reference?: string;
  readonly transactionId?: string;
  readonly amountCents?: number;
  readonly units?: number;
  readonly periodStart?: string;
  readonly periodEnd?: string;
  readonly status?: FakeSubscriptionStatus;
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function seedSubscription(api: FakeCreemApi, id: string, body: SeedBody): void {
  const start = new Date(body.periodStart ?? Date.now());
  const end = new Date(body.periodEnd ?? start.getTime() + 31 * 86_400_000);
  api.addSubscription(
    {
      subscriptionId: id,
      productId: body.productId ?? 'prod_fake',
      periodStart: start,
      periodEnd: end,
      ...(body.customerId === undefined ? {} : { customerId: body.customerId }),
      ...(body.customerEmail === undefined ? {} : { customerEmail: body.customerEmail }),
      ...(body.reference === undefined ? {} : { reference: body.reference }),
      ...(body.units === undefined ? {} : { units: body.units }),
      ...(body.status === undefined ? {} : { status: body.status }),
    },
    body.transactionId === undefined
      ? undefined
      : {
          transactionId: body.transactionId,
          ...(body.amountCents === undefined ? {} : { amountCents: body.amountCents }),
        },
  );
}

/** Only the path of this base is read: the fake API answers by path, not by host. */
const API_BASE = 'http://fake-creem.invalid';

function rememberCheckout(payload: Record<string, unknown>): FakeCreemCheckout | null {
  const { id, checkout_url: checkoutUrl } = payload;
  if (typeof id !== 'string' || typeof checkoutUrl !== 'string') return null;
  const product = payload['product'] as { id?: unknown } | undefined;
  return {
    id,
    reference: typeof payload['request_id'] === 'string' ? payload['request_id'] : null,
    productId: typeof product?.id === 'string' ? product.id : null,
    checkoutUrl,
  };
}

export function createFakeCreemServer(api: FakeCreemApi): Server {
  const checkouts: FakeCreemCheckout[] = [];
  return createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', API_BASE);
      const send = (status: number, body: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      };
      try {
        const method = request.method ?? 'GET';
        if (method === 'GET' && url.pathname === '/__checkouts') return send(200, checkouts);
        const text = method === 'GET' ? '' : await readBody(request);
        const seed = /^\/__subscriptions\/([^/]+)(?:\/(status|renew))?$/.exec(url.pathname);
        if (seed?.[1] !== undefined) {
          const body = (text === '' ? {} : JSON.parse(text)) as SeedBody;
          if (method === 'PUT' && seed[2] === undefined) seedSubscription(api, seed[1], body);
          else if (method === 'PUT' && seed[2] === 'status')
            api.setStatus(seed[1], body.status ?? 'active');
          else if (method === 'POST' && seed[2] === 'renew') {
            const start = new Date(body.periodStart ?? Date.now());
            api.renew(
              seed[1],
              body.transactionId ?? `txn_${Date.now()}`,
              start,
              new Date(body.periodEnd ?? start.getTime() + 31 * 86_400_000),
            );
          } else return send(404, { error: 'not found' });
          return send(200, { ok: true });
        }
        if (!url.pathname.startsWith('/v1/')) return send(404, { error: 'not found' });
        const answer = await api.fetch(`${API_BASE}${url.pathname}${url.search}`, {
          method,
          headers: {},
          body: text,
          signal: new AbortController().signal,
        });
        const payload = (await answer.json()) as Record<string, unknown>;
        const checkout =
          method === 'POST' && url.pathname === '/v1/checkouts' ? rememberCheckout(payload) : null;
        if (checkout !== null) checkouts.push(checkout);
        return send(answer.status, payload);
      } catch (error) {
        return send(400, { error: error instanceof Error ? error.message : 'bad request' });
      }
    })();
  });
}
