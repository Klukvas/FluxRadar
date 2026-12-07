import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { NotConfiguredMailer } from '../email/mailer.ts';
import { createApp } from '../index.ts';
import { silentLogger } from '../http/logger.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { issueEmailToken } from './email-tokens.ts';
import { REGISTER_LIMIT } from './rate-limit.ts';

// POST /auth/guest: the account a visitor gets for buying a report before
// choosing a password. What matters is what it can never do — sign anyone into
// an account that already exists, or be signed into by password — and that the
// one way back to a password-protected account is the existing reset link.

const NOW = new Date('2026-12-07T12:00:00.000Z');
const PASSWORD = 'correct-horse-1';

function cookieOf(response: request.Response): string | undefined {
  return response.headers['set-cookie']?.[0]?.split(';', 1)[0];
}

describe('guest accounts', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function makeApp() {
    return createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      now: () => NOW,
      mailer: new NotConfiguredMailer(),
    });
  }

  it('creates a passwordless account and signs the visitor in past the browser session', async () => {
    const app = makeApp();

    const response = await request(app).post('/auth/guest').send({ email: 'Buyer@Example.com' });

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({ email: 'buyer@example.com', emailVerified: false });
    // A persistent cookie: the visitor leaves for Creem and comes back by redirect.
    expect(String(response.headers['set-cookie'])).toMatch(/Expires=/);
    const cookie = cookieOf(response);
    if (cookie === undefined) throw new Error('guest sign-up set no session cookie');
    const me = await request(app).get('/auth/me').set('Cookie', cookie);
    expect(me.status).toBe(200);
    expect(me.body.data.email).toBe('buyer@example.com');

    const account = await db.prisma.account.findUniqueOrThrow({
      where: { email: 'buyer@example.com' },
    });
    expect(account.passwordHash).toBeNull();
    expect(account.googleSubject).toBeNull();
  });

  it.each([
    ['a password account', { passwordHash: 'bcrypt-hash-not-used' }],
    ['a Google account', { googleSubject: 'google-subject-1', emailVerifiedAt: NOW }],
    ['another guest', {}],
  ])('never signs anyone into %s with the same email', async (_kind, existing) => {
    await db.prisma.account.create({ data: { email: 'taken@example.com', ...existing } });

    const response = await request(makeApp())
      .post('/auth/guest')
      .send({ email: 'TAKEN@example.com' });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('EMAIL_TAKEN');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(await db.prisma.session.count()).toBe(0);
  });

  it('cannot be signed into with a password until one is set by reset', async () => {
    const app = makeApp();
    const guest = await request(app).post('/auth/guest').send({ email: 'later@example.com' });
    const guestCookie = cookieOf(guest);
    if (guestCookie === undefined) throw new Error('guest sign-up set no session cookie');

    const blind = await request(app)
      .post('/auth/login')
      .send({ email: 'later@example.com', password: PASSWORD });
    expect(blind.status).toBe(401);

    const account = await db.prisma.account.findUniqueOrThrow({
      where: { email: 'later@example.com' },
    });
    const token = await issueEmailToken(db.prisma, account.id, 'password_reset', NOW);
    const reset = await request(app)
      .post('/auth/password-reset/confirm')
      .send({ token, password: PASSWORD });
    expect(reset.status).toBe(200);

    // Setting a password ends the guest's sessions, so whoever typed the email
    // first loses access once the address's owner claims it.
    expect((await request(app).get('/auth/me').set('Cookie', guestCookie)).status).toBe(401);
    const login = await request(app)
      .post('/auth/login')
      .send({ email: 'later@example.com', password: PASSWORD });
    expect(login.status).toBe(200);
  });

  it('shares the registration limit, so alternating endpoints buys no extra accounts', async () => {
    const agent = request.agent(makeApp());
    const attempts = [];
    for (let attempt = 0; attempt < REGISTER_LIMIT; attempt += 1) {
      attempts.push(
        attempt % 2 === 0
          ? await agent.post('/auth/guest').send({ email: `guest-${attempt}@example.com` })
          : await agent
              .post('/auth/register')
              .send({ email: `user-${attempt}@example.com`, password: PASSWORD }),
      );
    }
    expect(attempts.every((response) => response.status === 201)).toBe(true);

    const refused = await agent.post('/auth/guest').send({ email: 'one-more@example.com' });

    expect(refused.status).toBe(429);
    expect(refused.body.error.code).toBe('RATE_LIMITED');
  });

  it('refuses an address that is not an email', async () => {
    const response = await request(makeApp()).post('/auth/guest').send({ email: 'not-an-email' });

    expect(response.status).toBe(400);
    expect(await db.prisma.account.count()).toBe(0);
  });
});
