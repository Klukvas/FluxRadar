import { createServer, type Server } from 'node:http';

import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { telegramLinkViewSchema } from '@fluxradar/contracts';

import { createApp } from '../../index.ts';
import type { ApiLogger } from '../../http/logger.ts';
import { MONITORING_TEST_NOW, signInWithProfile } from '../../test-utils/monitoring-app.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { TEST_NOW, seedAccountWithSite, seedAlert } from '../alerts/test-support.ts';
import { ensureNotificationSettings } from '../alerts/settings.ts';
import { readMonitoringEnv } from '../config.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { consumeLinkCode, issueLinkCode } from './link.ts';
import {
  START_PER_CHAT_LIMIT,
  TELEGRAM_WRITE_LIMITS,
  WEBHOOK_401_LIMIT,
  WEBHOOK_PATH,
} from './routes.ts';
import { createTelegramSender } from './sender.ts';
import {
  BOT,
  ORIGIN,
  SECRET,
  SECRET_HEADER,
  TOKEN,
  botEnv,
  startFakeTelegram,
  update,
} from './test-support.ts';
import type { TelegramFetch } from './telegram-client.ts';

function spyLogger() {
  const lines: string[] = [];
  const write = (message: string, context?: Readonly<Record<string, unknown>>) =>
    lines.push(`${message} ${JSON.stringify(context ?? {})}`);
  const logger: ApiLogger = { info: write, warn: write, error: write };
  return { lines, logger };
}

const asApp = (server: Server): Express => server as unknown as Express;

describeDb('Telegram routes and webhook', () => {
  let db: TestDb;
  let telegram: Awaited<ReturnType<typeof startFakeTelegram>>;
  const servers: Server[] = [];

  beforeEach(async () => {
    db = await createTestDb();
    telegram = await startFakeTelegram();
    servers.push(telegram.server);
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    await db.cleanup();
  });

  async function app(options: { configured?: boolean; logger?: ApiLogger } = {}) {
    const plan = monitoringRuntimePlan(botEnv(options.configured === false ? null : telegram.url));
    const server = createServer(
      createApp({
        prisma: db.prisma,
        autoProcess: false,
        logger: options.logger ?? spyLogger().logger,
        now: () => MONITORING_TEST_NOW,
        optInAiProviders: [],
        monitoring: plan,
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    return server;
  }

  const hook = (server: Server, body: unknown, secret: string | null = SECRET) => {
    const call = request(server)
      .post(WEBHOOK_PATH)
      .send(body as object);
    return secret === null ? call : call.set(SECRET_HEADER, secret);
  };

  async function newCode(server: Server, cookie: string): Promise<string> {
    const answer = await request(server)
      .post('/monitoring/telegram/link-code')
      .set('Cookie', cookie);
    expect(answer.status).toBe(200);
    const view = telegramLinkViewSchema.parse(answer.body.data);
    return new URL(view.code?.deepLink ?? '').searchParams.get('start') ?? '';
  }

  it('needs a session for every account route', async () => {
    const server = await app();
    expect((await request(server).get('/monitoring/telegram/link')).status).toBe(401);
    expect((await request(server).post('/monitoring/telegram/link-code')).status).toBe(401);
    expect((await request(server).delete('/monitoring/telegram/link')).status).toBe(401);
    expect((await request(server).delete('/monitoring/telegram/link-code')).status).toBe(401);
  });

  it('says configured: false and hides the webhook without the bot variables', async () => {
    const server = await app({ configured: false });
    const user = await signInWithProfile(asApp(server), 'nobot@example.com');
    const none = { configured: false, status: 'none', username: null, code: null };
    for (const call of [
      request(server).get('/monitoring/telegram/link'),
      request(server).post('/monitoring/telegram/link-code'),
      request(server).delete('/monitoring/telegram/link'),
      request(server).delete('/monitoring/telegram/link-code'),
    ]) {
      const answer = await call.set('Cookie', user.cookie);
      expect(answer.status).toBe(200);
      expect(answer.body.data).toEqual(none);
    }
    expect((await hook(server, update('/start abc'))).status).toBe(404);
    expect(await db.prisma.telegramLink.count()).toBe(0);
  });

  it('issues a deep link with its expiry, then reads the link back without the code', async () => {
    const server = await app();
    const user = await signInWithProfile(asApp(server), 'owner@example.com');
    const answer = await request(server)
      .post('/monitoring/telegram/link-code')
      .set('Cookie', user.cookie)
      .send({});
    expect(answer.headers['cache-control']).toBe('no-store');
    const view = telegramLinkViewSchema.parse(answer.body.data);
    expect(view.status).toBe('pending');
    expect(view.code?.deepLink).toMatch(
      new RegExp(`^https://t\\.me/${BOT}\\?start=[A-Za-z0-9_-]{22}$`),
    );
    expect(view.code?.expiresAt).toBe(
      new Date(MONITORING_TEST_NOW.getTime() + 15 * 60_000).toISOString(),
    );
    const read = await request(server).get('/monitoring/telegram/link').set('Cookie', user.cookie);
    expect(telegramLinkViewSchema.parse(read.body.data)).toEqual({
      configured: true,
      status: 'pending',
      username: null,
      code: null,
    });
    expect(JSON.stringify(read.body)).not.toContain(TOKEN);
    const extra = await request(server)
      .post('/monitoring/telegram/link-code')
      .set('Cookie', user.cookie)
      .send({ accountId: 'someone-else' });
    expect(extra.status).toBe(400);
  });

  it('allows 5 codes per account per hour', async () => {
    const server = await app();
    const user = await signInWithProfile(asApp(server), 'many@example.com');
    for (let n = 0; n < 5; n += 1) await newCode(server, user.cookie);
    const sixth = await request(server)
      .post('/monitoring/telegram/link-code')
      .set('Cookie', user.cookie);
    expect(sixth.status).toBe(429);
  });

  it('revokes the caller’s live code only, and keeps a chat that is already connected', async () => {
    const server = await app();
    const owner = await signInWithProfile(asApp(server), 'owner@example.com');
    const other = await signInWithProfile(asApp(server), 'other@example.com');
    const revoke = (cookie: string) =>
      request(server).delete('/monitoring/telegram/link-code').set('Cookie', cookie);
    const start = (code: string, chatId: number) =>
      hook(server, update(`/start ${code}`, { chatId }));
    const rowOf = (accountId: string) =>
      db.prisma.telegramLink.findUnique({ where: { accountId } });

    // With no row yet there is nothing to revoke, and nothing is created.
    expect((await revoke(owner.cookie)).status).toBe(200);
    expect(await rowOf(owner.accountId)).toBeNull();

    await start(await newCode(server, owner.cookie), 5001);
    const moving = await newCode(server, owner.cookie);
    const others = await newCode(server, other.cookie);
    const answer = await revoke(owner.cookie);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(telegramLinkViewSchema.parse(answer.body.data)).toEqual({
      configured: true,
      status: 'linked',
      username: 'tg_person',
      code: null,
    });

    await start(moving, 6002);
    expect(await rowOf(owner.accountId)).toMatchObject({
      status: 'linked',
      chatId: '5001',
      linkCodeHash: null,
      codeExpiresAt: null,
    });
    expect(telegram.sent.at(-1)?.text).toContain('not valid or has expired');
    await start(others, 7003);
    expect(await rowOf(other.accountId)).toMatchObject({ status: 'linked', chatId: '7003' });
  });

  it('revokes nothing of another account named in the query or the body', async () => {
    const server = await app();
    const owner = await signInWithProfile(asApp(server), 'owner@example.com');
    const intruder = await signInWithProfile(asApp(server), 'intruder@example.com');
    const code = await newCode(server, owner.cookie);
    const revoke = () =>
      request(server)
        .delete('/monitoring/telegram/link-code')
        .query({ accountId: owner.accountId })
        .set('Cookie', intruder.cookie);

    expect((await revoke()).status).toBe(200);
    // A body with anything in it is refused before the route does anything.
    expect((await revoke().send({ accountId: owner.accountId })).status).toBe(400);
    const disconnect = await request(server)
      .delete('/monitoring/telegram/link')
      .set('Cookie', intruder.cookie)
      .send({ accountId: owner.accountId });
    expect(disconnect.status).toBe(400);

    await hook(server, update(`/start ${code}`, { chatId: 5001 }));
    expect(
      await db.prisma.telegramLink.findUnique({ where: { accountId: owner.accountId } }),
    ).toMatchObject({ status: 'linked', chatId: '5001' });
  });

  it('answers 429 to a revoke past the account limit', async () => {
    const server = await app();
    const user = await signInWithProfile(asApp(server), 'owner@example.com');
    const revoke = () =>
      request(server).delete('/monitoring/telegram/link-code').set('Cookie', user.cookie);
    for (let n = 0; n < TELEGRAM_WRITE_LIMITS.account; n += 1) {
      expect((await revoke()).status).toBe(200);
    }
    expect((await revoke()).status).toBe(429);
  });

  it('disconnects nothing of another account named in the query or the body', async () => {
    const server = await app();
    const owner = await signInWithProfile(asApp(server), 'owner@example.com');
    const intruder = await signInWithProfile(asApp(server), 'intruder@example.com');
    await hook(server, update(`/start ${await newCode(server, owner.cookie)}`, { chatId: 5001 }));
    const disconnect = () =>
      request(server)
        .delete('/monitoring/telegram/link')
        .query({ accountId: owner.accountId })
        .set('Cookie', intruder.cookie);

    expect((await disconnect()).status).toBe(200);
    expect((await disconnect().send({ accountId: owner.accountId })).status).toBe(400);
    expect(
      await db.prisma.telegramLink.findUnique({ where: { accountId: owner.accountId } }),
    ).toMatchObject({ status: 'linked', chatId: '5001' });
  });

  it('answers 429 to a disconnect past the account limit', async () => {
    const server = await app();
    const user = await signInWithProfile(asApp(server), 'owner@example.com');
    const disconnect = () =>
      request(server).delete('/monitoring/telegram/link').set('Cookie', user.cookie);
    for (let n = 0; n < TELEGRAM_WRITE_LIMITS.account; n += 1) {
      expect((await disconnect()).status).toBe(200);
    }
    expect((await disconnect()).status).toBe(429);
  });

  it('never lets another account read or change a link', async () => {
    const server = await app();
    const owner = await signInWithProfile(asApp(server), 'owner@example.com');
    const intruder = await signInWithProfile(asApp(server), 'intruder@example.com');
    const code = await newCode(server, owner.cookie);
    expect((await hook(server, update(`/start ${code}`))).status).toBe(200);

    const seen = await request(server)
      .get('/monitoring/telegram/link')
      .set('Cookie', intruder.cookie);
    expect(seen.body.data).toEqual({
      configured: true,
      status: 'none',
      username: null,
      code: null,
    });
    expect(JSON.stringify(seen.body)).not.toContain('tg_person');
    expect(
      (await request(server).delete('/monitoring/telegram/link').set('Cookie', intruder.cookie))
        .status,
    ).toBe(200);
    await newCode(server, intruder.cookie);

    const own = await request(server).get('/monitoring/telegram/link').set('Cookie', owner.cookie);
    expect(own.body.data).toEqual({
      configured: true,
      status: 'linked',
      username: 'tg_person',
      code: null,
    });
    expect(
      await db.prisma.telegramLink.findUniqueOrThrow({ where: { accountId: owner.accountId } }),
    ).toMatchObject({ status: 'linked', chatId: '5001' });

    const gone = await request(server)
      .delete('/monitoring/telegram/link')
      .set('Cookie', owner.cookie);
    expect(gone.body.data).toMatchObject({ status: 'unlinked', username: null });
  });

  it('answers 401 to a wrong, missing or differently sized secret, and acts on none of them', async () => {
    const server = await app();
    const user = await signInWithProfile(asApp(server), 'secret@example.com');
    const code = await newCode(server, user.cookie);
    for (const secret of [null, '', 'x', `${SECRET}x`, SECRET.slice(0, -1), 'y'.repeat(300)]) {
      const answer = await hook(server, update(`/start ${code}`), secret);
      expect(answer.status, String(secret)).toBe(401);
    }
    expect(telegram.sent).toEqual([]);
    expect(
      (await db.prisma.telegramLink.findUniqueOrThrow({ where: { accountId: user.accountId } }))
        .status,
    ).toBe('pending');
  });

  it('limits wrong secrets per IP, then answers 429 without comparing, even a right one', async () => {
    const server = await app();
    for (let n = 0; n < WEBHOOK_401_LIMIT.requests; n += 1) {
      expect((await hook(server, update('/stop'), 'wrong')).status).toBe(401);
    }
    const over = await hook(server, update('/stop'), 'wrong');
    expect(over.status).toBe(429);
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    expect((await hook(server, update('/stop'), SECRET)).status).toBe(429);
    expect(telegram.sent).toEqual([]);
  });

  it('links on /start <code> in a private chat and replies in the account language', async () => {
    const server = await app();
    const user = await signInWithProfile(asApp(server), 'uk@example.com');
    await ensureNotificationSettings(db.prisma, user.accountId);
    await db.prisma.monitoringSettings.update({
      where: { accountId: user.accountId },
      data: { notificationLanguage: 'uk' },
    });
    const code = await newCode(server, user.cookie);
    const answer = await hook(server, update(`/start ${code}`, { lang: 'ru' }));
    expect(answer.status).toBe(200);
    expect(
      await db.prisma.telegramLink.findUniqueOrThrow({ where: { accountId: user.accountId } }),
    ).toMatchObject({
      status: 'linked',
      chatId: '5001',
      telegramUsername: 'tg_person',
    });
    expect(telegram.sent).toEqual([
      {
        method: 'sendMessage',
        chatId: '5001',
        text: expect.stringContaining('цей чат підключено'),
      },
    ]);
    // The replay finds the code gone and, with no account to go by, answers in the chat's language.
    await hook(server, update(`/start ${code}`, { lang: 'ru' }));
    expect(telegram.sent[1]?.text).toContain('Этот код недействителен');
  });

  it('ignores groups, channels, other commands and malformed updates with a 200', async () => {
    const server = await app();
    const user = await signInWithProfile(asApp(server), 'group@example.com');
    const code = await newCode(server, user.cookie);
    for (const body of [
      update(`/start ${code}`, { type: 'group', chatId: -100 }),
      update(`/start ${code}`, { type: 'channel', chatId: -101 }),
      update('/help'),
      update('/start'),
      { update_id: 'x' },
      { update_id: 2, edited_message: { text: `/start ${code}` } },
      'not json at all',
    ]) {
      expect((await hook(server, body)).status).toBe(200);
    }
    expect(telegram.sent).toEqual([]);
    expect(
      (await db.prisma.telegramLink.findUniqueOrThrow({ where: { accountId: user.accountId } }))
        .status,
    ).toBe('pending');
  });

  it('takes at most 10 /start messages per chat per hour', async () => {
    const server = await app();
    const user = await signInWithProfile(asApp(server), 'flood@example.com');
    for (let n = 0; n < START_PER_CHAT_LIMIT.requests; n += 1) {
      await hook(server, update('/start wrong-code'));
    }
    expect(telegram.sent).toHaveLength(START_PER_CHAT_LIMIT.requests);
    const code = await newCode(server, user.cookie);
    expect((await hook(server, update(`/start ${code}`))).status).toBe(200);
    expect(telegram.sent).toHaveLength(START_PER_CHAT_LIMIT.requests);
    expect(
      (await db.prisma.telegramLink.findUniqueOrThrow({ where: { accountId: user.accountId } }))
        .status,
    ).toBe('pending');
    // Another chat is not held back by this one.
    await hook(server, update(`/start ${code}`, { chatId: 5002 }));
    expect(
      (await db.prisma.telegramLink.findUniqueOrThrow({ where: { accountId: user.accountId } }))
        .chatId,
    ).toBe('5002');
  });

  it('unlinks on /stop with reason user-stop and says so', async () => {
    const server = await app();
    const user = await signInWithProfile(asApp(server), 'stop@example.com');
    await hook(server, update(`/start ${await newCode(server, user.cookie)}`));
    await hook(server, update('/stop'));
    expect(
      await db.prisma.telegramLink.findUniqueOrThrow({ where: { accountId: user.accountId } }),
    ).toMatchObject({
      status: 'unlinked',
      chatId: null,
      unlinkedReason: 'user-stop',
    });
    expect(telegram.sent.at(-1)?.text).toContain('Telegram messages are off for this chat');
    await hook(server, update('/stop'));
    expect(telegram.sent.at(-1)?.text).toContain('not connected to FluxRadar');
  });

  it('keeps the token out of every log line and answer, even when Telegram fails', async () => {
    const { lines, logger } = spyLogger();
    telegram.blocked.add('5001');
    const server = await app({ logger });
    const user = await signInWithProfile(asApp(server), 'log@example.com');
    const answer = await hook(server, update(`/start ${await newCode(server, user.cookie)}`));
    expect(answer.status).toBe(200);
    expect(lines.some((line) => line.includes('telegram-reply-failed'))).toBe(true);
    expect(lines.join('\n')).not.toContain(TOKEN);
    expect(JSON.stringify(answer.body)).not.toContain(TOKEN);
    // The token travelled only in the request path to the configured base URL.
    expect(telegram.paths.every((path) => path === `/bot${TOKEN}/sendMessage`)).toBe(true);
  });
});

describeDb('Telegram sender', () => {
  let db: TestDb;
  const now = () => TEST_NOW;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  type Answer = { status: number; body: unknown } | 'throw';

  function scriptedFetch(script: Answer[]) {
    const calls: { url: string; chatId: string; text: string }[] = [];
    const fetch: TelegramFetch = async (url, init) => {
      const body = JSON.parse(init.body) as { chat_id: string; text: string };
      calls.push({ url, chatId: body.chat_id, text: body.text });
      const step = script[calls.length - 1] ?? { status: 200, body: { ok: true } };
      if (step === 'throw') throw new Error(`socket hang up ${url}`);
      return { status: step.status, json: async () => step.body };
    };
    return { calls, fetch };
  }

  function sender(fetch: TelegramFetch, logger: ApiLogger = spyLogger().logger, clock = now) {
    const env = readMonitoringEnv(botEnv('http://127.0.0.1:9'));
    if (env.state !== 'ok') throw new Error('env should be valid');
    const created = createTelegramSender(env.env.telegram, {
      prisma: db.prisma,
      now: clock,
      logger,
      fetch,
    });
    if (created === null) throw new Error('sender should exist');
    return created;
  }

  async function linkedAccount(language: 'en' | 'uk' | 'ru' = 'en') {
    const seeded = await seedAccountWithSite(db.prisma);
    const accountId = seeded.account.accountId;
    await ensureNotificationSettings(db.prisma, accountId);
    await db.prisma.monitoringSettings.update({
      where: { accountId },
      data: { notificationLanguage: language, timezone: 'Europe/Kyiv' },
    });
    const { code } = await issueLinkCode(db.prisma, accountId, TEST_NOW);
    await consumeLinkCode(db.prisma, code, { chatId: '8001', username: null }, TEST_NOW);
    return { accountId, siteId: seeded.site.id };
  }

  async function rowOf(healthRunId: string) {
    return db.prisma.telegramNotification.findUniqueOrThrow({
      where: { eventKey: `telegram-alert:${healthRunId}` },
    });
  }

  it('sends one message per run, with the run’s alerts that may be sent, in the account language', async () => {
    const { accountId, siteId } = await linkedAccount('ru');
    await seedAlert(db.prisma, { accountId, siteId, healthRunId: 'run-1' });
    await seedAlert(db.prisma, {
      accountId,
      siteId,
      healthRunId: 'run-1',
      kind: 'certificate-invalid',
      metric: [],
    });
    await seedAlert(db.prisma, {
      accountId,
      siteId,
      healthRunId: 'run-1',
      kind: 'site-unavailable',
      notify: false,
    });
    const { calls, fetch } = scriptedFetch([]);
    const telegramSender = sender(fetch);
    expect(await telegramSender.sendRunAlerts(accountId, 'run-1')).toBe('sent');
    expect(await telegramSender.sendRunAlerts(accountId, 'run-1')).toBe('queued');
    expect(await telegramSender.retryDue(20)).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.chatId).toBe('8001');
    expect(calls[0]?.text).toContain('FluxRadar: новые предупреждения для smile.example');
    expect(calls[0]?.text).toContain('истекает через 9 дн.');
    expect(calls[0]?.text).toContain('недействителен');
    expect(calls[0]?.text).not.toContain('недоступен');
    expect(calls[0]?.text).toContain(`${ORIGIN}/monitoring/sites/${siteId}`);
    expect(await rowOf('run-1')).toMatchObject({
      status: 'sent',
      sentAt: TEST_NOW,
      attemptCount: 1,
    });
  });

  it('sends nothing while alerts are off or the chat is not linked', async () => {
    const { accountId, siteId } = await linkedAccount();
    await seedAlert(db.prisma, { accountId, siteId, healthRunId: 'run-2' });
    const { calls, fetch } = scriptedFetch([]);
    await db.prisma.monitoringSettings.update({
      where: { accountId },
      data: { telegramAlertsEnabled: false },
    });
    expect(await sender(fetch).sendRunAlerts(accountId, 'run-2')).toBe('disabled');
    await db.prisma.monitoringSettings.update({
      where: { accountId },
      data: { telegramAlertsEnabled: true },
    });
    await db.prisma.telegramLink.update({
      where: { accountId },
      data: { status: 'unlinked', chatId: null },
    });
    expect(await sender(fetch).sendRunAlerts(accountId, 'run-2')).toBe('not-linked');
    expect(calls).toEqual([]);
    expect(await db.prisma.telegramNotification.count()).toBe(0);
  });

  it('unlinks the chat as blocked on a 403 and stops retrying it', async () => {
    const { accountId, siteId } = await linkedAccount();
    await seedAlert(db.prisma, { accountId, siteId, healthRunId: 'run-3' });
    const { calls, fetch } = scriptedFetch([{ status: 403, body: { ok: false, error_code: 403 } }]);
    const telegramSender = sender(fetch);
    expect(await telegramSender.sendRunAlerts(accountId, 'run-3')).toBe('not-linked');
    expect(await db.prisma.telegramLink.findUniqueOrThrow({ where: { accountId } })).toMatchObject({
      status: 'unlinked',
      chatId: null,
      unlinkedReason: 'blocked',
    });
    expect(await rowOf('run-3')).toMatchObject({ status: 'skipped', lastError: 'blocked' });
    expect(await telegramSender.retryDue(20)).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('waits the retry_after of a 429 before the next attempt', async () => {
    const { accountId, siteId } = await linkedAccount();
    await seedAlert(db.prisma, { accountId, siteId, healthRunId: 'run-4' });
    let clock = TEST_NOW;
    const { calls, fetch } = scriptedFetch([
      { status: 429, body: { ok: false, error_code: 429, parameters: { retry_after: 120 } } },
    ]);
    const telegramSender = sender(fetch, spyLogger().logger, () => clock);
    expect(await telegramSender.sendRunAlerts(accountId, 'run-4')).toBe('queued');
    expect(await rowOf('run-4')).toMatchObject({
      status: 'failed',
      lastError: 'http-429',
      nextAttemptAt: new Date(TEST_NOW.getTime() + 120_000),
    });
    clock = new Date(TEST_NOW.getTime() + 119_000);
    expect(await telegramSender.retryDue(20)).toBe(0);
    clock = new Date(TEST_NOW.getTime() + 120_000);
    expect(await telegramSender.retryDue(20)).toBe(1);
    expect(calls).toHaveLength(2);
    expect(await rowOf('run-4')).toMatchObject({ status: 'sent', attemptCount: 2 });
  });

  it('backs off on other failures, gives up after 5 attempts, and never logs the token', async () => {
    const { accountId, siteId } = await linkedAccount();
    await seedAlert(db.prisma, { accountId, siteId, healthRunId: 'run-5' });
    const { lines, logger } = spyLogger();
    let clock = TEST_NOW;
    const { calls, fetch } = scriptedFetch([
      'throw',
      { status: 500, body: null },
      'throw',
      'throw',
      'throw',
      'throw',
    ]);
    const telegramSender = sender(fetch, logger, () => clock);
    expect(await telegramSender.sendRunAlerts(accountId, 'run-5')).toBe('queued');
    for (let attempt = 0; attempt < 6; attempt += 1) {
      clock = new Date(clock.getTime() + 24 * 60 * 60 * 1000);
      await telegramSender.retryDue(20);
    }
    expect(calls).toHaveLength(5);
    expect(await rowOf('run-5')).toMatchObject({ status: 'failed', attemptCount: 5 });
    expect(lines.filter((line) => line.includes('telegram-send-failed'))).toHaveLength(5);
    expect(lines.join('\n')).not.toContain(TOKEN);
    const row = await rowOf('run-5');
    expect(JSON.stringify(row)).not.toContain(TOKEN);
  });

  it('caps a huge retry_after at an hour and raises a zero one to a second, always a valid date', async () => {
    const { accountId, siteId } = await linkedAccount();
    await seedAlert(db.prisma, { accountId, siteId, healthRunId: 'run-6' });
    await seedAlert(db.prisma, { accountId, siteId, healthRunId: 'run-7' });
    const throttled = (seconds: number) => ({
      status: 429,
      body: { ok: false, error_code: 429, parameters: { retry_after: seconds } },
    });
    const { fetch: hugeFetch } = scriptedFetch([throttled(1e308)]);
    expect(await sender(hugeFetch).sendRunAlerts(accountId, 'run-6')).toBe('queued');
    const capped = await rowOf('run-6');
    expect(capped.nextAttemptAt?.getTime()).toBe(TEST_NOW.getTime() + 60 * 60 * 1000);
    const { fetch: zeroFetch } = scriptedFetch([throttled(0)]);
    expect(await sender(zeroFetch).sendRunAlerts(accountId, 'run-7')).toBe('queued');
    const floored = await rowOf('run-7');
    expect(floored.nextAttemptAt?.getTime()).toBe(TEST_NOW.getTime() + 1000);
  });

  it('counts a 429 as one of the 5 attempts, so a chat that stays throttled still ends', async () => {
    const { accountId, siteId } = await linkedAccount();
    await seedAlert(db.prisma, { accountId, siteId, healthRunId: 'run-8' });
    let clock = TEST_NOW;
    const throttle = {
      status: 429,
      body: { ok: false, error_code: 429, parameters: { retry_after: 1 } },
    };
    const { calls, fetch } = scriptedFetch(Array.from({ length: 8 }, () => throttle));
    const telegramSender = sender(fetch, spyLogger().logger, () => clock);
    expect(await telegramSender.sendRunAlerts(accountId, 'run-8')).toBe('queued');
    for (let attempt = 0; attempt < 7; attempt += 1) {
      clock = new Date(clock.getTime() + 60_000);
      await telegramSender.retryDue(20);
    }
    expect(calls).toHaveLength(5);
    expect(await rowOf('run-8')).toMatchObject({ status: 'failed', attemptCount: 5 });
  });

  it('does not send a queued row from the sweep once alerts were switched off after it was queued', async () => {
    const { accountId, siteId } = await linkedAccount();
    await seedAlert(db.prisma, { accountId, siteId, healthRunId: 'run-9' });
    let clock = TEST_NOW;
    const { calls, fetch } = scriptedFetch([{ status: 500, body: null }]);
    const telegramSender = sender(fetch, spyLogger().logger, () => clock);
    expect(await telegramSender.sendRunAlerts(accountId, 'run-9')).toBe('queued');
    expect(await rowOf('run-9')).toMatchObject({ status: 'failed', attemptCount: 1 });
    await db.prisma.monitoringSettings.update({
      where: { accountId },
      data: { telegramAlertsEnabled: false },
    });
    clock = new Date(clock.getTime() + 24 * 60 * 60 * 1000);
    expect(await telegramSender.retryDue(20)).toBe(0);
    expect(calls).toHaveLength(1);
    expect(await rowOf('run-9')).toMatchObject({ status: 'skipped', lastError: 'disabled' });
  });
});
