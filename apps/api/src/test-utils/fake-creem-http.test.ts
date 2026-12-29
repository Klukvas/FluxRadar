import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createCreemSubscriptionClient } from '../subscriptions/creem-subscription-client.ts';
import { createFakeCreemServer } from './fake-creem-http.ts';
import { FakeCreemApi } from './fake-creem-subscriptions.ts';

describe('the local fake Creem server', () => {
  const servers: ReturnType<typeof createFakeCreemServer>[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
  });

  async function start(): Promise<string> {
    const server = createFakeCreemServer(new FakeCreemApi({ now: () => new Date() }));
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it('makes a checkout the subscription client accepts, keeping the https URL', async () => {
    const base = await start();
    // The unit suite blocks the global fetch; this test talks to a server it started itself.
    vi.unstubAllGlobals();
    const client = createCreemSubscriptionClient({
      apiBaseUrl: base,
      apiKey: 'local-key',
      fetchImpl: fetch,
    });

    const checkout = await client.createCheckout({
      productId: 'prod_pro_month',
      units: 1,
      requestId: 'reference-1',
      referenceKey: 'reference',
      successUrl: 'https://app.example.test/return',
      customerEmail: null,
      expectedPriceCents: 7900,
      expectedCurrency: 'USD',
      liveMode: false,
    });

    expect(checkout.checkoutUrl.startsWith('https://')).toBe(true);
    const listed = (await (await fetch(`${base}/__checkouts`)).json()) as unknown;
    expect(listed).toMatchObject([{ id: checkout.checkoutId, reference: 'reference-1' }]);
  });
});
