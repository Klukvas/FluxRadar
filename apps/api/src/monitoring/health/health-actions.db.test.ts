// The health check (6a) and the action list (7a) together: real weekly runs, then the action
// list's own refresh. A page finding whose page left the key-page set must retire its action
// (closed, "retired", never "fixed"), and a page that later comes back OK must not turn that
// action into a fix.

import { afterEach, beforeEach, expect, it } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { readItemState } from '../actions/history.ts';
import { refreshActions, resetRefreshThrottle } from '../actions/service.ts';
import { readDeps } from '../actions/test-support.ts';
import { seedAccountWithSite, type AccountWithSite } from '../alerts/test-support.ts';
import type { JobContext } from '../queue/handler-types.ts';
import type { ClaimedJob } from '../queue/job-store.ts';
import { purgeMonitoringData } from '../retention.ts';
import { createHealthJobHandler } from './health-job.ts';
import { openHealthFindings } from './summary.ts';
import {
  HOME,
  HOME_HTML,
  SITE,
  fakeProbes,
  fastLimiter,
  healthySite,
  html,
  text,
  type FakeRoute,
} from './test-support.ts';

const ABOUT = `${SITE}/about`;
const DAY_MS = 24 * 60 * 60 * 1000;
const START = new Date('2027-01-11T09:00:00.000Z');
/** A page with no title and no description: the free-check page rules flag it. */
const BARE_ABOUT = html('<!doctype html><html><head></head><body><p>About us.</p></body></html>');
/** The same page with a proper title: the title rule passes. */
const FIXED_ABOUT = html(
  '<!doctype html><html><head><title>About the Smile dental clinic team and our history</title>' +
    '<meta name="description" content="Who we are."></head><body><h1>About us</h1></body></html>',
);
/** The title rule: what the page was missing, and what the fixed page has. */
const TITLE_RULE = 'SEO-ONPAGE-001';
const HOME_WITHOUT_ABOUT = HOME_HTML.replace(' <a href="/about">About</a>', '');
/** What a bot-protection service serves instead of the page, with status 200. */
const CHALLENGE = html(
  '<!doctype html><html><head><title>Just a moment...</title></head><body>' +
    '<script src="/cdn-cgi/challenge-platform/h/b/orchestrate/jsch/v1"></script></body></html>',
);
const SITEMAP_WITHOUT_ABOUT = text(
  200,
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${SITE}/</loc></url><url><loc>${SITE}/implants</loc></url></urlset>`,
  'application/xml',
);

describeDb('health check and action list together', () => {
  let db: TestDb;
  let owner: AccountWithSite;
  const clock = { now: START };
  let routes: Record<string, FakeRoute> = healthySite();

  beforeEach(async () => {
    db = await createTestDb();
    resetRefreshThrottle();
    clock.now = START;
    routes = healthySite({ [ABOUT]: BARE_ABOUT });
    owner = await seedAccountWithSite(db.prisma);
    await db.prisma.subscription.updateMany({
      where: { accountId: owner.account.accountId },
      data: { billingPeriod: 'year', currentPeriodEnd: new Date('2028-01-10T12:00:00.000Z') },
    });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const handler = createHealthJobHandler({
    probes: () => fakeProbes(routes),
    egressLocations: () => [],
    limiter: fastLimiter(),
    retryDelayMs: 0,
  });

  function context(): JobContext {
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
    };
  }

  /** Week `index` of checks, then the action list's refresh an hour later. */
  async function week(index: number): Promise<void> {
    clock.now = new Date(START.getTime() + index * 7 * DAY_MS);
    const periodKey = `2027-W${String(index + 2).padStart(2, '0')}`;
    const job = {
      id: `job-${periodKey}`,
      kind: 'health-check',
      dedupKey: `health-check:${owner.site.id}:${periodKey}`,
      accountId: owner.account.accountId,
      monitoredSiteId: owner.site.id,
      refId: null,
      payload: { periodKey },
      attempts: 1,
      claimedAt: clock.now,
    } as ClaimedJob;
    expect(await handler(job, context())).toEqual({ outcome: 'done' });
    clock.now = new Date(clock.now.getTime() + 60 * 60 * 1000);
    resetRefreshThrottle();
    await refreshActions(
      readDeps(db.prisma, () => clock.now),
      owner.account.accountId,
      owner.site.id,
    );
  }

  /** The action list's refresh at `at`, outside the weekly rhythm. */
  async function refreshAt(at: Date): Promise<void> {
    clock.now = at;
    resetRefreshThrottle();
    await refreshActions(
      readDeps(db.prisma, () => clock.now),
      owner.account.accountId,
      owner.site.id,
    );
  }

  async function aboutFinding(): Promise<string> {
    const finding = await db.prisma.healthFinding.findFirstOrThrow({
      where: { monitoredSiteId: owner.site.id, kind: 'page-rule', url: ABOUT, ruleId: TITLE_RULE },
    });
    return finding.fingerprint;
  }

  async function actionOf(fingerprint: string) {
    const row = await db.prisma.actionItem.findFirstOrThrow({
      where: { monitoredSiteId: owner.site.id, kind: 'fix-health', sourceRef: fingerprint },
    });
    return { status: row.status, history: readItemState(row.paramsJson).history };
  }

  it('a page dropped from the key-page set retires its action, and its return is no fix', async () => {
    await week(0);
    const fingerprint = await aboutFinding();
    expect((await actionOf(fingerprint)).status).toBe('open');

    routes = healthySite({
      [HOME]: html(HOME_WITHOUT_ABOUT),
      [`${SITE}/sitemap.xml`]: SITEMAP_WITHOUT_ABOUT,
      [ABOUT]: BARE_ABOUT,
    });
    await week(1);
    let action = await actionOf(fingerprint);
    expect(action.status).toBe('resolved');
    expect(action.history.at(-1)).toMatchObject({ status: 'resolved', reason: 'retired' });
    expect(action.history.at(-1)?.evidenceRunId).toBeUndefined();
    // The open-findings read keeps the finding: it was never re-checked.
    const open = await openHealthFindings(db.prisma, owner.site.id, clock.now);
    expect(open.map((finding) => finding.fingerprint)).toContain(fingerprint);

    // The sitemap lists it again: it re-enters the set this week and is read the next.
    routes = healthySite({ [ABOUT]: FIXED_ABOUT });
    await week(2);
    await week(3);
    // Back in the set and fine: the finding closes as re-checked, yet the action stays retired.
    const reopened = await openHealthFindings(db.prisma, owner.site.id, clock.now);
    expect(reopened.map((finding) => finding.fingerprint)).not.toContain(fingerprint);
    action = await actionOf(fingerprint);
    expect(action.status).toBe('resolved');
    expect(action.history.at(-1)).toMatchObject({ status: 'resolved', reason: 'retired' });
    expect(action.history.filter((entry) => entry.status === 'resolved')).toHaveLength(1);
  });

  it('a dropped page keeps its action retired past the recent runs read and past the retention purge', async () => {
    await db.prisma.subscription.updateMany({
      where: { accountId: owner.account.accountId },
      data: { currentPeriodEnd: new Date('2029-01-10T12:00:00.000Z') },
    });
    await week(0);
    const fingerprint = await aboutFinding();
    routes = healthySite({
      [HOME]: html(HOME_WITHOUT_ABOUT),
      [`${SITE}/sitemap.xml`]: SITEMAP_WITHOUT_ABOUT,
      [ABOUT]: BARE_ABOUT,
    });
    // The drop, then a stable set for more than the 20 recent runs the action list reads.
    for (let index = 1; index <= 23; index += 1) await week(index);
    let action = await actionOf(fingerprint);
    expect(action.status).toBe('resolved');
    expect(action.history.map((entry) => entry.status)).toEqual(['open', 'resolved']);
    expect(action.history.at(-1)).toMatchObject({ reason: 'retired' });

    // A year on, the purge takes the run that opened the finding: the item stays retired.
    const opening = await db.prisma.healthRun.findFirstOrThrow({
      where: { monitoredSiteId: owner.site.id, periodKey: '2027-W02' },
    });
    await purgeMonitoringData(db.prisma, new Date(START.getTime() + 366 * DAY_MS));
    expect(await db.prisma.healthRun.count({ where: { id: opening.id } })).toBe(0);
    await refreshAt(new Date(START.getTime() + 366 * DAY_MS + 60 * 60 * 1000));
    action = await actionOf(fingerprint);
    expect(action.status).toBe('resolved');
    expect(action.history.map((entry) => entry.status)).toEqual(['open', 'resolved']);
  });

  it('a bot challenge served with 200 judges no page: nothing resolves and no markup is missing', async () => {
    await week(0);
    const fingerprint = await aboutFinding();
    const openBefore = (await openHealthFindings(db.prisma, owner.site.id, clock.now)).map(
      (finding) => finding.fingerprint,
    );
    expect((await actionOf(fingerprint)).status).toBe('open');

    routes = healthySite({
      [HOME]: CHALLENGE,
      [`${SITE}/implants`]: CHALLENGE,
      [ABOUT]: CHALLENGE,
    });
    await week(1);
    const run = await db.prisma.healthRun.findFirstOrThrow({
      where: { monitoredSiteId: owner.site.id, periodKey: '2027-W03' },
      include: { findings: true },
    });
    expect(run.status).toBe('partial');
    expect(run.findings.map((finding) => finding.kind)).toContain('checker-blocked');
    expect(run.findings.map((finding) => finding.kind)).not.toContain('structured-data-missing');
    expect(
      await db.prisma.alert.count({
        where: { monitoredSiteId: owner.site.id, kind: 'structured-data-missing' },
      }),
    ).toBe(0);
    const openAfter = (await openHealthFindings(db.prisma, owner.site.id, clock.now)).map(
      (finding) => finding.fingerprint,
    );
    expect(openAfter).toEqual(expect.arrayContaining(openBefore));
    const action = await actionOf(fingerprint);
    expect(action.status).toBe('open');
    expect(action.history.map((entry) => entry.status)).toEqual(['open']);
  });

  it('a key page that now answers 404 retires its action', async () => {
    await week(0);
    const fingerprint = await aboutFinding();

    routes = healthySite({ [ABOUT]: text(404, 'gone') });
    await week(1);
    const action = await actionOf(fingerprint);
    expect(action.status).toBe('resolved');
    expect(action.history.at(-1)).toMatchObject({ status: 'resolved', reason: 'retired' });
    expect(action.history.at(-1)?.evidenceRunId).toBeUndefined();
  });
});
