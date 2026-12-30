import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MockMailer } from '../email/mailer.ts';
import { createApp } from '../index.ts';
import { errorHandler } from '../http/error-handler.ts';
import { silentLogger } from '../http/logger.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { EMAIL_TOKEN_TTL_MS } from './email-tokens.ts';
import { LoginRateLimiter } from './rate-limit.ts';
import { authRouter } from './routes.ts';
import { SESSION_COOKIE_NAME } from './sessions.ts';

// The two ways into an account without a password: a mailed sign-in link, and
// Google attaching itself to a guest account. Both prove the address, and the
// first proof is where whoever typed that address into the guest form loses
// any session they still hold.

const NOW = new Date('2026-12-07T12:00:00.000Z');
const ORIGIN = 'http://localhost:5174';

function cookieOf(response: request.Response): string {
  const cookie = response.headers['set-cookie']?.[0]?.split(';', 1)[0];
  if (cookie === undefined) throw new Error('response set no session cookie');
  return cookie;
}

describe('sign-in links', () => {
  let db: TestDb;
  let clock: Date;
  let mailer: MockMailer;

  beforeEach(async () => {
    db = await createTestDb();
    clock = NOW;
    mailer = new MockMailer();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function makeApp() {
    return createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      now: () => clock,
      mailer,
    });
  }

  async function mailedToken(app: express.Express, email: string): Promise<string> {
    const before = mailer.messages.length;
    const response = await request(app).post('/auth/sign-in-link/request').send({ email });
    expect(response.status).toBe(202);
    await vi.waitFor(() => expect(mailer.messages.length).toBe(before + 1));
    const message = mailer.messages[before];
    expect(message?.to).toBe(email.toLowerCase());
    const token = /sign_in_token=([^\s]+)/.exec(message?.text ?? '')?.[1];
    if (token === undefined) throw new Error('sign-in email carried no token');
    return decodeURIComponent(token);
  }

  it('signs a guest in once with the mailed link and marks the address proven', async () => {
    const app = makeApp();
    await request(app).post('/auth/guest').send({ email: 'buyer@example.com' });
    const token = await mailedToken(app, 'Buyer@Example.com');

    const signedIn = await request(app).post('/auth/sign-in-link/consume').send({ token });

    expect(signedIn.status).toBe(200);
    expect(signedIn.body.data).toMatchObject({ email: 'buyer@example.com', emailVerified: true });
    expect(String(signedIn.headers['set-cookie'])).toMatch(/Expires=/);
    const me = await request(app).get('/auth/me').set('Cookie', cookieOf(signedIn));
    expect(me.status).toBe(200);

    const replay = await request(app).post('/auth/sign-in-link/consume').send({ token });
    expect(replay.status).toBe(409);
    expect(replay.body.error.code).toBe('SIGN_IN_LINK_INVALID');
    expect(replay.headers['set-cookie']).toBeUndefined();
  });

  it('answers an unknown address exactly like a known one and mails nothing', async () => {
    const app = makeApp();
    await request(app).post('/auth/guest').send({ email: 'known@example.com' });

    const known = await request(app)
      .post('/auth/sign-in-link/request')
      .send({ email: 'known@example.com' });
    const unknown = await request(app)
      .post('/auth/sign-in-link/request')
      .send({ email: 'nobody@example.com' });

    expect(unknown.status).toBe(202);
    expect(unknown.body).toEqual(known.body);
    await vi.waitFor(() => expect(mailer.messages).toHaveLength(1));
    expect(mailer.messages[0]?.to).toBe('known@example.com');
  });

  it('ends the sessions opened before the first proof, and only then', async () => {
    const app = makeApp();
    const guest = await request(app).post('/auth/guest').send({ email: 'owner@example.com' });
    const typedByAnyone = cookieOf(guest);

    const first = await request(app)
      .post('/auth/sign-in-link/consume')
      .send({ token: await mailedToken(app, 'owner@example.com') });
    const owner = cookieOf(first);

    expect((await request(app).get('/auth/me').set('Cookie', typedByAnyone)).status).toBe(401);
    expect((await request(app).get('/auth/me').set('Cookie', owner)).status).toBe(200);

    const second = await request(app)
      .post('/auth/sign-in-link/consume')
      .send({ token: await mailedToken(app, 'owner@example.com') });
    expect(second.status).toBe(200);
    // The address was already proven: another device signing in ends nothing.
    expect((await request(app).get('/auth/me').set('Cookie', owner)).status).toBe(200);
  });

  it('refuses a link past its hour', async () => {
    const app = makeApp();
    await request(app).post('/auth/guest').send({ email: 'late@example.com' });
    const token = await mailedToken(app, 'late@example.com');

    clock = new Date(NOW.getTime() + EMAIL_TOKEN_TTL_MS.sign_in + 1);
    const late = await request(app).post('/auth/sign-in-link/consume').send({ token });

    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('SIGN_IN_LINK_INVALID');
  });

  it('does not take a password-reset link as a sign-in link', async () => {
    const app = makeApp();
    await request(app)
      .post('/auth/register')
      .send({ email: 'mixed@example.com', password: 'correct-horse-1' });
    await request(app).post('/auth/password-reset/request').send({ email: 'mixed@example.com' });
    await vi.waitFor(() =>
      expect(mailer.messages.some((message) => message.text.includes('reset_token='))).toBe(true),
    );
    const resetMessage = mailer.messages.find((message) => message.text.includes('reset_token='));
    const resetToken = /reset_token=([^\s]+)/.exec(resetMessage?.text ?? '')?.[1] ?? '';

    const response = await request(app)
      .post('/auth/sign-in-link/consume')
      .send({ token: decodeURIComponent(resetToken) });

    expect(response.status).toBe(409);
  });
});

describe('Google sign-in into a guest account', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
    vi.stubEnv('GOOGLE_LOGIN_CLIENT_ID', 'test.apps.googleusercontent.com');
    vi.stubEnv('GOOGLE_LOGIN_CLIENT_SECRET', 'test-only');
    vi.stubEnv('GOOGLE_LOGIN_REDIRECT_URI', 'http://localhost:3310/auth/google/callback');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await db.cleanup();
  });

  function makeApp(email: string) {
    const app = express();
    app.use(express.json());
    app.use(
      authRouter({
        prisma: db.prisma,
        loginRateLimiter: new LoginRateLimiter(),
        now: () => NOW,
        internalFreeEmails: new Set(),
        adminEmails: new Set(),
        frontendOrigin: ORIGIN,
        mailer: new MockMailer(),
        googleProvider: {
          authorizationUrl: (state: string) =>
            `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
          exchange: async () => ({ subject: 'google-subject-1', email }),
        },
      }),
    );
    app.use(errorHandler(silentLogger));
    return app;
  }

  async function signInWithGoogle(app: express.Express): Promise<request.Response> {
    const browser = request.agent(app);
    const started = await browser.post('/auth/google/start').set('Origin', ORIGIN).send({});
    const state = new URL(started.body.data.url as string).searchParams.get('state');
    return browser.get('/auth/google/callback').query({ state, code: 'code' });
  }

  it('attaches Google to a guest and ends the sessions opened before it', async () => {
    const app = makeApp('guest@gmail.com');
    const guest = await request(app).post('/auth/guest').send({ email: 'guest@gmail.com' });
    const typedByAnyone = cookieOf(guest);

    const result = await signInWithGoogle(app);

    expect(result.status).toBe(303);
    expect(result.headers.location).toBe(`${ORIGIN}/profiles?google_auth=success`);
    const owner = (result.headers['set-cookie'] as unknown as string[])
      .map((cookie) => cookie.split(';', 1)[0] ?? '')
      .find((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`));
    if (owner === undefined) throw new Error('Google sign-in set no session cookie');
    expect((await request(app).get('/auth/me').set('Cookie', owner)).status).toBe(200);
    expect((await request(app).get('/auth/me').set('Cookie', typedByAnyone)).status).toBe(401);
    const account = await db.prisma.account.findUniqueOrThrow({
      where: { email: 'guest@gmail.com' },
    });
    expect(account.googleSubject).toBe('google-subject-1');
    expect(account.emailVerifiedAt).toEqual(NOW);
    expect(await db.prisma.account.count()).toBe(1);
  });

  it('still refuses an account that has a password of its own', async () => {
    const app = makeApp('owner@gmail.com');
    await request(app)
      .post('/auth/register')
      .send({ email: 'owner@gmail.com', password: 'correct-horse-1' });

    const result = await signInWithGoogle(app);

    expect(result.headers.location).toBe(`${ORIGIN}/profiles?google_auth_error=email_exists`);
    const account = await db.prisma.account.findUniqueOrThrow({
      where: { email: 'owner@gmail.com' },
    });
    expect(account.googleSubject).toBeNull();
  });
});
