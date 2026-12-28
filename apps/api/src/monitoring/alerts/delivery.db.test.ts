import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NotConfiguredMailer,
  ResendMailer,
  type EmailMessage,
  type SendOptions,
} from '../../email/mailer.ts';
import type { ApiLogger } from '../../http/logger.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { TELEGRAM_DIGEST_KIND, telegramDigestEventKey } from '../telegram/sender.ts';
import { alertsOfRun } from './alert-email-build.ts';
import { createAlertNotifier, runNotificationSweeps } from './delivery.ts';
import {
  EMAIL_LEASE_MS,
  EMAIL_MAX_ATTEMPTS,
  EMAIL_RETRY_BASE_MS,
  EMAIL_SWEEP_BATCH,
  alertEventKey,
  claimNextDueRow,
  enqueueOutboxRows,
} from './email-outbox.ts';
import {
  ScriptedMailer,
  TEST_NOW,
  deliveryDeps,
  fakeTelegram,
  seedAccountWithSite,
  seedAlert,
} from './test-support.ts';

/** A mailer whose first send takes as long as `beforeFirstSend` does, as a slow provider would. */
class SlowFirstSendMailer extends ScriptedMailer {
  private slow = true;
  constructor(private readonly beforeFirstSend: () => Promise<void>) {
    super();
  }

  override async send(message: EmailMessage, options?: SendOptions) {
    if (this.slow) {
      this.slow = false;
      await this.beforeFirstSend();
    }
    return super.send(message, options);
  }
}

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

describe('alert delivery', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function seedRun(runId: string, count = 1) {
    const owner = await seedAccountWithSite(db.prisma);
    for (let index = 0; index < count; index += 1) {
      await seedAlert(db.prisma, {
        accountId: owner.account.accountId,
        siteId: owner.site.id,
        healthRunId: runId,
        kind: index === 0 ? 'certificate-expiring' : 'site-unavailable',
        metric: index === 0 ? [{ name: 'daysLeft', value: 9 }] : [],
      });
    }
    return owner;
  }

  const rowOf = (runId: string) =>
    db.prisma.emailNotification.findUnique({ where: { eventKey: alertEventKey(runId) } });

  it('writes the row as pending explicitly: the column default would read as sent', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    expect(
      await enqueueOutboxRows(
        db.prisma,
        [
          {
            accountId: owner.account.accountId,
            eventKey: 'monitoring-alert:r0',
            kind: 'monitoring-alert',
            detail: 'r0',
          },
        ],
        TEST_NOW,
      ),
    ).toBe(1);
    const row = await db.prisma.emailNotification.findUniqueOrThrow({
      where: { eventKey: 'monitoring-alert:r0' },
    });
    expect(row).toMatchObject({ status: 'pending', attemptCount: 0, sentAt: null });
    // Writing the same key again adds nothing and changes nothing.
    expect(
      await enqueueOutboxRows(
        db.prisma,
        [
          {
            accountId: owner.account.accountId,
            eventKey: 'monitoring-alert:r0',
            kind: 'monitoring-alert',
            detail: 'r0',
          },
        ],
        TEST_NOW,
      ),
    ).toBe(0);
  });

  it('sends one email per site per run on the fast path, listing every notified alert', async () => {
    const owner = await seedRun('run-1', 2);
    await seedAlert(db.prisma, {
      accountId: owner.account.accountId,
      siteId: owner.site.id,
      healthRunId: 'run-1',
      kind: 'ttfb-regressed',
      notify: false,
    });
    const mailer = new ScriptedMailer();
    await createAlertNotifier(deliveryDeps(db.prisma, { mailer })).notifyNewAlerts('run-1');

    expect(mailer.messages).toHaveLength(1);
    const [message] = mailer.messages;
    expect(message?.to).toBe(owner.email);
    expect(message?.text).toContain('9 days');
    expect(message?.text).toContain('did not answer');
    // The alert held back by the daily cap is not in the email.
    expect(message?.text).not.toContain('response time');
    expect(message?.headers?.['List-Unsubscribe']).toMatch(
      /\/api\/monitoring\/unsubscribe\?token=[\w-]{43}&kind=alerts>$/,
    );
    expect(message?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(await rowOf('run-1')).toMatchObject({
      status: 'sent',
      kind: 'monitoring-alert',
      attemptCount: 1,
      lastError: null,
    });
  });

  it('sends one email under concurrent notifiers and sweeps', async () => {
    await seedRun('run-2');
    const mailer = new ScriptedMailer();
    const deps = deliveryDeps(db.prisma, { mailer });
    const notifier = createAlertNotifier(deps);
    await Promise.all([
      notifier.notifyNewAlerts('run-2'),
      notifier.notifyNewAlerts('run-2'),
      runNotificationSweeps(deps),
      runNotificationSweeps(deps),
    ]);
    expect(mailer.messages).toHaveLength(1);
    expect(await db.prisma.emailNotification.count({ where: { kind: 'monitoring-alert' } })).toBe(
      1,
    );
  });

  it('the sweep queues a run that was missed, and skips held back, resolved and older alerts', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    const base = { accountId: owner.account.accountId, siteId: owner.site.id };
    await seedAlert(db.prisma, {
      ...base,
      healthRunId: 'missed',
      createdAt: new Date(TEST_NOW.getTime() - 3 * HOUR_MS),
    });
    await seedAlert(db.prisma, { ...base, healthRunId: 'held-back', notify: false });
    await seedAlert(db.prisma, {
      ...base,
      healthRunId: 'resolved',
      resolvedAt: new Date(TEST_NOW.getTime() - HOUR_MS),
    });
    await seedAlert(db.prisma, {
      ...base,
      healthRunId: 'old',
      createdAt: new Date(TEST_NOW.getTime() - 25 * HOUR_MS),
    });
    const mailer = new ScriptedMailer();
    const result = await runNotificationSweeps(deliveryDeps(db.prisma, { mailer }));

    expect(result).toEqual({ email: 1, telegram: 0 });
    expect(mailer.messages).toHaveLength(1);
    const keys = (await db.prisma.emailNotification.findMany({ select: { eventKey: true } })).map(
      (row) => row.eventKey,
    );
    expect(keys).toEqual([alertEventKey('missed')]);
  });

  it('sends nothing, and writes no row, for an account that turned alert emails off', async () => {
    const owner = await seedRun('run-off');
    await db.prisma.monitoringSettings.create({
      data: {
        accountId: owner.account.accountId,
        emailAlertsEnabled: false,
        unsubscribeToken: 'x'.repeat(43),
      },
    });
    const mailer = new ScriptedMailer();
    const deps = deliveryDeps(db.prisma, { mailer });
    await createAlertNotifier(deps).notifyNewAlerts('run-off');
    await runNotificationSweeps(deps);
    expect(mailer.attempts).toHaveLength(0);
    expect(await db.prisma.emailNotification.count()).toBe(0);
  });

  it('records a mailer that is not configured as failed with that reason, and retries it', async () => {
    const owner = await seedRun('run-nc');
    const clock = { now: TEST_NOW };
    await createAlertNotifier(
      deliveryDeps(db.prisma, { mailer: new NotConfiguredMailer(), clock }),
    ).notifyNewAlerts('run-nc');
    expect(await rowOf('run-nc')).toMatchObject({
      status: 'failed',
      lastError: 'not-configured',
      attemptCount: 1,
      sentAt: null,
    });
    expect((await rowOf('run-nc'))?.nextAttemptAt.getTime()).toBe(
      TEST_NOW.getTime() + EMAIL_RETRY_BASE_MS,
    );

    // Not due yet: nothing is tried.
    const mailer = new ScriptedMailer();
    expect(await runNotificationSweeps(deliveryDeps(db.prisma, { mailer, clock }))).toEqual({
      email: 0,
      telegram: 0,
    });
    expect(mailer.attempts).toHaveLength(0);

    clock.now = new Date(TEST_NOW.getTime() + EMAIL_RETRY_BASE_MS);
    expect(await runNotificationSweeps(deliveryDeps(db.prisma, { mailer, clock }))).toEqual({
      email: 1,
      telegram: 0,
    });
    expect(mailer.messages[0]?.to).toBe(owner.email);
    expect(await rowOf('run-nc')).toMatchObject({
      status: 'sent',
      attemptCount: 2,
      lastError: null,
    });
  });

  it('backs off 15, 30, 60 and 120 minutes and gives up after five attempts', async () => {
    await seedRun('run-fail');
    const clock = { now: TEST_NOW };
    const mailer = new ScriptedMailer([], 'provider-error');
    const deps = () => deliveryDeps(db.prisma, { mailer, clock });
    await createAlertNotifier(deps()).notifyNewAlerts('run-fail');
    const delays: number[] = [];
    for (let attempt = 1; attempt < EMAIL_MAX_ATTEMPTS; attempt += 1) {
      const row = await rowOf('run-fail');
      expect(row).toMatchObject({
        status: 'failed',
        attemptCount: attempt,
        lastError: 'provider-error',
      });
      delays.push((row?.nextAttemptAt.getTime() ?? 0) - clock.now.getTime());
      clock.now = row?.nextAttemptAt ?? clock.now;
      await runNotificationSweeps(deps());
    }
    expect(delays).toEqual([15, 30, 60, 120].map((minutes) => minutes * MINUTE_MS));
    expect(await rowOf('run-fail')).toMatchObject({
      status: 'failed',
      attemptCount: EMAIL_MAX_ATTEMPTS,
    });
    // Five attempts is all there is: a later sweep does not try again.
    clock.now = new Date(clock.now.getTime() + 24 * HOUR_MS);
    await runNotificationSweeps(deps());
    expect(mailer.attempts).toHaveLength(EMAIL_MAX_ATTEMPTS);
    expect(mailer.messages).toHaveLength(0);
  });

  it('treats a provider that throws as a failed attempt and keeps the address out of the row', async () => {
    await seedRun('run-throw');
    await createAlertNotifier(
      deliveryDeps(db.prisma, { mailer: new ScriptedMailer(['throw']) }),
    ).notifyNewAlerts('run-throw');
    const row = await rowOf('run-throw');
    expect(row).toMatchObject({ status: 'failed', lastError: 'provider-error' });
    expect(JSON.stringify(row)).not.toContain('@');
  });

  it('claims only the two monitoring kinds, whatever else is pending in the table', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await db.prisma.emailNotification.create({
      data: {
        accountId: owner.account.accountId,
        eventKey: 'subscription-renewal-reminder:x',
        kind: 'subscription-renewal-reminder',
        status: 'pending',
        nextAttemptAt: new Date(TEST_NOW.getTime() - HOUR_MS),
      },
    });
    const mailer = new ScriptedMailer();
    expect(await claimNextDueRow(db.prisma, TEST_NOW)).toBeNull();
    await runNotificationSweeps(deliveryDeps(db.prisma, { mailer }));
    expect(mailer.attempts).toHaveLength(0);
    expect(
      await db.prisma.emailNotification.findUniqueOrThrow({
        where: { eventKey: 'subscription-renewal-reminder:x' },
      }),
    ).toMatchObject({ status: 'pending', attemptCount: 0, leaseUntil: null });
  });

  it('holds a lease for two minutes: a second sweep leaves a claimed row alone, then takes it over', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await seedAlert(db.prisma, {
      accountId: owner.account.accountId,
      siteId: owner.site.id,
      healthRunId: 'run-lease',
    });
    await enqueueOutboxRows(
      db.prisma,
      [
        {
          accountId: owner.account.accountId,
          eventKey: alertEventKey('run-lease'),
          kind: 'monitoring-alert',
          detail: 'run-lease',
        },
      ],
      TEST_NOW,
    );
    const claimed = await claimNextDueRow(db.prisma, TEST_NOW);
    expect(claimed?.attemptCount).toBe(1);
    expect((await rowOf('run-lease'))?.leaseUntil?.getTime()).toBe(
      TEST_NOW.getTime() + EMAIL_LEASE_MS,
    );
    // The worker that holds it dies. Inside the lease nobody else sends it.
    expect(
      await claimNextDueRow(db.prisma, new Date(TEST_NOW.getTime() + EMAIL_LEASE_MS - 1)),
    ).toBeNull();
    const clock = { now: new Date(TEST_NOW.getTime() + EMAIL_LEASE_MS) };
    const mailer = new ScriptedMailer();
    expect(await runNotificationSweeps(deliveryDeps(db.prisma, { mailer, clock }))).toEqual({
      email: 1,
      telegram: 0,
    });
    expect(await rowOf('run-lease')).toMatchObject({ status: 'sent', attemptCount: 2 });
  });

  it('re-renders from the alert rows and the settings at each attempt', async () => {
    const owner = await seedRun('run-rerender');
    const clock = { now: TEST_NOW };
    await createAlertNotifier(
      deliveryDeps(db.prisma, { mailer: new ScriptedMailer(['provider-error']), clock }),
    ).notifyNewAlerts('run-rerender');
    // Between the attempts the customer switches language and another alert is stored for the run.
    await db.prisma.monitoringSettings.update({
      where: { accountId: owner.account.accountId },
      data: { notificationLanguage: 'uk' },
    });
    await seedAlert(db.prisma, {
      accountId: owner.account.accountId,
      siteId: owner.site.id,
      healthRunId: 'run-rerender',
      kind: 'certificate-invalid',
    });
    clock.now = new Date(TEST_NOW.getTime() + EMAIL_RETRY_BASE_MS);
    const mailer = new ScriptedMailer();
    await runNotificationSweeps(deliveryDeps(db.prisma, { mailer, clock }));
    const text = mailer.messages[0]?.text ?? '';
    expect(text).toContain('Нові попередження');
    expect(text.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(2);
  });

  it('skips a pending row whose customer opted out in the meantime', async () => {
    const owner = await seedRun('run-optout');
    const clock = { now: TEST_NOW };
    await createAlertNotifier(
      deliveryDeps(db.prisma, { mailer: new ScriptedMailer(['provider-error']), clock }),
    ).notifyNewAlerts('run-optout');
    await db.prisma.monitoringSettings.update({
      where: { accountId: owner.account.accountId },
      data: { emailAlertsEnabled: false },
    });
    clock.now = new Date(TEST_NOW.getTime() + EMAIL_RETRY_BASE_MS);
    const mailer = new ScriptedMailer();
    await runNotificationSweeps(deliveryDeps(db.prisma, { mailer, clock }));
    expect(mailer.attempts).toHaveLength(0);
    expect(await rowOf('run-optout')).toMatchObject({
      status: 'skipped',
      lastError: 'email-alerts-disabled',
    });
  });

  it('claims each row right before its send: a slow send leaves no later row on a stale lease', async () => {
    const owners = [];
    for (const runId of ['slow-1', 'slow-2', 'slow-3']) owners.push(await seedRun(runId));
    const clock = { now: TEST_NOW };
    const secondMailer = new ScriptedMailer();
    const secondSweep = () =>
      runNotificationSweeps(deliveryDeps(db.prisma, { mailer: secondMailer, clock })).then(
        () => undefined,
      );
    // While the first send hangs, longer than a lease, another worker sweeps.
    const firstMailer = new SlowFirstSendMailer(async () => {
      clock.now = new Date(TEST_NOW.getTime() + EMAIL_LEASE_MS + 1000);
      await secondSweep();
    });
    await runNotificationSweeps(deliveryDeps(db.prisma, { mailer: firstMailer, clock }));

    const mailed = [...firstMailer.messages, ...secondMailer.messages].map((message) => message.to);
    // The row whose send hung may go out twice (its lease did run out); no other row does.
    expect(firstMailer.messages).toHaveLength(1);
    expect(mailed).toHaveLength(4);
    for (const owner of owners) {
      expect(mailed.filter((to) => to === owner.email).length).toBeGreaterThanOrEqual(1);
    }
  });

  it('sends the row’s event key to the mailer as the idempotency key, on the first try and on retries', async () => {
    await seedRun('run-idem');
    const clock = { now: TEST_NOW };
    const mailer = new ScriptedMailer(['provider-error']);
    await createAlertNotifier(deliveryDeps(db.prisma, { mailer, clock })).notifyNewAlerts(
      'run-idem',
    );
    clock.now = new Date(TEST_NOW.getTime() + EMAIL_RETRY_BASE_MS);
    await runNotificationSweeps(deliveryDeps(db.prisma, { mailer, clock }));
    expect(mailer.idempotencyKeys).toEqual([alertEventKey('run-idem'), alertEventKey('run-idem')]);
  });

  it('marks a row sent, with a distinct reason, when the provider says its key was already used', async () => {
    const owner = await seedRun('run-dup');
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          statusCode: 409,
          name: 'invalid_idempotent_request',
          message: 'Same idempotency key used with a different request payload.',
        }),
        { status: 409 },
      ),
    );
    const mailer = new ResendMailer({
      apiKey: 'test-key',
      from: 'FluxRadar <m@example.com>',
      fetcher,
    });
    const warnings: string[] = [];
    const logger: ApiLogger = {
      info: () => undefined,
      warn: (message) => void warnings.push(message),
      error: () => undefined,
    };
    const deps = deliveryDeps(db.prisma, { mailer, logger });
    await createAlertNotifier(deps).notifyNewAlerts('run-dup');
    await runNotificationSweeps(deps);

    const row = await db.prisma.emailNotification.findFirstOrThrow({
      where: { accountId: owner.account.accountId, eventKey: alertEventKey('run-dup') },
    });
    expect(row).toMatchObject({ status: 'sent', lastError: 'idempotent-duplicate' });
    expect(row.sentAt).not.toBeNull();
    // One request, never retried to failure; one log line.
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(
      warnings.filter((message) => message === 'monitoring.email-idempotent-duplicate'),
    ).toHaveLength(1);
  });

  it('takes a monitoring row even when more than a batch of other-kind rows is pending before it', async () => {
    const owner = await seedRun('run-behind-others');
    await db.prisma.emailNotification.createMany({
      data: Array.from({ length: 25 }, (_, index) => ({
        accountId: owner.account.accountId,
        eventKey: `subscription-renewal-reminder:flood-${index}`,
        kind: 'subscription-renewal-reminder',
        status: 'pending',
        nextAttemptAt: new Date(TEST_NOW.getTime() - 5 * HOUR_MS),
      })),
    });
    await enqueueOutboxRows(
      db.prisma,
      [
        {
          accountId: owner.account.accountId,
          eventKey: alertEventKey('run-behind-others'),
          kind: 'monitoring-alert',
          detail: 'run-behind-others',
        },
      ],
      TEST_NOW,
    );
    const claimed = await claimNextDueRow(db.prisma, TEST_NOW);
    expect(claimed?.eventKey).toBe(alertEventKey('run-behind-others'));
    expect(await claimNextDueRow(db.prisma, TEST_NOW)).toBeNull();
    expect(
      await db.prisma.emailNotification.count({
        where: { kind: 'subscription-renewal-reminder', attemptCount: 0, leaseUntil: null },
      }),
    ).toBe(25);
  });

  describe('what the sweep reads', () => {
    const floodOf = (
      owner: Awaited<ReturnType<typeof seedAccountWithSite>>,
      runId: string,
      count: number,
      notify: boolean,
    ) =>
      db.prisma.alert.createMany({
        data: Array.from({ length: count }, (_, index) => ({
          accountId: owner.account.accountId,
          monitoredSiteId: owner.site.id,
          kind: 'certificate-expiring',
          dedupKey: `flood:${runId}:${index}`,
          severity: 'warning',
          createdAt: new Date(TEST_NOW.getTime() - 5 * HOUR_MS),
          payloadJson: JSON.stringify({ domain: 'smile.example', healthRunId: runId, notify }),
        })),
      });

    it('is not hidden by a busy day: the newest notified run is read first', async () => {
      const owner = await seedAccountWithSite(db.prisma);
      await floodOf(owner, 'flood-run', 501, true);
      await seedAlert(db.prisma, {
        accountId: owner.account.accountId,
        siteId: owner.site.id,
        healthRunId: 'fresh-run',
      });
      const mailer = new ScriptedMailer();
      await runNotificationSweeps(deliveryDeps(db.prisma, { mailer }));
      expect(await rowOf('fresh-run')).toMatchObject({ status: 'sent' });
    });

    it('reads only alerts that may be sent: held-back alerts cannot crowd a run out', async () => {
      const owner = await seedAccountWithSite(db.prisma);
      await floodOf(owner, 'held-run', 505, false);
      await seedAlert(db.prisma, {
        accountId: owner.account.accountId,
        siteId: owner.site.id,
        healthRunId: 'sendable-run',
        createdAt: new Date(TEST_NOW.getTime() - 6 * HOUR_MS),
      });
      await runNotificationSweeps(deliveryDeps(db.prisma, { mailer: new ScriptedMailer() }));
      expect(await rowOf('sendable-run')).toMatchObject({ status: 'sent' });
      expect(await rowOf('held-run')).toBeNull();
    });

    it('finds a run’s alerts by its site and start, not by scanning every alert', async () => {
      const owner = await seedAccountWithSite(db.prisma);
      const other = await seedAccountWithSite(db.prisma);
      const base = { accountId: owner.account.accountId, siteId: owner.site.id };
      const inRun = await seedAlert(db.prisma, { ...base, healthRunId: 'scoped' });
      // Same run id in the payload, but another site's alert, and one far older than the run's
      // start (more than the day of clock-skew margin).
      await seedAlert(db.prisma, {
        accountId: other.account.accountId,
        siteId: other.site.id,
        healthRunId: 'scoped',
      });
      await seedAlert(db.prisma, {
        ...base,
        healthRunId: 'scoped',
        createdAt: new Date(TEST_NOW.getTime() - 3 * 24 * HOUR_MS),
      });
      const found = await alertsOfRun(db.prisma, 'scoped');
      expect(found.map(({ row }) => row.id)).toEqual([inRun.id]);
      expect(await alertsOfRun(db.prisma, 'no-such-run')).toEqual([]);
    });

    it('still finds an alert stamped slightly before the run started (clock skew)', async () => {
      const owner = await seedAccountWithSite(db.prisma);
      const base = { accountId: owner.account.accountId, siteId: owner.site.id };
      const onTime = await seedAlert(db.prisma, { ...base, healthRunId: 'skewed' });
      const run = await db.prisma.healthRun.findUniqueOrThrow({ where: { id: 'skewed' } });
      const startedAt = run.startedAt ?? run.createdAt;
      const early = await seedAlert(db.prisma, {
        ...base,
        healthRunId: 'skewed',
        createdAt: new Date(startedAt.getTime() - 5 * MINUTE_MS),
      });
      const found = await alertsOfRun(db.prisma, 'skewed');
      expect(found.map(({ row }) => row.id).sort()).toEqual([early.id, onTime.id].sort());
    });
  });

  describe('Telegram', () => {
    it('is enqueued only through the sender it was given, once per run, and never with none', async () => {
      const owner = await seedRun('run-tg');
      const telegram = fakeTelegram();
      await createAlertNotifier(deliveryDeps(db.prisma, { telegram })).notifyNewAlerts('run-tg');
      expect(telegram.sent).toEqual([
        { accountId: owner.account.accountId, healthRunId: 'run-tg' },
      ]);
      await createAlertNotifier(deliveryDeps(db.prisma, { telegram: null })).notifyNewAlerts(
        'run-tg',
      );
      expect(telegram.sent).toHaveLength(1);
    });

    it('is offered a missed run by the sweep, and its retries are the sender’s retryDue', async () => {
      const owner = await seedRun('run-tg-missed');
      const telegram = fakeTelegram();
      const result = await runNotificationSweeps(
        deliveryDeps(db.prisma, { telegram, mailer: new ScriptedMailer() }),
      );
      expect(telegram.sent).toEqual([
        { accountId: owner.account.accountId, healthRunId: 'run-tg-missed' },
      ]);
      expect(telegram.retryCalls).toBe(1);
      expect(result.telegram).toBe(3);
      // A run that already has its Telegram row is not offered again.
      await db.prisma.telegramLink.create({
        data: { accountId: owner.account.accountId, status: 'linked', chatId: '1' },
      });
      const link = await db.prisma.telegramLink.findUniqueOrThrow({
        where: { accountId: owner.account.accountId },
      });
      await db.prisma.telegramNotification.create({
        data: {
          accountId: owner.account.accountId,
          telegramLinkId: link.id,
          eventKey: 'telegram-alert:run-tg-missed',
          kind: 'alert',
        },
      });
      await runNotificationSweeps(
        deliveryDeps(db.prisma, { telegram, mailer: new ScriptedMailer() }),
      );
      expect(telegram.sent).toHaveLength(1);
    });

    /** An account with a linked chat whose digest email of the week has gone out. */
    async function seedSentDigest(n: number, emailAt: Date = TEST_NOW): Promise<void> {
      const account = await db.prisma.account.create({
        data: { email: `digest-${n}@example.com`, passwordHash: 'test-hash' },
      });
      await db.prisma.telegramLink.create({
        data: { accountId: account.id, status: 'linked', chatId: String(n + 1) },
      });
      await db.prisma.emailNotification.create({
        data: {
          accountId: account.id,
          eventKey: `monitoring-digest:${account.id}:2027-W02`,
          kind: 'monitoring-digest',
          detail: '2027-W02',
          status: 'sent',
          nextAttemptAt: emailAt,
        },
      });
    }

    /** Writes each offered digest's row, as the real sender does. */
    function recordingTelegram() {
      const fake = fakeTelegram();
      return {
        ...fake,
        sendDigest: async (accountId: string, isoWeek: string) => {
          const link = await db.prisma.telegramLink.findUniqueOrThrow({ where: { accountId } });
          await db.prisma.telegramNotification.create({
            data: {
              accountId,
              telegramLinkId: link.id,
              eventKey: telegramDigestEventKey(accountId, isoWeek),
              kind: TELEGRAM_DIGEST_KIND,
              status: 'sent',
              nextAttemptAt: TEST_NOW,
            },
          });
          return fake.sendDigest(accountId, isoWeek);
        },
      };
    }

    it('offers at most one batch of digests per tick, and reaches the rest on the next', async () => {
      const extra = 2;
      for (let n = 0; n < EMAIL_SWEEP_BATCH + extra; n += 1) await seedSentDigest(n);
      const telegram = recordingTelegram();
      const sweep = () =>
        runNotificationSweeps(deliveryDeps(db.prisma, { telegram, mailer: new ScriptedMailer() }));

      await sweep();
      expect(telegram.digests).toHaveLength(EMAIL_SWEEP_BATCH);
      await sweep();
      await sweep();
      expect(telegram.digests).toHaveLength(EMAIL_SWEEP_BATCH + extra);
      expect(new Set(telegram.digests.map((one) => one.accountId)).size).toBe(
        EMAIL_SWEEP_BATCH + extra,
      );
    });

    // The second case sits past a day and a quarter: the latest retry keeps the email rows offered
    // about 32 hours after they were queued, and the Telegram rows must be left out all that time.
    it.each([
      { retriedAfter: 5, sweptAfter: 26 },
      { retriedAfter: 7, sweptAfter: 30 },
    ])('keeps digests offered $sweptAfter hours ago out of the batch', async (hours) => {
      const hoursLater = (hours: number) => new Date(TEST_NOW.getTime() + hours * HOUR_MS);
      for (let n = 0; n < EMAIL_SWEEP_BATCH; n += 1) await seedSentDigest(n);
      const telegram = recordingTelegram();
      const sweepAt = (at: Date) =>
        runNotificationSweeps(
          deliveryDeps(db.prisma, { telegram, mailer: new ScriptedMailer(), clock: { now: at } }),
        );
      await sweepAt(TEST_NOW);
      expect(telegram.digests).toHaveLength(EMAIL_SWEEP_BATCH);

      // Each email row is retried past its Telegram row and stays inside the 24-hour offer window;
      // one more account's digest is queued after them.
      await db.prisma.emailNotification.updateMany({
        data: { nextAttemptAt: hoursLater(hours.retriedAfter) },
      });
      await seedSentDigest(EMAIL_SWEEP_BATCH, hoursLater(20));
      await sweepAt(hoursLater(hours.sweptAfter));

      expect(telegram.digests).toHaveLength(EMAIL_SWEEP_BATCH + 1);
    });

    it.each([
      { name: 'last week’s digest', ageMs: 7 * 24 * HOUR_MS - 5 * MINUTE_MS },
      { name: 'a late weekly job’s digest, 3 days ago', ageMs: 3 * 24 * HOUR_MS },
    ])('offers this week’s digest on the first sweep after $name', async ({ ageMs }) => {
      await seedSentDigest(0);
      const link = await db.prisma.telegramLink.findFirstOrThrow();
      const offeredAt = new Date(TEST_NOW.getTime() - ageMs);
      await db.prisma.telegramNotification.create({
        data: {
          accountId: link.accountId,
          telegramLinkId: link.id,
          eventKey: telegramDigestEventKey(link.accountId, '2027-W01'),
          kind: TELEGRAM_DIGEST_KIND,
          status: 'sent',
          createdAt: offeredAt,
          nextAttemptAt: offeredAt,
          sentAt: offeredAt,
        },
      });
      const telegram = recordingTelegram();

      await runNotificationSweeps(
        deliveryDeps(db.prisma, { telegram, mailer: new ScriptedMailer() }),
      );

      expect(telegram.digests).toEqual([{ accountId: link.accountId, isoWeek: '2027-W02' }]);
    });

    it('never lets a failing sender stop the email or throw out of the notifier', async () => {
      await seedRun('run-tg-boom');
      const mailer = new ScriptedMailer();
      const telegram = {
        ...fakeTelegram(),
        sendRunAlerts: () => Promise.reject(new Error('telegram down')),
      };
      await expect(
        createAlertNotifier(deliveryDeps(db.prisma, { telegram, mailer })).notifyNewAlerts(
          'run-tg-boom',
        ),
      ).resolves.toBeUndefined();
      expect(mailer.messages).toHaveLength(1);
    });
  });
});
