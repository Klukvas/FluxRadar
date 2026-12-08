import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MockMailer, type EmailMessage, type Mailer } from '../email/mailer.ts';
import { BackgroundRuns } from '../http/background-runs.ts';
import { silentLogger } from '../http/logger.ts';
import { createApp } from '../index.ts';
import { createTestDb, seedReachableSite, type TestDb } from '../test-utils/test-db.ts';
import { readCreemConfig } from './creem/config.ts';
import { CREEM_EVENT_TYPES } from './creem/events.ts';
import { CREEM_SIGNATURE_HEADER } from './creem/signature.ts';
import {
  TEST_CREEM_SECRET,
  checkoutCompletedObject,
  signedCreemDelivery,
} from './creem/test-payloads.ts';
import type { FetchLike } from './fetch-like.ts';
import { readOpenAiAdsConfig } from './openai-ads/config.ts';
import { PURCHASE_ACCESS_LINK_TTL_MS } from './purchase-access.ts';

// The email a buyer gets after the signed Creem webhook grants their purchase:
// a sign-in link straight to the report, for every buyer, guests included. It
// is sent once per purchase, after the webhook has answered, and a mail
// provider failing costs that email and nothing else.

const ORIGIN = 'https://fluxradar.net';
const NOW = new Date('2026-12-08T10:00:00.000Z');

const CREEM_ENV = {
  CREEM_MODE: 'live',
  CREEM_STORE_VERIFIED: 'verified',
  CREEM_API_KEY: 'creem-api-key-value',
  CREEM_WEBHOOK_SECRET: TEST_CREEM_SECRET,
  CREEM_PRODUCT_ID_BASIC: 'prod_basic',
  CREEM_PRODUCT_ID_COMPLETE: 'prod_complete',
  FRONTEND_ORIGIN: ORIGIN,
} satisfies NodeJS.ProcessEnv;

const SCOPE = {
  includeSubdomains: false,
  maxPages: 25,
  maxDepth: 3,
  queryPolicy: 'ignore',
  respectRobots: true,
  robotsOverrideConfirmed: false,
  userAgent: 'desktop',
};

const creemAnswering: FetchLike = (() => {
  let opened = 0;
  return () => {
    opened += 1;
    const id = `ch_access_${opened}`;
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id,
          object: 'checkout',
          status: 'pending',
          checkout_url: `https://www.creem.io/checkout/prod_basic/${id}`,
          mode: 'prod',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
  };
})();

const failingMailer: Mailer = {
  configured: true,
  send: () => Promise.reject(new Error('resend unreachable')),
};

function purchaseEmails(mailer: MockMailer): EmailMessage[] {
  return mailer.messages.filter((message) => message.subject.startsWith('Your FluxRadar report'));
}

describe('purchase access email', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function buildApp(mailer: Mailer, runs: BackgroundRuns) {
    return createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      now: () => NOW,
      mailer,
      corsOrigin: ORIGIN,
      creem: readCreemConfig(CREEM_ENV),
      creemFetch: creemAnswering,
      optInAiProviders: [],
      openAiAds: readOpenAiAdsConfig({}),
      conversionRuns: runs,
    });
  }

  /** A guest who opens a Basic checkout: the path the express form will take. */
  async function guestCheckout(app: ReturnType<typeof buildApp>, email: string) {
    const guest = await request(app).post('/auth/guest').send({ email });
    expect(guest.status).toBe(201);
    const cookie = guest.headers['set-cookie']?.[0]?.split(';', 1)[0] ?? '';
    const profile = await request(app)
      .post('/profiles')
      .set('Cookie', cookie)
      .send({ name: 'Guest Site', domain: 'https://guest-shop.example.com' });
    expect(profile.status, JSON.stringify(profile.body)).toBe(201);
    await seedReachableSite(
      db.prisma,
      guest.body.data.accountId as string,
      profile.body.data.id as string,
    );
    const checkout = await request(app)
      .post('/billing/checkout-session')
      .set('Cookie', cookie)
      .send({ siteProfileId: profile.body.data.id, plan: 'Basic', scope: SCOPE });
    expect(checkout.status, JSON.stringify(checkout.body)).toBe(201);
    return { cookie, reference: checkout.body.data.reference as string };
  }

  function pay(app: ReturnType<typeof buildApp>, reference: string, eventId: string) {
    const { rawBody, signature } = signedCreemDelivery({
      id: eventId,
      eventType: CREEM_EVENT_TYPES.checkoutCompleted,
      object: checkoutCompletedObject({
        checkoutId: `ch_${reference}`,
        orderId: `ord_${reference}`,
        reference,
        productId: 'prod_basic',
        amountCents: 3900,
        mode: 'prod',
      }),
    });
    return request(app)
      .post('/webhooks/creem')
      .set('Content-Type', 'application/json')
      .set(CREEM_SIGNATURE_HEADER, signature)
      .send(rawBody);
  }

  it('mails a guest buyer a day-long sign-in link to the report they paid for', async () => {
    const mailer = new MockMailer();
    const runs = new BackgroundRuns();
    const app = buildApp(mailer, runs);
    const { reference } = await guestCheckout(app, 'guest-buyer@example.com');

    const paid = await pay(app, reference, 'evt_access_paid');
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    await runs.settled();

    const scan = await db.prisma.scan.findFirstOrThrow({
      where: { account: { email: 'guest-buyer@example.com' } },
    });
    const emails = purchaseEmails(mailer);
    expect(emails).toHaveLength(1);
    expect(emails[0]?.to).toBe('guest-buyer@example.com');
    expect(emails[0]?.subject).toBe('Your FluxRadar report for guest-shop.example.com');
    const link = /(https:\/\/\S+sign_in_token=\S+)/.exec(emails[0]?.text ?? '')?.[1];
    if (link === undefined) throw new Error('purchase email carried no sign-in link');
    const url = new URL(link);
    expect(`${url.origin}${url.pathname}`).toBe(`${ORIGIN}/scans/${scan.id}`);

    const token = await db.prisma.emailToken.findFirstOrThrow({ where: { kind: 'sign_in' } });
    expect(token.expiresAt.getTime() - NOW.getTime()).toBe(PURCHASE_ACCESS_LINK_TTL_MS);
    const signedIn = await request(app)
      .post('/auth/sign-in-link/consume')
      .send({ token: url.searchParams.get('sign_in_token') });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.data).toMatchObject({
      email: 'guest-buyer@example.com',
      emailVerified: true,
    });
  });

  it('mails one purchase once, however many times Creem confirms it', async () => {
    const mailer = new MockMailer();
    const runs = new BackgroundRuns();
    const app = buildApp(mailer, runs);
    const { reference } = await guestCheckout(app, 'once@example.com');

    await pay(app, reference, 'evt_access_once');
    await pay(app, reference, 'evt_access_once');
    await pay(app, reference, 'evt_access_again');
    await runs.settled();

    expect(purchaseEmails(mailer)).toHaveLength(1);
    expect(await db.prisma.emailNotification.count()).toBe(1);
  });

  it('keeps the purchase and its scan when the mail provider fails', async () => {
    const runs = new BackgroundRuns();
    const app = buildApp(failingMailer, runs);
    const { reference } = await guestCheckout(app, 'unlucky@example.com');

    const paid = await pay(app, reference, 'evt_access_unlucky');
    await runs.settled();

    expect(paid.status).toBe(200);
    expect(paid.body.data.results[0].outcome).toBe('processed');
    expect(await db.prisma.scan.count()).toBe(1);
    const notification = await db.prisma.emailNotification.findFirstOrThrow();
    expect(notification).toMatchObject({
      eventKey: expect.stringMatching(/^purchase-access:/),
      kind: 'purchase_access',
      status: 'failed',
      lastError: 'provider-error',
    });
  });
});
