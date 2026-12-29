import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { healthSummary } from '../health/test-support.ts';
import {
  ALERT_NOTIFY_MARKER_KIND,
  DAILY_ALERT_CAP,
  alertDedupKey,
  alertMetrics,
  claimDailyAlertSlot,
  openOrKeepAlert,
  resolveAbsentAlerts,
  type OpenOrKeepInput,
} from './alerts.ts';
import { seedAccountWithSite, type AccountWithSite } from './test-support.ts';

const NOW = new Date('2027-01-20T10:00:00.000Z');

describe('alert payload pieces', () => {
  it('builds the dedup key from site, fingerprint and the week the episode opened', () => {
    expect(alertDedupKey('site-1', 'abc', '2027-W03')).toBe('health:site-1:abc:2027-W03');
  });

  it('carries metrics only, in the names the notifier reads', () => {
    expect(alertMetrics({ kind: 'certificate-expiring', validTo: 'x', daysLeft: 9 })).toEqual([
      { name: 'daysLeft', value: 9 },
    ]);
    expect(
      alertMetrics({ kind: 'robots-blocks-ai', agents: ['A', 'B'], purposes: ['search'] }),
    ).toEqual([{ name: 'agents', value: 'A, B' }]);
    expect(alertMetrics({ kind: 'site-unavailable', httpStatus: null, reason: 'timeout' })).toEqual(
      [],
    );
  });
});

describeDb('alert episodes and the daily cap', () => {
  let db: TestDb;
  let owner: AccountWithSite;

  beforeEach(async () => {
    db = await createTestDb();
    owner = await seedAccountWithSite(db.prisma);
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function input(fingerprint: string, overrides: Partial<OpenOrKeepInput> = {}): OpenOrKeepInput {
    return {
      accountId: owner.account.accountId,
      siteId: owner.site.id,
      kind: 'robots-blocks-ai',
      severity: 'critical',
      fingerprint,
      healthRunId: 'run-1',
      payload: {
        domain: 'smile.example',
        metric: [],
        openedPeriodKey: '2027-W03',
        appPath: `/monitoring/sites/${owner.site.id}`,
      },
      now: NOW,
      ...overrides,
    };
  }

  const open = (value: OpenOrKeepInput) =>
    db.prisma.$transaction((tx) => openOrKeepAlert(tx, value));
  const markers = () =>
    db.prisma.monitoringJob.findMany({
      where: { kind: ALERT_NOTIFY_MARKER_KIND },
      orderBy: { dedupKey: 'asc' },
    });

  it('sends at most 10 a UTC day per account; the 11th is written with notify=false', async () => {
    const results = [];
    for (let index = 0; index < 11; index += 1) results.push(await open(input(`fp-${index}`)));
    expect(DAILY_ALERT_CAP).toBe(10);
    expect(results.map((result) => result.notify)).toEqual([...Array(10).fill(true), false]);
    expect(await db.prisma.alert.count()).toBe(11);
    const eleventh = await db.prisma.alert.findUniqueOrThrow({
      where: { id: results[10]!.alertId },
    });
    expect(eleventh.payloadJson).toContain('"notify":false');

    const rows = await markers();
    expect(rows).toHaveLength(10);
    expect(rows[0]).toMatchObject({
      dedupKey: `alert-notify:${owner.account.accountId}:2027-01-20:1`,
      accountId: owner.account.accountId,
      status: 'done',
      finishedAt: null,
    });
  });

  it('hands out exactly 10 slots to concurrent transactions', async () => {
    const results = await Promise.all(
      Array.from({ length: 14 }, (_, index) => open(input(`fp-${index}`))),
    );
    expect(results.filter((result) => result.notify)).toHaveLength(10);
    expect(await db.prisma.alert.count()).toBe(14);
    expect(await markers()).toHaveLength(10);
  });

  it('starts again at n=1 the next UTC day', async () => {
    for (let index = 0; index < 10; index += 1) await open(input(`fp-${index}`));
    const nextDay = new Date('2027-01-21T00:00:00.000Z');
    const result = await open(input('fp-next', { now: nextDay }));
    expect(result.notify).toBe(true);
    expect((await markers()).map((row) => row.dedupKey)).toContain(
      `alert-notify:${owner.account.accountId}:2027-01-21:1`,
    );
  });

  it('gives no slot back when the transaction that claimed it rolls back', async () => {
    await expect(
      db.prisma.$transaction(async (tx) => {
        await claimDailyAlertSlot(tx, owner.account.accountId, NOW);
        throw new Error('rolled back');
      }),
    ).rejects.toThrow('rolled back');
    expect(await markers()).toEqual([]);
  });

  it('keeps an open episode instead of opening a second one', async () => {
    const first = await open(input('fp'));
    const again = await open(input('fp', { healthRunId: 'run-2' }));
    expect(again).toEqual({ alertId: first.alertId, isNew: false, notify: true });
    expect(await db.prisma.alert.count()).toBe(1);
    expect(await markers()).toHaveLength(1);
  });

  async function seedFinding(runId: string, periodKey: string, fingerprint: string) {
    const run = await db.prisma.healthRun.create({
      data: {
        id: runId,
        monitoredSiteId: owner.site.id,
        periodKey,
        status: 'completed',
        startedAt: NOW,
        finishedAt: NOW,
      },
    });
    await db.prisma.healthFinding.create({
      data: {
        healthRunId: run.id,
        monitoredSiteId: owner.site.id,
        kind: 'robots-blocks-ai',
        url: 'https://smile.example/',
        severity: 'critical',
        fingerprint,
        detailJson: JSON.stringify({
          kind: 'robots-blocks-ai',
          agents: ['OAI-SearchBot'],
          purposes: ['search'],
        }),
      },
    });
  }

  it('resolves only what the run re-checked, then marks a recurrence as returned', async () => {
    await seedFinding('run-1', '2027-W03', 'fp');
    await open(input('fp'));
    const later = new Date('2027-01-27T10:00:00.000Z');
    const unread = { id: 'run-2', status: 'partial' as const, finishedAt: later };
    const closedUnread = await db.prisma.$transaction((tx) =>
      resolveAbsentAlerts(
        tx,
        owner.site.id,
        {
          ...unread,
          summary: healthSummary({
            aiCrawlers: { status: 'robots-unavailable', blocked: [], trainingOnlyBlocked: [] },
          }),
        },
        new Set(),
      ),
    );
    expect(closedUnread).toBe(0);

    const closed = await db.prisma.$transaction((tx) =>
      resolveAbsentAlerts(
        tx,
        owner.site.id,
        { id: 'run-3', status: 'completed', summary: healthSummary(), finishedAt: later },
        new Set(),
      ),
    );
    expect(closed).toBe(1);
    const [resolved] = await db.prisma.alert.findMany();
    expect(resolved?.resolvedAt?.toISOString()).toBe('2027-01-27T10:00:00.000Z');

    const back = await open(
      input('fp', {
        healthRunId: 'run-4',
        payload: { ...input('fp').payload, openedPeriodKey: '2027-W05' },
      }),
    );
    expect(back.isNew).toBe(true);
    const reopened = await db.prisma.alert.findUniqueOrThrow({ where: { id: back.alertId } });
    expect(JSON.parse(reopened.payloadJson)).toMatchObject({ returned: true, notify: true });
    expect(reopened.dedupKey).toBe(`health:${owner.site.id}:fp:2027-W05`);
  });

  it('a retired episode is not "seen before": the same fingerprint reopens with returned=false', async () => {
    await db.prisma.alert.create({
      data: {
        accountId: owner.account.accountId,
        monitoredSiteId: owner.site.id,
        kind: 'robots-blocks-ai',
        dedupKey: alertDedupKey(owner.site.id, 'fp', '2027-W01'),
        severity: 'critical',
        payloadJson: JSON.stringify({
          ...input('fp').payload,
          fingerprint: 'fp',
          healthRunId: 'run-0',
          notify: true,
          returned: false,
          openedPeriodKey: '2027-W01',
          retired: true,
        }),
        createdAt: new Date('2027-01-06T10:00:00.000Z'),
        resolvedAt: new Date('2027-01-13T10:00:00.000Z'),
      },
    });
    const back = await open(input('fp'));
    expect(back.isNew).toBe(true);
    const row = await db.prisma.alert.findUniqueOrThrow({ where: { id: back.alertId } });
    expect(JSON.parse(row.payloadJson)).toMatchObject({ returned: false });
  });

  it('retires, never resolves, an episode whose findings retention removed', async () => {
    await open(input('fp-gone'));
    const later = new Date('2027-01-27T10:00:00.000Z');
    const closeWith = (status: 'completed' | 'unreachable', id: string) =>
      db.prisma.$transaction((tx) =>
        resolveAbsentAlerts(
          tx,
          owner.site.id,
          { id, status, summary: healthSummary(), finishedAt: later },
          new Set(),
        ),
      );
    expect(await closeWith('unreachable', 'run-2')).toBe(0);
    expect(await closeWith('completed', 'run-3')).toBe(1);
    const [closed] = await db.prisma.alert.findMany();
    expect(closed?.resolvedAt?.toISOString()).toBe('2027-01-27T10:00:00.000Z');
    expect(JSON.parse(closed?.payloadJson ?? '{}')).toMatchObject({ retired: true });

    const back = await open(
      input('fp-gone', { payload: { ...input('fp-gone').payload, openedPeriodKey: '2027-W05' } }),
    );
    const reopened = await db.prisma.alert.findUniqueOrThrow({ where: { id: back.alertId } });
    expect(JSON.parse(reopened.payloadJson)).toMatchObject({ returned: false });
  });

  it('records where a slow response was measured from, as the run says it', async () => {
    await db.prisma.healthRun.create({
      data: {
        id: 'run-slow',
        monitoredSiteId: owner.site.id,
        periodKey: '2027-W03',
        status: 'completed',
        summaryJson: JSON.stringify(healthSummary({ egressLocation: 'Ukraine, Kyiv' })),
        startedAt: NOW,
        finishedAt: NOW,
      },
    });

    await open(input('slow', { kind: 'ttfb-regressed', healthRunId: 'run-slow' }));

    const alert = await db.prisma.alert.findFirstOrThrow();
    expect(JSON.parse(alert.payloadJson)).toMatchObject({ egressLocation: 'Ukraine, Kyiv' });
  });

  it('a site with no recurrence history opens with returned=false', async () => {
    const created = await open(input('fresh'));
    const row = await db.prisma.alert.findUniqueOrThrow({ where: { id: created.alertId } });
    expect(JSON.parse(row.payloadJson)).toMatchObject({ returned: false });
  });
});
