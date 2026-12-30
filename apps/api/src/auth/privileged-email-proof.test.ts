import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MockMailer } from '../email/mailer.ts';
import { silentLogger } from '../http/logger.ts';
import { createApp } from '../index.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';

// The first confirmation of an address. One on the internal-access or admin
// list starts over: whatever signed in before the confirmation no longer does,
// and the mailbox is the way back. Every other account keeps what it had.

const INTERNAL_EMAIL = 'internal@fluxradar.test';
const ADMIN_EMAIL = 'owner@fluxradar.test';
const OUTSIDER_EMAIL = 'buyer@example.com';
const PASSWORD = 'correct-horse-1';

describe('first email confirmation', () => {
  let db: TestDb;
  let mailer: MockMailer;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    db = await createTestDb();
    mailer = new MockMailer();
    app = createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      mailer,
      internalFreeEmails: new Set([INTERNAL_EMAIL]),
      adminEmails: new Set([ADMIN_EMAIL]),
      supportChannel: null,
    });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  // Set by hand: a production session cookie is Secure, and supertest speaks http.
  function sessionCookie(response: request.Response): string {
    return response.headers['set-cookie']?.[0]?.split(';', 1)[0] ?? '';
  }

  async function register(email: string): Promise<string> {
    const response = await request(app).post('/auth/register').send({ email, password: PASSWORD });
    expect(response.status).toBe(201);
    return sessionCookie(response);
  }

  async function mailedToken(parameter: 'verify_email' | 'sign_in_token'): Promise<string> {
    const pattern = new RegExp(`${parameter}=([^\\s&]+)`);
    return vi.waitFor(() => {
      const token = mailer.messages
        .map((message) => pattern.exec(message.text)?.[1])
        .find((found) => found !== undefined);
      if (token === undefined) throw new Error(`no ${parameter} link was mailed`);
      return decodeURIComponent(token);
    });
  }

  async function confirmByLink(): Promise<request.Response> {
    const token = await mailedToken('verify_email');
    const response = await request(app).get('/auth/verify-email').query({ token });
    expect(response.status).toBe(200);
    return response;
  }

  async function signInByLink(email: string): Promise<string> {
    await request(app).post('/auth/sign-in-link/request').send({ email }).expect(202);
    const token = await mailedToken('sign_in_token');
    const response = await request(app).post('/auth/sign-in-link/consume').send({ token });
    expect(response.status).toBe(200);
    return sessionCookie(response);
  }

  const me = (cookie: string) => request(app).get('/auth/me').set('Cookie', cookie);

  const logIn = (email: string) =>
    request(app).post('/auth/login').send({ email, password: PASSWORD });

  async function siteProfileId(cookie: string): Promise<string> {
    const response = await request(app)
      .post('/profiles')
      .set('Cookie', cookie)
      .send({ name: 'Fixture Site', domain: 'https://buyer.example.com' });
    expect(response.status).toBe(201);
    return response.body.data.id as string;
  }

  const checkOut = (cookie: string, profileId: string) =>
    request(app)
      .post('/billing/internal-checkout')
      .set('Cookie', cookie)
      .send({
        siteProfileId: profileId,
        plan: 'Complete',
        scope: { includeSubdomains: false, maxPages: 15 },
      });

  it('ends the sessions and password of an internal-access address', async () => {
    const oldCookie = await register(INTERNAL_EMAIL);
    const secondCookie = sessionCookie(await logIn(INTERNAL_EMAIL));
    const profileId = await siteProfileId(oldCookie);

    const confirmed = await confirmByLink();

    expect(confirmed.body.data).toEqual({ status: 'verified', signInRequired: true });
    expect((await me(oldCookie)).status).toBe(401);
    expect((await me(secondCookie)).status).toBe(401);
    expect((await logIn(INTERNAL_EMAIL)).status).toBe(401);
    expect((await checkOut(oldCookie, profileId)).status).toBe(401);
    expect(await db.prisma.scan.count()).toBe(0);

    const cookie = await signInByLink(INTERNAL_EMAIL);
    expect((await me(cookie)).body.data.internalFreeAccess).toBe(true);
    expect((await checkOut(cookie, profileId)).status).toBe(201);
  });

  it('ends the sessions and password of an admin address', async () => {
    const oldCookie = await register(ADMIN_EMAIL);

    const confirmed = await confirmByLink();

    expect(confirmed.body.data).toEqual({ status: 'verified', signInRequired: true });
    expect((await request(app).get('/admin/stats').set('Cookie', oldCookie)).status).toBe(404);
    expect((await me(oldCookie)).status).toBe(401);
    expect((await logIn(ADMIN_EMAIL)).status).toBe(401);

    const cookie = await signInByLink(ADMIN_EMAIL);
    expect((await request(app).get('/admin/stats').set('Cookie', cookie)).status).toBe(200);
  });

  it('leaves the session and password of an unlisted address as they were', async () => {
    const cookie = await register(OUTSIDER_EMAIL);
    const before = await db.prisma.account.findUniqueOrThrow({ where: { email: OUTSIDER_EMAIL } });

    const confirmed = await confirmByLink();

    expect(confirmed.body.data).toEqual({ status: 'verified' });
    expect((await me(cookie)).body.data.emailVerified).toBe(true);
    expect((await logIn(OUTSIDER_EMAIL)).status).toBe(200);
    const after = await db.prisma.account.findUniqueOrThrow({ where: { email: OUTSIDER_EMAIL } });
    expect(after.passwordHash).toBe(before.passwordHash);
  });

  it('removes the password when a sign-in link is the first confirmation', async () => {
    const oldCookie = await register(INTERNAL_EMAIL);

    const cookie = await signInByLink(INTERNAL_EMAIL);

    expect((await me(oldCookie)).status).toBe(401);
    expect((await logIn(INTERNAL_EMAIL)).status).toBe(401);
    expect((await me(cookie)).body.data.internalFreeAccess).toBe(true);
  });

  it('keeps an unlisted password when a sign-in link is the first confirmation', async () => {
    const oldCookie = await register(OUTSIDER_EMAIL);

    await signInByLink(OUTSIDER_EMAIL);

    expect((await me(oldCookie)).status).toBe(401);
    expect((await logIn(OUTSIDER_EMAIL)).status).toBe(200);
  });
});
