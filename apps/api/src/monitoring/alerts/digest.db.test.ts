import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActionSummary } from '../actions/top-actions.ts';
import { silentLogger } from '../../http/logger.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import type { JobContext } from '../queue/handler-types.ts';
import type { ClaimedJob } from '../queue/job-store.ts';
import { seedQuestion, seedResult, seedRun } from '../dashboard/test-support.ts';
import { EMAIL_RETRY_BASE_MS, digestEventKey } from './email-outbox.ts';
import { handle, scheduled } from './digest-job.ts';
import { runNotificationSweeps } from './delivery.ts';
import { DIGEST_ACTIONS_READ } from './digest-content.ts';
import {
  ScriptedMailer,
  TEST_ORIGIN,
  deliveryDeps,
  seedAccountWithSite,
  seedAlert,
  type AccountWithSite,
} from './test-support.ts';

const topActions = vi.hoisted(() => vi.fn());

vi.mock('../actions/top-actions.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../actions/top-actions.ts')>()),
  topActionsForDigest: topActions,
}));

const HOUR_MS = 60 * 60 * 1000;
/** Monday 12:00 UTC after 2027-W03 (18-24 January). */
const AFTER_W03 = new Date('2027-01-25T12:00:00Z');

function action(overrides: Partial<ActionSummary> = {}): ActionSummary {
  return {
    id: 'a1',
    siteId: 'site',
    domain: 'smile.example',
    kind: 'add-llms-txt',
    severity: 'info',
    status: 'open',
    params: {},
    appPath: '/monitoring/sites/site',
    createdAt: '2027-01-19T00:00:00Z',
    doneAt: null,
    resolvedAt: null,
    isNewOrChanged: true,
    openSince: null,
    ...overrides,
  };
}

describe('weekly digest job', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
    topActions.mockReset();
    topActions.mockResolvedValue([]);
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function jobFor(accountId: string, week: string): ClaimedJob {
    return {
      id: `job-${accountId}-${week}`,
      kind: 'weekly-digest',
      dedupKey: `weekly-digest:${accountId}:${week}`,
      accountId,
      monitoredSiteId: null,
      refId: null,
      payload: { periodKey: week },
      attempts: 1,
      claimedAt: AFTER_W03,
    } as ClaimedJob;
  }

  function contextOf(
    mailer: ScriptedMailer,
    clock: { now: Date } = { now: AFTER_W03 },
  ): JobContext {
    return {
      prisma: db.prisma,
      now: () => clock.now,
      signal: new AbortController().signal,
      logger: silentLogger,
      ledger: {} as never,
      limiter: {} as never,
      alerter: {} as never,
      graceDays: 7,
      engines: {} as never,
      mailer,
      frontendOrigin: TEST_ORIGIN,
    };
  }

  /** A site with one finished weekly run in `week` where the brand is mentioned. */
  async function withFinishedWeek(owner: AccountWithSite, week: string): Promise<void> {
    const ids = { id: owner.site.id, accountId: owner.account.accountId };
    const question = await seedQuestion(db.prisma, {
      site: ids,
      text: 'Which dentist in Kyiv is best?',
      isPriority: true,
    });
    const run = await seedRun(db.prisma, { site: ids, periodKey: week });
    for (const engine of ['chatgpt', 'perplexity'] as const) {
      await seedResult(db.prisma, {
        run,
        question,
        engine,
        mentioned: true,
        position: 1,
        rawText: 'ANSWER-CANARY Rival Dental',
      });
    }
  }

  async function widenSubscription(owner: AccountWithSite): Promise<void> {
    await db.prisma.subscription.updateMany({
      where: { accountId: owner.account.accountId },
      data: {
        currentPeriodStart: new Date('2026-12-01T00:00:00Z'),
        currentPeriodEnd: new Date('2027-06-01T00:00:00Z'),
      },
    });
  }

  const digestRows = () =>
    db.prisma.emailNotification.findMany({
      where: { kind: 'monitoring-digest' },
      orderBy: { eventKey: 'asc' },
    });

  it('is a scheduled handler', () => {
    expect(scheduled).toBe(true);
  });

  it('sends one digest per account per ISO week, whatever the number of runs of the job', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await withFinishedWeek(owner, '2027-W03');
    const mailer = new ScriptedMailer();
    const context = contextOf(mailer);
    const job = jobFor(owner.account.accountId, '2027-W03');
    expect(await handle(job, context)).toEqual({ outcome: 'done' });
    await Promise.all([handle(job, context), handle(job, context)]);
    await runNotificationSweeps(deliveryDeps(db.prisma, { mailer }));

    expect(mailer.messages).toHaveLength(1);
    const [message] = mailer.messages;
    expect(message?.to).toBe(owner.email);
    expect(message?.text).toContain('2027-W03');
    expect(message?.text).toContain('Which dentist in Kyiv is best?');
    expect(message?.headers?.['List-Unsubscribe']).toMatch(/kind=digest>$/);
    for (const body of [message?.text, message?.html]) {
      expect(body).not.toContain('ANSWER-CANARY');
      expect(body).not.toContain('Rival Dental');
    }
    expect(await digestRows()).toMatchObject([
      {
        eventKey: digestEventKey(owner.account.accountId, '2027-W03'),
        status: 'sent',
        detail: '2027-W03',
      },
    ]);
  });

  it('keys the week across the year boundary: 2026-W53 and 2027-W01 are two weeks', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await widenSubscription(owner);
    await withFinishedWeek(owner, '2026-W53');
    await withFinishedWeek(owner, '2027-W01');
    const mailer = new ScriptedMailer();
    const clock = { now: new Date('2027-01-04T12:00:00Z') };
    expect(
      await handle(jobFor(owner.account.accountId, '2026-W53'), contextOf(mailer, clock)),
    ).toEqual({ outcome: 'done' });
    clock.now = new Date('2027-01-11T12:00:00Z');
    expect(
      await handle(jobFor(owner.account.accountId, '2027-W01'), contextOf(mailer, clock)),
    ).toEqual({ outcome: 'done' });
    expect(mailer.messages.map((message) => /2026-W53|2027-W01/.exec(message.text)?.[0])).toEqual([
      '2026-W53',
      '2027-W01',
    ]);
    expect((await digestRows()).map((row) => row.detail)).toEqual(['2026-W53', '2027-W01']);
  });

  it('shows dates in the account time zone across a DST change', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await widenSubscription(owner);
    await db.prisma.monitoringSettings.create({
      data: {
        accountId: owner.account.accountId,
        timezone: 'Europe/Kyiv',
        unsubscribeToken: 'q'.repeat(43),
      },
    });
    // 2027-W12 is 22-28 March; Kyiv moves from UTC+2 to UTC+3 on Sunday the 28th at 03:00.
    const base = { accountId: owner.account.accountId, siteId: owner.site.id };
    await seedAlert(db.prisma, {
      ...base,
      healthRunId: 'h1',
      kind: 'site-unavailable',
      metric: [],
      notify: false,
      createdAt: new Date('2027-03-27T22:30:00Z'),
    });
    await seedAlert(db.prisma, {
      ...base,
      healthRunId: 'h2',
      kind: 'certificate-expiring',
      notify: false,
      createdAt: new Date('2027-03-28T21:30:00Z'),
    });
    const mailer = new ScriptedMailer();
    const clock = { now: new Date('2027-03-29T12:00:00Z') };
    await handle(jobFor(owner.account.accountId, '2027-W12'), contextOf(mailer, clock));
    const text = mailer.messages[0]?.text ?? '';
    // 22:30Z on the 27th is 00:30 on the 28th (UTC+2); 21:30Z on the 28th is 00:30 on the 29th (UTC+3).
    expect(text).toContain('March 28, 2027');
    expect(text).toContain('March 29, 2027');
    expect(text).not.toContain('March 27, 2027');
  });

  it('refreshes the action list for every account, with the digest on, off or the plan gone', async () => {
    const on = await seedAccountWithSite(db.prisma);
    const off = await seedAccountWithSite(db.prisma);
    const gone = await seedAccountWithSite(db.prisma);
    const empty = await seedAccountWithSite(db.prisma);
    for (const owner of [on, off, gone]) await withFinishedWeek(owner, '2027-W03');
    await db.prisma.monitoringSettings.create({
      data: {
        accountId: off.account.accountId,
        digestEnabled: false,
        unsubscribeToken: 'o'.repeat(43),
      },
    });
    await db.prisma.subscription.updateMany({
      where: { accountId: gone.account.accountId },
      data: { accountActiveKey: null, status: 'canceled' },
    });
    const mailer = new ScriptedMailer();
    const context = contextOf(mailer);

    const outcomes = [];
    for (const owner of [on, off, gone, empty])
      outcomes.push(await handle(jobFor(owner.account.accountId, '2027-W03'), context));

    expect(outcomes).toEqual([
      { outcome: 'done' },
      { outcome: 'skipped', reason: 'digest-disabled' },
      { outcome: 'skipped', reason: 'no-access' },
      { outcome: 'skipped', reason: 'no-data' },
    ]);
    expect(topActions.mock.calls.map((call) => call[1]).sort()).toEqual(
      [on, off, gone, empty].map((owner) => owner.account.accountId).sort(),
    );
    expect(mailer.messages).toHaveLength(1);
    expect(mailer.messages[0]?.to).toBe(on.email);
  });

  it('re-checks access when it runs: a subscription that ended while the job waited gets nothing', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await withFinishedWeek(owner, '2027-W03');
    await db.prisma.subscription.updateMany({
      where: { accountId: owner.account.accountId },
      data: { accountActiveKey: null, status: 'canceled' },
    });
    const mailer = new ScriptedMailer();
    expect(await handle(jobFor(owner.account.accountId, '2027-W03'), contextOf(mailer))).toEqual({
      outcome: 'skipped',
      reason: 'no-access',
    });
    expect(mailer.attempts).toHaveLength(0);
    expect(await digestRows()).toEqual([]);
  });

  it('still sends the digest to an account in its payment grace window, and not once it ends', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await withFinishedWeek(owner, '2027-W03');
    await db.prisma.subscription.updateMany({
      where: { accountId: owner.account.accountId },
      data: { status: 'past_due', pastDueSince: new Date(AFTER_W03.getTime() - 2 * 24 * HOUR_MS) },
    });
    const mailer = new ScriptedMailer();
    expect(await handle(jobFor(owner.account.accountId, '2027-W03'), contextOf(mailer))).toEqual({
      outcome: 'done',
    });
    expect(mailer.messages.map((message) => message.to)).toEqual([owner.email]);

    // Past the 7 days the context allows, the same account is no longer served.
    const later = { now: new Date(AFTER_W03.getTime() + 6 * 24 * HOUR_MS) };
    expect(
      await handle(jobFor(owner.account.accountId, '2027-W04'), contextOf(mailer, later)),
    ).toEqual({ outcome: 'skipped', reason: 'no-access' });
  });

  it('skips a malformed payload, and an account that is not in the job', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    const context = contextOf(new ScriptedMailer());
    expect(
      await handle(
        { ...jobFor(owner.account.accountId, 'x'), payload: { periodKey: 'last week' } },
        context,
      ),
    ).toEqual({ outcome: 'skipped', reason: 'bad-payload' });
    expect(
      await handle({ ...jobFor(owner.account.accountId, '2027-W03'), accountId: null }, context),
    ).toEqual({ outcome: 'skipped', reason: 'bad-payload' });
    expect(topActions).not.toHaveBeenCalled();
  });

  it('puts the actions in the email, new ones first', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await withFinishedWeek(owner, '2027-W03');
    topActions.mockResolvedValue([
      action({
        id: 'old',
        kind: 'fix-health',
        isNewOrChanged: false,
        openSince: '2027-01-05T10:00:00Z',
      }),
      action({ id: 'new' }),
    ]);
    const mailer = new ScriptedMailer();
    await handle(jobFor(owner.account.accountId, '2027-W03'), contextOf(mailer));
    const text = mailer.messages[0]?.text ?? '';
    const newTitle = 'Consider adding an llms.txt file';
    const oldTitle = 'Fix a problem found by the weekly check';
    expect(text.indexOf(newTitle)).toBeGreaterThan(-1);
    expect(text.indexOf(oldTitle)).toBeGreaterThan(-1);
    expect(text.indexOf(newTitle)).toBeLessThan(text.indexOf(oldTitle));
    expect(text).toContain('January 5, 2027');
  });

  it('reads every open action, so repeated directory lines are counted and name no host', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await withFinishedWeek(owner, '2027-W03');
    const hosts = ['dentker.test', 'brightteeth.test', 'dentalux.test', 'dentcare.test'];
    topActions.mockResolvedValue(
      hosts.map((domain) =>
        action({
          id: domain,
          kind: 'appear-in-directory',
          params: { origin: 'found-in-answers', domain },
        }),
      ),
    );
    const mailer = new ScriptedMailer();

    await handle(jobFor(owner.account.accountId, '2027-W03'), contextOf(mailer));

    const text = mailer.messages[0]?.text ?? '';
    expect(text).toContain('Appear on 4 sites the answers often cite');
    for (const host of hosts) expect(text).not.toContain(host);
    expect(topActions.mock.calls.map((call) => call[2])).toContain(DIGEST_ACTIONS_READ);
  });

  it('re-renders a retry from the stored week, as of that week end, not as of the retry', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await withFinishedWeek(owner, '2027-W03');
    await seedAlert(db.prisma, {
      accountId: owner.account.accountId,
      siteId: owner.site.id,
      healthRunId: 'h-in',
      kind: 'site-unavailable',
      metric: [],
      notify: false,
      createdAt: new Date('2027-01-20T08:00:00Z'),
    });
    const clock = { now: AFTER_W03 };
    const mailer = new ScriptedMailer(['provider-error']);
    await handle(jobFor(owner.account.accountId, '2027-W03'), contextOf(mailer, clock));
    const [failed] = await digestRows();
    expect(failed).toMatchObject({ status: 'failed', detail: '2027-W03', attemptCount: 1 });

    // After the first attempt something new happens, and a later week finishes.
    await seedAlert(db.prisma, {
      accountId: owner.account.accountId,
      siteId: owner.site.id,
      healthRunId: 'h-out',
      kind: 'certificate-invalid',
      metric: [],
      notify: false,
      createdAt: new Date('2027-01-27T08:00:00Z'),
    });
    await withFinishedWeek(owner, '2027-W04');
    clock.now = new Date(AFTER_W03.getTime() + EMAIL_RETRY_BASE_MS + HOUR_MS);
    await runNotificationSweeps(deliveryDeps(db.prisma, { mailer, clock }));

    expect(mailer.attempts).toHaveLength(2);
    expect(mailer.attempts[1]?.text).toBe(mailer.attempts[0]?.text);
    expect(mailer.attempts[1]?.text).toContain('2027-W03');
    expect(mailer.attempts[1]?.text).not.toContain('2027-W04');
    expect((await digestRows())[0]).toMatchObject({ status: 'sent', attemptCount: 2 });
  });

  it('does not send a retry whose customer switched the digest off in the meantime', async () => {
    const owner = await seedAccountWithSite(db.prisma);
    await withFinishedWeek(owner, '2027-W03');
    const clock = { now: AFTER_W03 };
    const mailer = new ScriptedMailer(['provider-error']);
    await handle(jobFor(owner.account.accountId, '2027-W03'), contextOf(mailer, clock));
    await db.prisma.monitoringSettings.update({
      where: { accountId: owner.account.accountId },
      data: { digestEnabled: false },
    });
    clock.now = new Date(AFTER_W03.getTime() + EMAIL_RETRY_BASE_MS);
    await runNotificationSweeps(deliveryDeps(db.prisma, { mailer, clock }));
    expect(mailer.attempts).toHaveLength(1);
    expect((await digestRows())[0]).toMatchObject({
      status: 'skipped',
      lastError: 'digest-disabled',
    });
  });
});
