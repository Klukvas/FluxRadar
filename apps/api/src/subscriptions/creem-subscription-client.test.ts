import { describe, expect, it } from 'vitest';

import { CreemApiError } from '../billing/creem/client.ts';
import { FakeCreemApi, fakeSubscriptionObject } from '../test-utils/fake-creem-subscriptions.ts';
import {
  createCreemSubscriptionClient,
  parseCreemSubscription,
} from './creem-subscription-client.ts';

const NOW = new Date('2027-01-10T12:00:00Z');
const END = new Date('2027-02-09T12:00:00Z');

function setup() {
  const api = new FakeCreemApi({ now: () => NOW });
  api.addSubscription(
    {
      subscriptionId: 'sub_1',
      productId: 'prod_pro_month',
      periodStart: NOW,
      periodEnd: END,
      customerId: 'cust_1',
      reference: 'ref-1',
    },
    { transactionId: 'txn_1', amountCents: 7900 },
  );
  const client = createCreemSubscriptionClient({
    apiBaseUrl: 'https://test-api.creem.io/',
    apiKey: 'secret-key',
    fetchImpl: api.fetch,
  });
  return { api, client };
}

describe('Creem subscription client', () => {
  it('reads a subscription with its last transaction and our reference', async () => {
    const { client } = setup();
    const snapshot = await client.getSubscription('sub_1');
    expect(snapshot).toMatchObject({
      id: 'sub_1',
      status: 'active',
      productId: 'prod_pro_month',
      customerId: 'cust_1',
      requestId: 'ref-1',
      isLive: false,
      lastTransaction: {
        id: 'txn_1',
        amountCents: 7900,
        refundedCents: 0,
        subscriptionId: 'sub_1',
      },
    });
    expect(snapshot?.periodEnd?.toISOString()).toBe(END.toISOString());
  });

  it('answers null for a subscription Creem does not know, and a typed error for anything else', async () => {
    const { client, api } = setup();
    expect(await client.getSubscription('sub_missing')).toBeNull();
    api.failNext('/v1/subscriptions', 500);
    const error = await client.getSubscription('sub_1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CreemApiError);
    expect((error as CreemApiError).status).toBe(500);
  });

  it('refuses an answer for another subscription than the one asked for', async () => {
    const { api } = setup();
    const client = createCreemSubscriptionClient({
      apiBaseUrl: 'https://test-api.creem.io',
      apiKey: 'secret-key',
      fetchImpl: (url, init) =>
        // Whatever is asked, Creem (or whatever answers) returns sub_1.
        api.fetch(url.replace(/subscription_id=[^&]+/, 'subscription_id=sub_1'), init),
    });
    const error = await client.getSubscription('sub_2').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CreemApiError);
    expect((error as CreemApiError).status).toBe(502);
  });

  it('asks fetch to fail on a redirect instead of following it with the API key', async () => {
    const seen: unknown[] = [];
    const client = createCreemSubscriptionClient({
      apiBaseUrl: 'https://test-api.creem.io',
      apiKey: 'secret-key',
      fetchImpl: async (_url, init) => {
        seen.push(init.redirect);
        return new Response('{}', { status: 404 });
      },
    });
    await client.getSubscription('sub_1');
    expect(seen).toEqual(['error']);
  });

  it('never puts the API key in an error', async () => {
    const failing = createCreemSubscriptionClient({
      apiBaseUrl: 'https://test-api.creem.io',
      apiKey: 'secret-key',
      fetchImpl: () => Promise.reject(new Error('connect failed for x-api-key secret-key')),
    });
    const error = (await failing
      .getSubscription('sub_1')
      .catch((caught: unknown) => caught)) as CreemApiError;
    expect(error).toBeInstanceOf(CreemApiError);
    expect(`${error.message} ${error.detail ?? ''}`).not.toContain('secret-key');
  });

  it('always states the cancel mode, and sends plan changes with an explicit update behaviour', async () => {
    const { client, api } = setup();
    await client.cancel('sub_1', 'scheduled');
    await client.resume('sub_1');
    await client.upgrade({
      subscriptionId: 'sub_1',
      productId: 'prod_agency_month',
      updateBehavior: 'proration-none',
    });
    await client.cancel('sub_1', 'immediate');
    expect(api.calls.map((call) => call.body)).toEqual([
      { mode: 'scheduled', onExecute: 'cancel' },
      {},
      { product_id: 'prod_agency_month', update_behavior: 'proration-none' },
      { mode: 'immediate' },
    ]);
  });

  it('lists transactions of one customer and subscriptions of one product', async () => {
    const { client } = setup();
    expect(
      (await client.searchTransactions({ customerId: 'cust_1', page: 1 })).items.map(
        (item) => item.id,
      ),
    ).toEqual(['txn_1']);
    expect((await client.searchTransactions({ customerId: 'cust_other', page: 1 })).items).toEqual(
      [],
    );
    const page = await client.searchSubscriptions({
      productId: 'prod_pro_month',
      page: 1,
      statuses: ['active'],
    });
    expect(page.items.map((item) => item.id)).toEqual(['sub_1']);
    expect(page.nextPage).toBeNull();
  });

  it('refunds one transaction in full and opens a portal for a named customer', async () => {
    const { client, api } = setup();
    expect(await client.refundTransaction('txn_1')).toMatchObject({ status: 'succeeded' });
    expect(api.transactions[0]?.refundedCents).toBe(7900);
    const link = await client.createPortalLink('cust_1');
    expect(link.url).toBe('https://billing.creem.io/portal/cust_1');
    expect(link.expiresAt).not.toBeNull();
  });

  it('refuses a checkout that does not match what we asked for', async () => {
    const { client } = setup();
    const params = {
      productId: 'prod_pro_month',
      units: 1,
      requestId: 'ref-9',
      referenceKey: 'fluxradarSubscriptionRef',
      successUrl: 'https://app.example.test/back',
      customerEmail: null,
      expectedPriceCents: 7900,
      expectedCurrency: 'USD',
      liveMode: false,
    };
    expect((await client.createCheckout(params)).checkoutUrl).toMatch(/^https:/);
    const wrongMode = createCreemSubscriptionClient({
      apiBaseUrl: 'https://test-api.creem.io',
      apiKey: 'k',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            id: 'ch_1',
            checkout_url: 'https://pay.example.test/x',
            status: 'pending',
            mode: 'prod',
            request_id: 'ref-9',
          }),
        ),
    });
    await expect(wrongMode.createCheckout(params)).rejects.toBeInstanceOf(CreemApiError);
  });

  it('reads a subscription from a webhook body too, and rejects what is not one', () => {
    const body = fakeSubscriptionObject({
      subscriptionId: 'sub_2',
      productId: 'prod_x',
      periodStart: NOW,
      periodEnd: END,
      status: 'past_due',
    });
    expect(parseCreemSubscription(body)).toMatchObject({ id: 'sub_2', status: 'past_due' });
    expect(parseCreemSubscription({ nothing: true })).toBeNull();
  });
});
