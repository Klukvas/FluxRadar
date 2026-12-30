import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MockMailer } from '../email/mailer.ts';
import { silentLogger } from '../http/logger.ts';
import { createApp } from '../index.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { recordEmailProof } from './email-tokens.ts';
import { replacePassword } from './password-sessions.ts';

// The first confirmation of a privileged address, landing in the middle of
// another request. Each test places it at the exact point by hand.

const interleave = vi.hoisted(() => ({
  afterPasswordCheck: null as (() => Promise<unknown>) | null,
}));

vi.mock('./passwords.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./passwords.ts')>();
  return {
    ...original,
    verifyPassword: async (password: string, passwordHash: string | null) => {
      const isMatch = await original.verifyPassword(password, passwordHash);
      const run = interleave.afterPasswordCheck;
      interleave.afterPasswordCheck = null;
      await run?.();
      return isMatch;
    },
  };
});

const INTERNAL_EMAIL = 'internal@fluxradar.test';
const ADMIN_EMAIL = 'owner@fluxradar.test';
const PASSWORD = 'correct-horse-1';

describe('a confirmation that lands during another request', () => {
  let db: TestDb;
  let mailer: MockMailer;
  let app: ReturnType<typeof createApp>;

  const makeApp = (prisma: PrismaClient) =>
    createApp({
      prisma,
      autoProcess: false,
      logger: silentLogger,
      mailer,
      internalFreeEmails: new Set([INTERNAL_EMAIL]),
      adminEmails: new Set([ADMIN_EMAIL]),
      supportChannel: null,
    });

  beforeEach(async () => {
    db = await createTestDb();
    mailer = new MockMailer();
    app = makeApp(db.prisma);
  });

  afterEach(async () => {
    interleave.afterPasswordCheck = null;
    vi.restoreAllMocks();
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

  async function confirmByMailedLink(text: string): Promise<void> {
    const token = decodeURIComponent(/verify_email=([^\s&]+)/.exec(text)?.[1] ?? '');
    const response = await request(app).get('/auth/verify-email').query({ token });
    expect(response.body.data).toEqual({ status: 'verified', signInRequired: true });
  }

  const confirmLastMail = () => confirmByMailedLink(mailer.messages.at(-1)?.text ?? '');

  const accountFor = (email: string) => db.prisma.account.findUniqueOrThrow({ where: { email } });

  it('starts no session for a password removed after it was checked', async () => {
    await register(INTERNAL_EMAIL);
    interleave.afterPasswordCheck = confirmLastMail;

    const response = await request(app)
      .post('/auth/login')
      .send({ email: INTERNAL_EMAIL, password: PASSWORD });

    expect(interleave.afterPasswordCheck).toBeNull();
    expect(response.status).toBe(401);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(await db.prisma.session.count()).toBe(0);
  });

  it('does not bring back a password removed during a password change', async () => {
    const cookie = await register(INTERNAL_EMAIL);
    interleave.afterPasswordCheck = confirmLastMail;

    const response = await request(app)
      .post('/account/password')
      .set('Cookie', cookie)
      .send({ currentPassword: PASSWORD, newPassword: 'another-horse-2' });

    expect(response.status).toBe(401);
    expect((await accountFor(INTERNAL_EMAIL)).passwordHash).toBeNull();
    expect(await db.prisma.session.count()).toBe(0);
  });

  it('writes nothing for a password change that checked an earlier hash', async () => {
    const cookie = await register(ADMIN_EMAIL);
    await request(app)
      .post('/auth/login')
      .send({ email: ADMIN_EMAIL, password: PASSWORD })
      .expect(200);
    const before = await accountFor(ADMIN_EMAIL);

    const outcome = await replacePassword(
      db.prisma,
      {
        accountId: before.id,
        sessionToken: cookie.slice(cookie.indexOf('=') + 1),
        verifiedPasswordHash: 'an-earlier-hash',
        newPasswordHash: 'the-next-hash',
      },
      new Date(),
    );

    expect(outcome).toBe('password-changed');
    expect((await accountFor(ADMIN_EMAIL)).passwordHash).toBe(before.passwordHash);
    expect(await db.prisma.session.count()).toBe(2);
  });

  it('ends the registration session when the link is followed as soon as it is sent', async () => {
    vi.spyOn(mailer, 'send').mockImplementationOnce(async (message) => {
      await confirmByMailedLink(message.text);
      return { status: 'sent', id: 'confirmation-race' };
    });

    const cookie = await register(INTERNAL_EMAIL);

    expect((await request(app).get('/auth/me').set('Cookie', cookie)).status).toBe(401);
    expect(await db.prisma.session.count()).toBe(0);
  });

  describe('between reading the session and granting a privilege', () => {
    let confirmAfterSessionRead: (() => Promise<unknown>) | null = null;

    /** An app whose next session read is followed at once by the confirmation. */
    function makeInterleavedApp() {
      const client = db.prisma.$extends({
        query: {
          async $allOperations({ model, operation, args, query }) {
            const result = await query(args);
            const isSessionRead =
              operation === '$queryRaw' || (model === 'Session' && operation === 'findUnique');
            if (isSessionRead) {
              const run = confirmAfterSessionRead;
              confirmAfterSessionRead = null;
              await run?.();
            }
            return result;
          },
        },
      });
      return makeApp(client as unknown as PrismaClient);
    }

    const confirm = async (email: string) => {
      const { id } = await accountFor(email);
      return recordEmailProof(db.prisma, id, new Date(), {
        isPrivileged: () => true,
        endsEverySession: false,
      });
    };

    it('keeps the admin routes closed', async () => {
      const cookie = await register(ADMIN_EMAIL);
      const interleaved = makeInterleavedApp();
      confirmAfterSessionRead = () => confirm(ADMIN_EMAIL);

      const response = await request(interleaved).get('/admin/stats').set('Cookie', cookie);

      expect(confirmAfterSessionRead).toBeNull();
      expect(response.status).toBe(404);
    });

    it('refuses the internal checkout for a session that has just ended', async () => {
      const cookie = await register(INTERNAL_EMAIL);
      const profile = await request(app)
        .post('/profiles')
        .set('Cookie', cookie)
        .send({ name: 'Fixture Site', domain: 'https://buyer.example.com' });
      expect(profile.status).toBe(201);
      const interleaved = makeInterleavedApp();
      confirmAfterSessionRead = () => confirm(INTERNAL_EMAIL);

      const response = await request(interleaved)
        .post('/billing/internal-checkout')
        .set('Cookie', cookie)
        .send({
          siteProfileId: profile.body.data.id,
          plan: 'Complete',
          scope: { includeSubdomains: false, maxPages: 15 },
        });

      expect(confirmAfterSessionRead).toBeNull();
      expect(response.status).toBe(401);
      expect(await db.prisma.scan.count()).toBe(0);
    });
  });
});
