import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { clearStaleOpenAiOpprefs, OPENAI_OPPREF_RETENTION_DAYS } from '../../data-retention.ts';
import { BackgroundRuns } from '../../http/background-runs.ts';
import { silentLogger, type ApiLogger } from '../../http/logger.ts';
import { createApp } from '../../index.ts';
import { createTestDb, seedReachableSite, type TestDb } from '../../test-utils/test-db.ts';
import { readCreemConfig } from '../creem/config.ts';
import { CREEM_EVENT_TYPES } from '../creem/events.ts';
import { CREEM_SIGNATURE_HEADER } from '../creem/signature.ts';
import {
  TEST_CREEM_SECRET,
  checkoutCompletedObject,
  refundCreatedObject,
  signedCreemDelivery,
} from '../creem/test-payloads.ts';
import type { FetchLike } from '../fetch-like.ts';
import { readOpenAiAdsConfig, type OpenAiAdsConfigResult } from './config.ts';
import { OPENAI_ADS_EVENTS_URL } from './conversion.ts';

// OPENAI-ADS-002: when a ChatGPT ad click becomes a reported order.
//
// The browser hands the click id over with the checkout; the server keeps it on
// the checkout row only while reporting is configured, and the signed Creem
// webhook that grants the purchase reports it to OpenAI exactly once — after
// the webhook has answered, detached from it, so OpenAI failing or hanging
// changes nothing a buyer or Creem sees. Both providers are stubs.

/** Only a live-mode order is reported, so live is the default here. */
type CreemMode = 'live' | 'test';

function creemEnv(mode: CreemMode): NodeJS.ProcessEnv {
  return {
    CREEM_MODE: mode,
    CREEM_STORE_VERIFIED: 'verified',
    CREEM_API_KEY: 'creem-api-key-value',
    CREEM_WEBHOOK_SECRET: TEST_CREEM_SECRET,
    CREEM_PRODUCT_ID_BASIC: 'prod_basic',
    CREEM_PRODUCT_ID_COMPLETE: 'prod_complete',
    FRONTEND_ORIGIN: 'https://fluxradar.net',
  };
}

/** The `mode` Creem stamps on its objects for each environment. */
const CREEM_OBJECT_MODE: Readonly<Record<CreemMode, string>> = { live: 'prod', test: 'test' };

const ADS_KEY = 'oa-conv-key-value';
const ADS_ENV = {
  OPENAI_ADS_PIXEL_ID: 'px_test',
  OPENAI_ADS_CONVERSIONS_API_KEY: ADS_KEY,
  FRONTEND_ORIGIN: 'https://fluxradar.net',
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

const OPPREF = 'opp_AbC-123.x~y=';

interface AdsCall {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: { readonly events: readonly Record<string, unknown>[] };
}

interface Logged {
  readonly level: 'info' | 'warn' | 'error';
  readonly message: string;
  readonly context: Readonly<Record<string, unknown>>;
}

function creemAnswering(mode: CreemMode): FetchLike {
  let opened = 0;
  return () => {
    opened += 1;
    const id = `ch_ads_${opened}`;
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id,
          object: 'checkout',
          status: 'pending',
          checkout_url: `https://www.creem.io/test/checkout/prod_basic/${id}`,
          mode: CREEM_OBJECT_MODE[mode],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
  };
}

/** OpenAI answering with `status`, or never answering at all. */
function openAi(calls: AdsCall[], status: number | 'hang' | 'unreachable' = 200): FetchLike {
  return (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) as AdsCall['body'] });
    if (status === 'unreachable') return Promise.reject(new Error('connect ECONNREFUSED'));
    if (typeof status === 'number' && status >= 400) {
      // An error body that echoes the request, as an API's validation error may.
      const echo = {
        error: {
          code: 'invalid_oppref',
          type: 'invalid_request_error',
          message: `invalid oppref ${OPPREF} for Bearer ${ADS_KEY}`,
        },
      };
      return Promise.resolve(new Response(JSON.stringify(echo), { status }));
    }
    if (status === 'hang') {
      return new Promise((_resolve, reject) => {
        if (init.signal.aborted) reject(init.signal.reason);
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      });
    }
    return Promise.resolve(new Response('{}', { status }));
  };
}

function recordingLogger(): { readonly logger: ApiLogger; readonly lines: Logged[] } {
  const lines: Logged[] = [];
  const record =
    (level: Logged['level']) =>
    (message: string, context?: Readonly<Record<string, unknown>>): void => {
      lines.push({ level, message, context: context ?? {} });
    };
  return { logger: { info: record('info'), warn: record('warn'), error: record('error') }, lines };
}

describe('OPENAI-ADS-002 conversions from the Creem webhook', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function buildApp(
    options: {
      readonly ads?: OpenAiAdsConfigResult;
      readonly adsFetch?: FetchLike;
      readonly runs?: BackgroundRuns;
      readonly logger?: ApiLogger;
      readonly creemMode?: CreemMode;
    } = {},
  ) {
    const creemMode = options.creemMode ?? 'live';
    return createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: options.logger ?? silentLogger,
      creem: readCreemConfig(creemEnv(creemMode)),
      creemFetch: creemAnswering(creemMode),
      optInAiProviders: [],
      openAiAds: options.ads ?? readOpenAiAdsConfig(ADS_ENV),
      ...(options.adsFetch !== undefined ? { openAiAdsFetch: options.adsFetch } : {}),
      ...(options.runs !== undefined ? { conversionRuns: options.runs } : {}),
    });
  }

  async function signIn(app: ReturnType<typeof buildApp>, email: string) {
    const agent = request.agent(app);
    const registered = await agent
      .post('/auth/register')
      .send({ email, password: 'correct-horse-1' });
    expect(registered.status).toBe(201);
    const cookie = registered.headers['set-cookie']?.[0]?.split(';', 1)[0] ?? '';
    const profile = await agent
      .post('/profiles')
      .set('Cookie', cookie)
      .send({ name: 'Fixture Site', domain: `https://${email.split('@')[0]}.example.com` });
    expect(profile.status).toBe(201);
    await seedReachableSite(
      db.prisma,
      registered.body.data.accountId as string,
      profile.body.data.id as string,
    );
    return { agent, cookie, profileId: profile.body.data.id as string };
  }

  async function openCheckout(
    app: ReturnType<typeof buildApp>,
    email: string,
    extra: Readonly<Record<string, unknown>> = {},
  ): Promise<string> {
    const { agent, cookie, profileId } = await signIn(app, email);
    const created = await agent
      .post('/billing/checkout-session')
      .set('Cookie', cookie)
      .send({ siteProfileId: profileId, plan: 'Basic', scope: SCOPE, ...extra });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return created.body.data.reference as string;
  }

  function pay(
    app: ReturnType<typeof buildApp>,
    reference: string,
    eventId: string,
    mode: CreemMode = 'live',
  ) {
    const { rawBody, signature } = signedCreemDelivery({
      id: eventId,
      eventType: CREEM_EVENT_TYPES.checkoutCompleted,
      object: checkoutCompletedObject({
        checkoutId: `ch_${reference}`,
        orderId: `ord_${reference}`,
        reference,
        productId: 'prod_basic',
        amountCents: 3900,
        mode: CREEM_OBJECT_MODE[mode],
      }),
    });
    return request(app)
      .post('/webhooks/creem')
      .set('Content-Type', 'application/json')
      .set(CREEM_SIGNATURE_HEADER, signature)
      .send(rawBody);
  }

  async function storedOppref(reference: string): Promise<string | null> {
    const row = await db.prisma.checkoutSession.findUniqueOrThrow({ where: { reference } });
    return row.openaiOppref;
  }

  it('reports a paid order exactly once, with the expected payload', async () => {
    const calls: AdsCall[] = [];
    const runs = new BackgroundRuns();
    const app = buildApp({ adsFetch: openAi(calls), runs });
    const reference = await openCheckout(app, 'ads-paid@example.com', { openaiOppref: OPPREF });
    expect(await storedOppref(reference)).toBe(OPPREF);

    const paid = await pay(app, reference, 'evt_ads_paid');
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body.data.results[0].outcome).toBe('processed');
    await runs.settled();

    const purchase = await db.prisma.purchase.findFirstOrThrow({
      where: { providerTransactionId: `ord_${reference}` },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${OPENAI_ADS_EVENTS_URL}?pid=px_test`);
    expect(calls[0]?.headers.Authorization).toBe(`Bearer ${ADS_KEY}`);
    expect(calls[0]?.body).toEqual({
      events: [
        {
          id: `fluxradar_checkout_${reference}`,
          type: 'order_created',
          timestamp_ms: purchase.createdAt.getTime(),
          oppref: OPPREF,
          source_url: 'https://fluxradar.net/checkout/return',
          action_source: 'web',
          data: {
            type: 'contents',
            amount: 3900,
            currency: 'USD',
            contents: [{ id: 'Basic', name: 'Basic', content_type: 'plan', quantity: 1 }],
          },
        },
      ],
    });
    // Reported, so no longer kept.
    expect(await storedOppref(reference)).toBeNull();

    // Creem redelivers the same order under a new event id: nothing new is
    // confirmed, so nothing new is reported.
    const again = await pay(app, reference, 'evt_ads_paid_again');
    expect(again.status).toBe(200);
    expect(again.body.data.results[0].outcome).toBe('deduplicated');
    await runs.settled();
    expect(calls).toHaveLength(1);
  });

  // A refund delivered before its order is applied in the transaction that
  // records the order: the purchase is processed but grants no scan, and an
  // order already being refunded is not revenue an ad should be credited with.
  it('reports nothing for an order a pending refund already took back', async () => {
    const calls: AdsCall[] = [];
    const runs = new BackgroundRuns();
    const app = buildApp({ adsFetch: openAi(calls), runs });
    const reference = await openCheckout(app, 'ads-refunded@example.com', {
      openaiOppref: OPPREF,
    });
    const orderId = `ord_${reference}`;
    const refundObject = refundCreatedObject(orderId, 3900);
    const refund = signedCreemDelivery({
      id: 'evt_ads_refund_first',
      eventType: CREEM_EVENT_TYPES.refundCreated,
      object: {
        ...refundObject,
        mode: CREEM_OBJECT_MODE.live,
        transaction: {
          ...(refundObject.transaction as Record<string, unknown>),
          mode: CREEM_OBJECT_MODE.live,
        },
        order: { ...(refundObject.order as Record<string, unknown>), mode: CREEM_OBJECT_MODE.live },
      },
    });
    const pending = await request(app)
      .post('/webhooks/creem')
      .set('Content-Type', 'application/json')
      .set(CREEM_SIGNATURE_HEADER, refund.signature)
      .send(refund.rawBody);
    expect(pending.status, JSON.stringify(pending.body)).toBe(202);

    const paid = await pay(app, reference, 'evt_ads_refunded_paid');
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect(paid.body.data.results[0]).toMatchObject({ outcome: 'processed', scanId: null });
    await runs.settled();
    expect(calls).toHaveLength(0);
  });

  it('reports nothing for a checkout that carried no click id', async () => {
    const calls: AdsCall[] = [];
    const runs = new BackgroundRuns();
    const app = buildApp({ adsFetch: openAi(calls), runs });
    const reference = await openCheckout(app, 'ads-organic@example.com');

    expect((await pay(app, reference, 'evt_ads_organic')).status).toBe(200);
    await runs.settled();
    expect(calls).toHaveLength(0);
  });

  it('neither keeps nor reports a click id while reporting is not configured', async () => {
    const calls: AdsCall[] = [];
    const runs = new BackgroundRuns();
    const app = buildApp({
      ads: readOpenAiAdsConfig({ FRONTEND_ORIGIN: 'https://fluxradar.net' }),
      adsFetch: openAi(calls),
      runs,
    });
    const reference = await openCheckout(app, 'ads-off@example.com', { openaiOppref: OPPREF });
    expect(await storedOppref(reference)).toBeNull();

    expect((await pay(app, reference, 'evt_ads_off')).status).toBe(200);
    await runs.settled();
    expect(calls).toHaveLength(0);
  });

  // A malformed click id is measurement gone wrong, not a bad order: the
  // checkout opens as if none had been sent, and nothing is kept.
  it('drops a malformed click id and still opens the checkout', async () => {
    const app = buildApp({ adsFetch: openAi([]) });
    const { agent, cookie, profileId } = await signIn(app, 'ads-bad@example.com');
    for (const openaiOppref of ['has space', 'é', 'a'.repeat(513), '', ['opp_1', 'opp_2'], 42]) {
      const opened = await agent
        .post('/billing/checkout-session')
        .set('Cookie', cookie)
        .send({ siteProfileId: profileId, plan: 'Basic', scope: SCOPE, openaiOppref });
      expect(opened.status, JSON.stringify([openaiOppref, opened.body])).toBe(201);
      expect(await storedOppref(opened.body.data.reference as string)).toBeNull();
    }
  });

  it('accepts any printable click id, exactly as sent', async () => {
    const app = buildApp({ adsFetch: openAi([]) });
    const opaque = 'a+b/c=d%e"f\\g<h>{i}';
    const reference = await openCheckout(app, 'ads-opaque@example.com', { openaiOppref: opaque });
    expect(await storedOppref(reference)).toBe(opaque);
  });

  // A Creem test-mode order is paid with a test card: reporting it would credit
  // an ad with revenue that never happened.
  it('reports nothing for a test-mode order, and keeps no click id for it', async () => {
    const calls: AdsCall[] = [];
    const runs = new BackgroundRuns();
    const app = buildApp({ adsFetch: openAi(calls), runs, creemMode: 'test' });
    const reference = await openCheckout(app, 'ads-test-mode@example.com', {
      openaiOppref: OPPREF,
    });
    expect(await storedOppref(reference)).toBe(OPPREF);

    const paid = await pay(app, reference, 'evt_ads_test_mode', 'test');
    expect(paid.body.data.results[0].outcome).toBe('processed');
    await runs.settled();
    expect(calls).toHaveLength(0);
    expect(await storedOppref(reference)).toBeNull();
  });

  // The click id is measurement, not what the buyer pays for: a retry of the
  // same draft whose consent changed in between is the same checkout.
  it('replays a retried draft whether or not the retry carries the click id', async () => {
    const app = buildApp({ adsFetch: openAi([]) });
    const { agent, cookie, profileId } = await signIn(app, 'ads-retry@example.com');
    const key = 'a'.repeat(32);
    const draft = { siteProfileId: profileId, plan: 'Basic', scope: SCOPE };

    const first = await agent
      .post('/billing/checkout-session')
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send({ ...draft, openaiOppref: OPPREF });
    const retry = await agent
      .post('/billing/checkout-session')
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(draft);

    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(retry.body.data.reference).toBe(first.body.data.reference);
    expect(await db.prisma.checkoutSession.count()).toBe(1);
    expect(await storedOppref(first.body.data.reference as string)).toBe(OPPREF);
  });

  it.each(['refused', 'hang', 'unreachable'] as const)(
    'answers the webhook and queues the scan the same when OpenAI is %s',
    async (failure) => {
      const calls: AdsCall[] = [];
      const runs = new BackgroundRuns();
      const { logger, lines } = recordingLogger();
      const app = buildApp({
        adsFetch: openAi(calls, failure === 'refused' ? 500 : failure),
        runs,
        logger,
      });
      const reference = await openCheckout(app, `ads-${failure}@example.com`, {
        openaiOppref: OPPREF,
      });

      // A hanging OpenAI must not hold the webhook: it answers before the
      // report has settled, and the report is cut short by its own runs.
      const paid = await pay(app, reference, `evt_ads_${failure}`);
      expect(paid.status, JSON.stringify(paid.body)).toBe(200);
      expect(paid.body.data.results[0]).toMatchObject({ outcome: 'processed', reason: null });
      expect(paid.body.data.results[0].scanId).toEqual(expect.any(String));
      if (failure === 'hang') await runs.stop();
      else await runs.settled();

      expect(calls).toHaveLength(1);
      const scan = await db.prisma.scan.findUniqueOrThrow({
        where: { id: paid.body.data.results[0].scanId as string },
      });
      expect(scan.plan).toBe('Basic');
      const warned = lines.find((line) => line.message === 'openai ads conversion not sent');
      expect(warned?.level).toBe('warn');
      expect(warned?.context).toMatchObject({ reference });
      expect(warned?.context.status).toBe(failure === 'refused' ? 500 : null);
      if (failure === 'refused') {
        // The kind of error is kept; the message that echoed the request is not.
        expect(warned?.context.reason).toBe(
          'OpenAI refused the event (HTTP 500): invalid_oppref: invalid_request_error',
        );
      }
      // The id is spent either way: there is no retry for it to be kept for.
      expect(await storedOppref(reference)).toBeNull();
      expect(JSON.stringify(lines)).not.toContain(ADS_KEY);
      expect(JSON.stringify(lines)).not.toContain(OPPREF);
    },
  );

  it('clears a click id the retention sweep finds older than 30 days', async () => {
    const app = buildApp({ adsFetch: openAi([]) });
    const stale = await openCheckout(app, 'ads-stale@example.com', { openaiOppref: OPPREF });
    const fresh = await openCheckout(app, 'ads-fresh@example.com', { openaiOppref: OPPREF });
    const dayMs = 24 * 60 * 60 * 1000;
    await db.prisma.checkoutSession.update({
      where: { reference: stale },
      data: { createdAt: new Date(Date.now() - (OPENAI_OPPREF_RETENTION_DAYS + 1) * dayMs) },
    });

    expect(await clearStaleOpenAiOpprefs(db.prisma, new Date())).toBe(1);
    expect(await storedOppref(stale)).toBeNull();
    expect(await storedOppref(fresh)).toBe(OPPREF);
  });
});
