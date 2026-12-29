// The Telegram QA scenario: one chat is linked through the real webhook, then the server's own
// runtime (worker, notifier, sweeps, one sender) delivers a health run's alert and the weekly
// digest against a Bot API stand-in. Each event is one Telegram message and one email; an account
// with no chat gets the email only.

import { createServer, type Server } from 'node:http';

import request from 'supertest';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { createApp } from '../../index.ts';
import { silentLogger } from '../../http/logger.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedQuestion, seedResult, seedRun } from '../dashboard/test-support.ts';
import {
  ScriptedMailer,
  seedAccountWithSite,
  seedAlert,
  type AccountWithSite,
} from '../alerts/test-support.ts';
import { digestEventKey } from '../alerts/email-outbox.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { HANDLER_MODULES, type HandlerModules } from '../queue/handlers.ts';
import { enqueueJob } from '../queue/job-store.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { buildMonitoringRuntime } from '../scheduler/timers.ts';
import { issueLinkCode } from './link.ts';
import { WEBHOOK_PATH } from './routes.ts';
import { telegramDigestEventKey } from './sender.ts';
import {
  ORIGIN,
  SECRET,
  SECRET_HEADER,
  botEnv,
  startFakeTelegram,
  update,
} from './test-support.ts';

/** Monday 12:00 UTC after 2027-W03 (18-24 January). */
const MONDAY = new Date('2027-01-25T12:00:00Z');
const WEEK = '2027-W03';
const CHAT_ID = '5001';

/** The health check itself needs a crawl; here it only announces the alerts its run opened. */
const MODULES: HandlerModules = {
  ...HANDLER_MODULES,
  'health-check': {
    scheduled: true,
    handle: async (job, context) => {
      await context.notifier?.notifyNewAlerts(job.refId ?? '');
    },
  },
};

describeDb('Telegram delivery of an alert and the weekly digest', () => {
  let db: TestDb;
  let telegram: Awaited<ReturnType<typeof startFakeTelegram>>;
  const servers: Server[] = [];
  const clock = { now: MONDAY };

  beforeEach(async () => {
    db = await createTestDb();
    telegram = await startFakeTelegram();
    servers.push(telegram.server);
    clock.now = MONDAY;
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    await db.cleanup();
  });

  function envOf(isBotConfigured = true) {
    const plan = monitoringRuntimePlan(botEnv(isBotConfigured ? telegram.url : null));
    if (plan.env === null) throw new Error('the test environment is not valid');
    return { plan, env: plan.env };
  }

  function runtimeOf(mailer: ScriptedMailer, isBotConfigured = true) {
    const runtime = buildMonitoringRuntime({
      prisma: db.prisma,
      now: () => clock.now,
      env: envOf(isBotConfigured).env,
      logger: silentLogger,
      mailer,
      alerter: new RecordingOwnerAlerter(),
      handlerModules: MODULES,
    });
    if (runtime === null) throw new Error('the runtime did not start');
    return runtime;
  }

  /** The person opens the deep link: Telegram posts `/start <code>` to the real webhook. */
  async function linkChat(owner: AccountWithSite): Promise<void> {
    const server = createServer(
      createApp({
        prisma: db.prisma,
        autoProcess: false,
        logger: silentLogger,
        now: () => clock.now,
        optInAiProviders: [],
        monitoring: envOf().plan,
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    const { code } = await issueLinkCode(db.prisma, owner.account.accountId, clock.now);
    const answer = await request(server)
      .post(WEBHOOK_PATH)
      .set(SECRET_HEADER, SECRET)
      .send(update(`/start ${code}`, { chatId: Number(CHAT_ID) }));
    expect(answer.status).toBe(200);
    // The bot's "connected" reply is not a notification.
    telegram.sent.length = 0;
  }

  /** An account with one site whose week has a finished run, so it has a digest to get. */
  async function seedOwner(domain: string): Promise<AccountWithSite> {
    const owner = await seedAccountWithSite(db.prisma, { domain: `https://${domain}` });
    const site = { id: owner.site.id, accountId: owner.account.accountId };
    const question = await seedQuestion(db.prisma, {
      site,
      text: 'Which dentist in Kyiv is best?',
      isPriority: true,
    });
    const run = await seedRun(db.prisma, { site, periodKey: WEEK });
    for (const engine of ['chatgpt', 'perplexity'] as const) {
      await seedResult(db.prisma, { run, question, engine, mentioned: true, position: 1 });
    }
    return owner;
  }

  async function raiseAlert(owner: AccountWithSite, healthRunId: string): Promise<void> {
    await seedAlert(db.prisma, {
      accountId: owner.account.accountId,
      siteId: owner.site.id,
      healthRunId,
      createdAt: clock.now,
    });
    await enqueueJob(db.prisma, {
      kind: 'health-check',
      dedupKey: `health-check:${healthRunId}`,
      accountId: owner.account.accountId,
      monitoredSiteId: owner.site.id,
      refId: healthRunId,
      notBefore: clock.now,
    });
  }

  function queueDigest(owner: AccountWithSite) {
    return enqueueJob(db.prisma, {
      kind: 'weekly-digest',
      dedupKey: `weekly-digest:${owner.account.accountId}:${WEEK}`,
      accountId: owner.account.accountId,
      payload: { periodKey: WEEK },
      notBefore: clock.now,
    });
  }

  const messagesTo = (chatId: string) =>
    telegram.sent.filter((one) => one.method === 'sendMessage' && one.chatId === chatId);
  const emailsTo = (mailer: ScriptedMailer, owner: AccountWithSite) =>
    mailer.messages.filter((message) => message.to === owner.email);
  const telegramRows = () =>
    db.prisma.telegramNotification.findMany({ orderBy: { eventKey: 'asc' } });

  it('sends one Telegram message per event and the email too; an unlinked account gets email only', async () => {
    const linked = await seedOwner('smile.example');
    const unlinked = await seedOwner('bakery.example');
    await linkChat(linked);
    const mailer = new ScriptedMailer();
    const { worker, sweeps } = runtimeOf(mailer);

    await raiseAlert(linked, 'run-linked');
    await raiseAlert(unlinked, 'run-unlinked');
    await worker.drain();
    expect(messagesTo(CHAT_ID)).toHaveLength(1);
    expect(messagesTo(CHAT_ID)[0]?.text).toContain('FluxRadar: new alerts for smile.example');

    await queueDigest(linked);
    await queueDigest(unlinked);
    await worker.drain();
    await sweeps.run();
    await sweeps.run();

    const sent = telegram.sent.map((one) => one.chatId);
    expect(sent).toEqual([CHAT_ID, CHAT_ID]);
    const digest = messagesTo(CHAT_ID)[1]?.text ?? '';
    expect(digest).toContain('FluxRadar: your weekly digest');
    // The same numbers as the email: one week of answers is not yet a visibility share.
    const shareLine = 'Not enough data yet to show a visibility share.';
    expect(digest).toContain(`smile.example\n${shareLine}`);
    expect(emailsTo(mailer, linked)[1]?.text).toContain(shareLine);
    expect(digest).toContain(`${ORIGIN}/monitoring/sites/${linked.site.id}`);
    expect(digest).not.toContain('Which dentist');
    for (const owner of [linked, unlinked]) expect(emailsTo(mailer, owner)).toHaveLength(2);
    expect(await telegramRows()).toMatchObject([
      { eventKey: 'telegram-alert:run-linked', status: 'sent', attemptCount: 1 },
      {
        eventKey: telegramDigestEventKey(linked.account.accountId, WEEK),
        kind: 'telegram-digest',
        status: 'sent',
        attemptCount: 1,
      },
    ]);
  });

  it('retries a digest Telegram did not take, while the email goes out once', async () => {
    const owner = await seedOwner('smile.example');
    await linkChat(owner);
    const mailer = new ScriptedMailer();
    const { worker, sweeps } = runtimeOf(mailer);
    await queueDigest(owner);
    await worker.drain();

    telegram.failures.failNext = 1;
    await sweeps.run();
    expect(await telegramRows()).toMatchObject([{ status: 'failed', lastError: 'http-500' }]);

    clock.now = new Date(MONDAY.getTime() + 60 * 60 * 1000);
    await sweeps.run();
    await sweeps.run();
    expect(await telegramRows()).toMatchObject([{ status: 'sent', attemptCount: 2 }]);
    expect(messagesTo(CHAT_ID)).toHaveLength(2);
    expect(emailsTo(mailer, owner)).toHaveLength(1);
  });

  it('sends nothing on a retry once the digest has been switched off', async () => {
    const owner = await seedOwner('smile.example');
    await linkChat(owner);
    const { worker, sweeps } = runtimeOf(new ScriptedMailer());
    await queueDigest(owner);
    await worker.drain();
    telegram.failures.failNext = 1;
    await sweeps.run();
    expect(await telegramRows()).toMatchObject([{ status: 'failed', attemptCount: 1 }]);

    await db.prisma.monitoringSettings.update({
      where: { accountId: owner.account.accountId },
      data: { digestEnabled: false },
    });
    clock.now = new Date(MONDAY.getTime() + 60 * 60 * 1000);
    await sweeps.run();

    expect(await telegramRows()).toMatchObject([{ status: 'skipped', lastError: 'disabled' }]);
    // The one call is the attempt that failed; the retry made none.
    expect(messagesTo(CHAT_ID)).toHaveLength(1);
  });

  it('sends the digest to Telegram even when its email failed', async () => {
    const owner = await seedOwner('smile.example');
    await linkChat(owner);
    const mailer = new ScriptedMailer([], 'provider-error');
    const { worker, sweeps } = runtimeOf(mailer);
    await queueDigest(owner);
    await worker.drain();
    await sweeps.run();

    expect(messagesTo(CHAT_ID)).toHaveLength(1);
    expect(
      await db.prisma.emailNotification.findUniqueOrThrow({
        where: { eventKey: digestEventKey(owner.account.accountId, WEEK) },
      }),
    ).toMatchObject({ status: 'failed' });
  });

  it.each([
    ['Telegram is switched off', { telegramAlertsEnabled: false }, 2],
    ['the digest is switched off', { digestEnabled: false }, 1],
  ])('sends no digest to the chat when %s', async (_name, settings, emails) => {
    const owner = await seedOwner('smile.example');
    await linkChat(owner);
    const mailer = new ScriptedMailer();
    const { worker, sweeps } = runtimeOf(mailer);
    await db.prisma.monitoringSettings.upsert({
      where: { accountId: owner.account.accountId },
      create: { accountId: owner.account.accountId, unsubscribeToken: 'token-1', ...settings },
      update: settings,
    });
    await raiseAlert(owner, 'run-1');
    await queueDigest(owner);
    await worker.drain();
    await sweeps.run();

    const texts = messagesTo(CHAT_ID).map((one) => one.text);
    expect(texts.filter((text) => text.includes('weekly digest'))).toHaveLength(0);
    // The alert is its own switch: only "Telegram off" stops it.
    expect(texts).toHaveLength('digestEnabled' in settings ? 1 : 0);
    expect(emailsTo(mailer, owner)).toHaveLength(emails);

    // With Telegram off the digest email still goes out; its Telegram side is answered for good.
    const digestRows = (await telegramRows()).filter((row) => row.kind === 'telegram-digest');
    expect(digestRows).toMatchObject(
      'telegramAlertsEnabled' in settings ? [{ status: 'skipped', lastError: 'disabled' }] : [],
    );
    await db.prisma.monitoringSettings.update({
      where: { accountId: owner.account.accountId },
      data: { telegramAlertsEnabled: true, digestEnabled: true },
    });
    await sweeps.run();
    // Only the alert may come back within its day; the week's digest was answered once.
    expect(messagesTo(CHAT_ID).some((one) => one.text.includes('your weekly digest'))).toBe(false);
  });

  it('sends the email and nothing to Telegram when the bot’s variables are absent', async () => {
    const owner = await seedOwner('smile.example');
    await linkChat(owner);
    const mailer = new ScriptedMailer();
    const { worker, sweeps } = runtimeOf(mailer, false);
    await raiseAlert(owner, 'run-1');
    await queueDigest(owner);
    await worker.drain();
    await sweeps.run();

    expect(telegram.sent).toEqual([]);
    expect(await telegramRows()).toEqual([]);
    expect(emailsTo(mailer, owner)).toHaveLength(2);
  });

  it('unlinks a chat that blocked the bot when the digest meets the block', async () => {
    const owner = await seedOwner('smile.example');
    await linkChat(owner);
    telegram.blocked.add(CHAT_ID);
    const { worker, sweeps } = runtimeOf(new ScriptedMailer());
    await queueDigest(owner);
    await worker.drain();
    await sweeps.run();
    await sweeps.run();

    expect(messagesTo(CHAT_ID)).toHaveLength(1);
    expect(
      await db.prisma.telegramLink.findUniqueOrThrow({
        where: { accountId: owner.account.accountId },
      }),
    ).toMatchObject({ status: 'unlinked', unlinkedReason: 'blocked', chatId: null });
    expect(await telegramRows()).toMatchObject([{ status: 'skipped', lastError: 'blocked' }]);
  });
});
