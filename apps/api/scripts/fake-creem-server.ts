// A stand-in for the Creem API on localhost, for QA runs that must not touch the
// real one. It keeps subscriptions and transactions in memory and answers the calls
// the subscription lifecycle makes (read, search, cancel, resume, plan change, units,
// refund, portal, checkout) the way Creem documents them.
//
//   node scripts/fake-creem-server.ts --port 4010
//
// Seed a subscription from outside (and optionally its first paid transaction):
//   curl -X PUT localhost:4010/__subscriptions/sub_1 -d '{"productId":"prod_x",
//     "customerId":"cust_1","reference":"<checkout reference>","transactionId":"txn_1",
//     "periodStart":"2027-01-10T12:00:00Z","periodEnd":"2027-02-10T12:00:00Z"}'
// Change its state:  PUT /__subscriptions/sub_1/status  -d '{"status":"past_due"}'
// Add a renewal:     POST /__subscriptions/sub_1/renew  -d '{"transactionId":"txn_2",
//     "periodStart":"...","periodEnd":"..."}'
//
// It listens on loopback only.

import { createServer, type IncomingMessage } from 'node:http';

import {
  FakeCreemApi,
  type FakeSubscriptionStatus,
} from '../src/test-utils/fake-creem-subscriptions.ts';
import { readFlag } from './qa-local-database.ts';

const port = Number(readFlag(process.argv.slice(2), 'port') ?? 4010);
const api = new FakeCreemApi({ now: () => new Date() });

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

function seedSubscription(id: string, body: SeedBody): void {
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

const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    try {
      const method = request.method ?? 'GET';
      const text = method === 'GET' ? '' : await readBody(request);
      const seed = /^\/__subscriptions\/([^/]+)(?:\/(status|renew))?$/.exec(url.pathname);
      if (seed?.[1] !== undefined) {
        const body = (text === '' ? {} : JSON.parse(text)) as SeedBody;
        if (method === 'PUT' && seed[2] === undefined) seedSubscription(seed[1], body);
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
      const answer = await api.fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
        method,
        headers: {},
        body: text,
        signal: new AbortController().signal,
      });
      const payload = (await answer.json()) as Record<string, unknown>;
      // A checkout URL must point back at this server, not at a made-up host.
      const checkoutUrl = payload['checkout_url'];
      if (typeof checkoutUrl === 'string') {
        payload['checkout_url'] = `http://127.0.0.1:${port}/pay/${String(payload['id'])}`;
      }
      return send(answer.status, payload);
    } catch (error) {
      return send(400, { error: error instanceof Error ? error.message : 'bad request' });
    }
  })();
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`fake Creem listening on http://127.0.0.1:${port}\n`);
});
