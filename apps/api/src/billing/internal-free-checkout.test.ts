import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LoginRateLimiter } from '../auth/rate-limit.ts';
import { authRouter } from '../auth/routes.ts';
import { SESSION_COOKIE_NAME } from '../auth/sessions.ts';
import { MockMailer } from '../email/mailer.ts';
import { createApp } from '../index.ts';
import { errorHandler } from '../http/error-handler.ts';
import { silentLogger } from '../http/logger.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';

// Who may run a paid plan without paying.
//
// Since D-229 `POST /billing/internal-checkout` is the only way to a Basic/Complete
// scan that does not go through a signed Creem order, and the one thing in
// front of it is the FLUXRADAR_INTERNAL_FREE_EMAILS allowlist. An account the
// allowlist does not name must be refused and leave nothing behind — no scan,
// no purchase, no entitlement — whatever NODE_ENV says: the rule it replaced was
// a NODE_ENV check, which a deployment that never set the variable got wrong.

const INTERNAL_EMAIL = 'internal@fluxradar.test';
const OUTSIDER_EMAIL = 'buyer@example.com';
const FRONTEND_ORIGIN = 'http://localhost:5174';

describe('internal free checkout access', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await db.cleanup();
  });

  function appWith(internalFreeEmails?: ReadonlySet<string>, mailer?: MockMailer) {
    return createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      ...(mailer === undefined ? {} : { mailer }),
      ...(internalFreeEmails === undefined ? {} : { internalFreeEmails }),
    });
  }

  // Set by hand: a production session cookie is Secure, and supertest speaks http.
  function sessionCookie(response: request.Response): string {
    return response.headers['set-cookie']?.[0]?.split(';', 1)[0] ?? '';
  }

  async function register(agent: ReturnType<typeof request.agent>, email: string) {
    const registered = await agent
      .post('/auth/register')
      .send({ email, password: 'correct-horse-1' });
    expect(registered.status).toBe(201);
    return registered;
  }

  async function confirmEmail(email: string) {
    await db.prisma.account.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
  }

  async function checkoutAs(
    agent: ReturnType<typeof request.agent>,
    cookie: string,
    aiLanguage?: unknown,
  ) {
    const profile = await agent
      .post('/profiles')
      .set('Cookie', cookie)
      .send({ name: 'Fixture Site', domain: 'https://buyer.example.com' });
    expect(profile.status).toBe(201);
    return agent
      .post('/billing/internal-checkout')
      .set('Cookie', cookie)
      .send({
        siteProfileId: profile.body.data.id,
        plan: 'Complete',
        ...(aiLanguage === undefined ? {} : { aiLanguage }),
        scope: { includeSubdomains: false, maxPages: 15 },
      });
  }

  /** A password account whose address is confirmed, unless the test says not. */
  async function internalCheckout(
    email: string,
    internalFreeEmails?: ReadonlySet<string>,
    aiLanguage?: unknown,
    { isConfirmed = true }: { readonly isConfirmed?: boolean } = {},
  ) {
    const agent = request.agent(appWith(internalFreeEmails));
    const registered = await register(agent, email);
    if (isConfirmed) await confirmEmail(email);
    return checkoutAs(agent, sessionCookie(registered), aiLanguage);
  }

  it.each(['en', 'uk', 'ru'] as const)(
    'captures internal checkout GEO language %s',
    async (aiLanguage) => {
      const response = await internalCheckout(
        INTERNAL_EMAIL,
        new Set([INTERNAL_EMAIL]),
        aiLanguage,
      );
      expect(response.status).toBe(201);
      const scan = await db.prisma.scan.findUniqueOrThrow({
        where: { id: response.body.data.scanId as string },
      });
      expect(JSON.parse(scan.executionConfigJson ?? '{}')).toMatchObject({ aiLanguage });
    },
  );
  it.each(['RU', 'uk-UA', null, 5])(
    'rejects invalid AI language %o without creating a scan',
    async (value) => {
      expect(
        (await internalCheckout(INTERNAL_EMAIL, new Set([INTERNAL_EMAIL]), value)).status,
      ).toBe(400);
      expect(await db.prisma.scan.count()).toBe(0);
    },
  );

  /** Signs in through the real Google routes, with only Google itself faked. */
  async function googleSessionCookie(email: string): Promise<string> {
    vi.stubEnv('GOOGLE_LOGIN_CLIENT_ID', 'test.apps.googleusercontent.com');
    vi.stubEnv('GOOGLE_LOGIN_CLIENT_SECRET', 'test-only');
    vi.stubEnv('GOOGLE_LOGIN_REDIRECT_URI', 'http://localhost:3310/auth/google/callback');
    const app = express();
    app.use(express.json());
    app.use(
      authRouter({
        prisma: db.prisma,
        loginRateLimiter: new LoginRateLimiter(),
        now: () => new Date(),
        internalFreeEmails: new Set(),
        adminEmails: new Set(),
        frontendOrigin: FRONTEND_ORIGIN,
        googleProvider: {
          authorizationUrl: (state: string) =>
            `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
          exchange: async () => ({ subject: 'google-subject-1', email }),
        },
      }),
    );
    app.use(errorHandler(silentLogger));
    const browser = request.agent(app);
    const started = await browser
      .post('/auth/google/start')
      .set('Origin', FRONTEND_ORIGIN)
      .send({});
    expect({ status: started.status, error: started.body.error }).toEqual({
      status: 200,
      error: null,
    });
    const state = new URL(started.body.data.url as string).searchParams.get('state');
    const result = await browser.get('/auth/google/callback').query({ state, code: 'code' });
    // A refused sign-in redirects with its reason in the address.
    expect({ status: result.status, location: result.headers['location'] }).toEqual({
      status: 303,
      location: `${FRONTEND_ORIGIN}/profiles?google_auth=success`,
    });
    const cookies = (result.headers['set-cookie'] ?? []) as unknown as string[];
    const session = cookies.find((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`));
    if (session === undefined) throw new Error('Google sign-in set no session cookie');
    return session.split(';', 1)[0] ?? '';
  }

  async function paidRecords() {
    return {
      scans: await db.prisma.scan.count(),
      purchases: await db.prisma.purchase.count(),
      entitlements: await db.prisma.entitlement.count(),
    };
  }

  it.each(['production', 'development', 'test'])(
    'refuses an account the allowlist does not name, with NODE_ENV=%s',
    async (nodeEnv) => {
      vi.stubEnv('NODE_ENV', nodeEnv);

      const response = await internalCheckout(OUTSIDER_EMAIL, new Set([INTERNAL_EMAIL]));

      expect(response.status).toBe(402);
      expect(response.body.error.code).toBe('PAYMENT_REQUIRED');
      expect(await paidRecords()).toEqual({ scans: 0, purchases: 0, entitlements: 0 });
    },
  );

  async function expectRefused(response: request.Response) {
    expect(response.status).toBe(402);
    expect(response.body.error.code).toBe('PAYMENT_REQUIRED');
    expect(await paidRecords()).toEqual({ scans: 0, purchases: 0, entitlements: 0 });
  }

  async function internalFreeAccessOf(agent: ReturnType<typeof request.agent>, cookie: string) {
    const me = await agent.get('/auth/me').set('Cookie', cookie);
    return me.body.data.internalFreeAccess as boolean;
  }

  it('refuses a listed password account until its address is confirmed', async () => {
    const agent = request.agent(appWith(new Set([INTERNAL_EMAIL])));
    const registered = await register(agent, INTERNAL_EMAIL);
    const cookie = sessionCookie(registered);

    expect(registered.body.data.internalFreeAccess).toBe(false);
    expect(await internalFreeAccessOf(agent, cookie)).toBe(false);
    await expectRefused(await checkoutAs(agent, cookie));
  });

  it('refuses a guest account that carries a listed address', async () => {
    const agent = request.agent(appWith(new Set([INTERNAL_EMAIL])));
    const guest = await agent.post('/auth/guest').send({ email: INTERNAL_EMAIL });
    expect(guest.status).toBe(201);
    const cookie = sessionCookie(guest);

    expect(guest.body.data.internalFreeAccess).toBe(false);
    expect(await internalFreeAccessOf(agent, cookie)).toBe(false);
    await expectRefused(await checkoutAs(agent, cookie));
  });

  it('reports and grants access once the address is confirmed', async () => {
    const agent = request.agent(appWith(new Set([INTERNAL_EMAIL])));
    const cookie = sessionCookie(await register(agent, INTERNAL_EMAIL));
    await confirmEmail(INTERNAL_EMAIL);

    expect(await internalFreeAccessOf(agent, cookie)).toBe(true);
    expect((await checkoutAs(agent, cookie)).status).toBe(201);
  });

  function mailedToken(mailer: MockMailer, parameter: 'verify_email' | 'reset_token') {
    const pattern = new RegExp(`${parameter}=([^\\s&]+)`);
    return vi.waitFor(() => {
      const token = mailer.messages
        .map((message) => pattern.exec(message.text)?.[1])
        .find((found) => found !== undefined);
      if (token === undefined) throw new Error(`no ${parameter} link was mailed`);
      return decodeURIComponent(token);
    });
  }

  it('grants access after the verification link and a new password', async () => {
    const mailer = new MockMailer();
    const agent = request.agent(appWith(new Set([INTERNAL_EMAIL]), mailer));
    await register(agent, INTERNAL_EMAIL);
    const verification = await mailedToken(mailer, 'verify_email');
    await agent.get('/auth/verify-email').query({ token: verification }).expect(200);

    await agent.post('/auth/password-reset/request').send({ email: INTERNAL_EMAIL }).expect(202);
    const reset = await mailedToken(mailer, 'reset_token');
    const password = 'new-correct-horse-2';
    await agent.post('/auth/password-reset/confirm').send({ token: reset, password }).expect(200);
    const signedIn = await agent.post('/auth/login').send({ email: INTERNAL_EMAIL, password });
    expect(signedIn.status).toBe(200);
    const cookie = sessionCookie(signedIn);

    expect(await internalFreeAccessOf(agent, cookie)).toBe(true);
    expect((await checkoutAs(agent, cookie)).status).toBe(201);
  });

  it('grants access to a listed account registered through Google', async () => {
    const cookie = await googleSessionCookie(INTERNAL_EMAIL);
    const agent = request.agent(appWith(new Set([INTERNAL_EMAIL])));

    expect(await internalFreeAccessOf(agent, cookie)).toBe(true);
    expect((await checkoutAs(agent, cookie)).status).toBe(201);
  });

  it('refuses a confirmed account the allowlist does not name', async () => {
    const response = await internalCheckout(OUTSIDER_EMAIL, new Set([INTERNAL_EMAIL]));

    await expectRefused(response);
  });

  // Fails closed: a deployment that never set the variable has no internal account.
  it('refuses every account when the allowlist is unset', async () => {
    vi.stubEnv('FLUXRADAR_INTERNAL_FREE_EMAILS', undefined);

    const response = await internalCheckout(INTERNAL_EMAIL);

    expect(response.status).toBe(402);
    expect(await paidRecords()).toEqual({ scans: 0, purchases: 0, entitlements: 0 });
  });

  // The control: the refusals above are the allowlist's, not a broken fixture's.
  it('runs the plan for the named account, still without a purchase', async () => {
    vi.stubEnv('NODE_ENV', 'production');

    const response = await internalCheckout(INTERNAL_EMAIL, new Set([INTERNAL_EMAIL]));

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({ billing: 'internal-free', plan: 'Complete' });
    expect(await paidRecords()).toEqual({ scans: 1, purchases: 0, entitlements: 0 });
  });
});
