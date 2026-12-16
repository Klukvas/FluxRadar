import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as tokens from './email-tokens.ts';
import { createApp } from '../index.ts';
import { MockMailer, NotConfiguredMailer, type Mailer } from '../email/mailer.ts';
import { silentLogger } from '../http/logger.ts';
import { createTestDb, describeDb, type TestDb } from '../test-utils/test-db.ts';

describeDb('free check by email', () => {
  let db: TestDb;
  let now: number;
  let mailer: MockMailer;
  const origin = 'https://app.example.com';
  const site = 'https://shop.example.com';
  const email = 'reader@example.com';
  beforeEach(async () => {
    db = await createTestDb();
    now = Date.now();
    mailer = new MockMailer();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await db.cleanup();
  });
  function setup(delivery: Mailer = mailer) {
    const app = createApp({
      prisma: db.prisma,
      mailer: delivery,
      corsOrigin: origin,
      logger: silentLogger,
      autoProcess: false,
      now: () => new Date(now),
    });
    return (to = email) =>
      request(app)
        .post('/auth/free-check-link')
        .set('Host', 'untrusted.example')
        .send({ site: site + '/', email: to, language: 'uk' });
  }
  async function waitForSent(count: number) {
    await vi.waitFor(async () =>
      expect(
        await db.prisma.emailNotification.count({
          where: { kind: 'free_check_link', status: 'sent' },
        }),
      ).toBe(count),
    );
  }
  it.each([true, false])(
    'accepts without a cookie and mails the configured origin (existing account: %s)',
    async (existing) => {
      if (existing) await db.prisma.account.create({ data: { email, passwordHash: 'existing' } });
      const result = await setup()();
      expect(result.status).toBe(202);
      expect(result.headers['set-cookie']).toBeUndefined();
      await waitForSent(1);
      expect(mailer.messages).toHaveLength(1);
      const link = new URL(mailer.messages[0]!.text.split('\n')[1]!);
      expect(link.origin).toBe(origin);
      expect(link.searchParams.get('free_check_site')).toBe(site);
      expect(link.searchParams.get('lang')).toBe('uk');
      expect(link.searchParams.get('sign_in_token')).toBeTruthy();
      expect(await db.prisma.account.count()).toBe(1);
      expect(await db.prisma.account.findFirst()).toMatchObject({
        email,
        passwordHash: existing ? 'existing' : null,
        emailVerifiedAt: null,
      });
      expect(await db.prisma.emailToken.findFirst()).toMatchObject({
        kind: 'sign_in',
        expiresAt: new Date(now + 86400000),
      });
      expect(await db.prisma.freeCheckClaim.count()).toBe(0);
    },
  );
  it('rejects a claimed origin before creating an account', async () => {
    await db.prisma.freeCheckClaim.create({ data: { origin: site } });
    const result = await setup()();
    expect(result.status).toBe(409);
    expect(result.body.error.code).toBe('FREE_CHECK_DOMAIN_USED');
    expect(await db.prisma.account.count()).toBe(0);
    expect(mailer.messages).toHaveLength(0);
  });
  it('serializes simultaneous sends and enforces the rolling daily limit', async () => {
    const send = setup();
    const results = await Promise.all([send(), send()]);
    expect(results.map((r) => r.status)).toEqual([202, 202]);
    await waitForSent(1);
    for (const count of [2, 3]) {
      now += 60000;
      expect((await send()).status).toBe(202);
      await waitForSent(count);
    }
    now += 60000;
    expect((await send()).status).toBe(202);
    expect(await db.prisma.emailNotification.count()).toBe(3);
    expect(mailer.messages.filter((m) => m.to === email)).toHaveLength(3);
  });
  it('throttles the sixth claim lookup from one IP', async () => {
    await db.prisma.freeCheckClaim.create({ data: { origin: site } });
    const send = setup();
    for (let attempt = 0; attempt < 5; attempt++) expect((await send()).status).toBe(409);
    expect((await send()).status).toBe(429);
    expect(mailer.messages).toHaveLength(0);
  });

  it.each(['throw', 'token', 'not-configured'] as const)(
    'records delivery failure for %s',
    async (mode) => {
      const delivery = mode === 'not-configured' ? new NotConfiguredMailer() : mailer;
      const warn = vi.spyOn(silentLogger, 'warn');
      if (mode === 'token')
        vi.spyOn(tokens, 'issueEmailToken').mockRejectedValueOnce(new Error(email));
      if (mode === 'throw') vi.spyOn(mailer, 'send').mockRejectedValue(new Error(email));
      expect((await setup(delivery)()).status).toBe(202);
      await vi.waitFor(async () =>
        expect(await db.prisma.emailNotification.findFirst()).toMatchObject({
          status: 'failed',
          lastError: mode === 'not-configured' ? mode : 'LINK_DELIVERY_FAILED',
          sentAt: null,
        }),
      );
      expect(warn).toHaveBeenCalledWith('free check link delivery failed', {
        eventKey: expect.stringMatching(/^free-check-link:/),
        code: mode === 'not-configured' ? mode : 'LINK_DELIVERY_FAILED',
      });
    },
  );
  it('refuses further requests at the global ceiling', async () => {
    vi.stubEnv('FREE_CHECK_LINK_HOURLY_LIMIT', '1');
    const send = setup();
    expect((await send()).status).toBe(202);
    await waitForSent(1);
    expect((await send('other@example.com')).status).toBe(429);
    expect(await db.prisma.account.count()).toBe(1);
  });
});
