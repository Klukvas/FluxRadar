// What dates an action's history and what its evidence says: the run that closed a finding, the
// answers that cite a directory, a write that lands during a refresh, a refresh that fails.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ActionItemView } from '@fluxradar/contracts';

import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedConsent, seedQuestion, seedResult, seedRun } from '../dashboard/test-support.ts';
import type { HealthFindingDetail } from '../health/finding-kinds.ts';
import { actionDescription } from './action-copy.ts';
import { readItemState } from './history.ts';
import {
  changeActionStatus,
  listActions,
  REFRESH_FAILURE_BACKOFF_MS,
  resetRefreshThrottle,
} from './service.ts';
import {
  readDeps,
  seedActionsWorld,
  seedGrantScan,
  seedHealthRun,
  testClock,
  type ActionsWorld,
} from './test-support.ts';
import { actionsForReport, topActionsForDigest, type ActionReadDeps } from './top-actions.ts';

const ROBOTS: HealthFindingDetail = {
  kind: 'robots-blocks-ai',
  agents: ['GPTBot'],
  purposes: ['search'],
};
const ROBOTS_WIDER: HealthFindingDetail = { ...ROBOTS, agents: ['GPTBot', 'ClaudeBot'] };
const CERT: HealthFindingDetail = {
  kind: 'certificate-expiring',
  validTo: '2027-01-30',
  daysLeft: 10,
};
const ttfb = (ttfbMs: number, medianMs: number): HealthFindingDetail => ({
  kind: 'ttfb-regressed',
  ttfbMs,
  medianMs,
  baselineRuns: 4,
  egressLocation: 'eu',
});
const PRICING: HealthFindingDetail = {
  kind: 'page-rule',
  ruleId: 'SEO-ONPAGE-007',
  url: 'https://example.com/pricing',
};
const PRICING_PAGE = {
  url: 'https://example.com/pricing',
  status: 200,
  isHtml: true,
  title: 'Pricing',
  h1: null,
  structuredDataTypes: [],
};

const at = (iso: string): Date => new Date(iso);
const MINUTES_11 = 11 * 60_000;

describeDb('action list evidence and dates', () => {
  let db: TestDb;
  let world: ActionsWorld;
  const clock = testClock();
  const deps = () => readDeps(db.prisma, clock.now);

  beforeEach(async () => {
    db = await createTestDb();
    resetRefreshThrottle();
    clock.set(at('2027-01-20T10:00:00Z'));
    world = await seedActionsWorld(db.prisma);
    await seedConsent(db.prisma, world.accountId);
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const list = async (override: ActionReadDeps = deps()): Promise<ActionItemView[]> => [
    ...(await listActions(override, world.accountId, world.siteId)).items,
  ];
  const find = (
    items: readonly ActionItemView[],
    kind: string,
    match: (item: ActionItemView) => boolean = () => true,
  ) => items.find((item) => item.kind === kind && match(item));
  const advance = (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const historyOf = async (id: string) => {
    const row = await db.prisma.actionItem.findUniqueOrThrow({ where: { id } });
    return readItemState(row.paramsJson).history;
  };

  async function seedCitingAnswers() {
    const site = { id: world.siteId, accountId: world.accountId };
    const run = await seedRun(db.prisma, { site, periodKey: '2027-W03' });
    const cite = (url: string, domain: string) => ({ url, title: 'Page', domain });
    const questions = [
      await seedQuestion(db.prisma, {
        site,
        text: 'Best dental clinic in Kyiv?',
        isPriority: true,
      }),
      await seedQuestion(db.prisma, {
        site,
        text: 'Where to whiten teeth in Kyiv?',
        isPriority: true,
      }),
    ];
    // answer 1 cites yelp.com three times; answer 2 cites yelp.com once and m.yelp.com once
    await seedResult(db.prisma, {
      run,
      question: questions[0]!,
      engine: 'chatgpt',
      mentioned: false,
      citations: [
        cite('https://www.yelp.com/a', 'yelp.com'),
        cite('https://www.yelp.com/b', 'yelp.com'),
        cite('https://www.yelp.com/c', 'yelp.com'),
      ],
    });
    await seedResult(db.prisma, {
      run,
      question: questions[1]!,
      engine: 'chatgpt',
      mentioned: false,
      citations: [
        cite('https://www.yelp.com/d', 'yelp.com'),
        cite('https://m.yelp.com/e', 'm.yelp.com'),
      ],
    });
  }

  describe('the run that closed a finding (B1)', () => {
    it('resolves a slow-response finding at the real recovery, not at an unreachable or still-slow run', async () => {
      const opened = await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-04T09:00:00Z'),
        summary: { homeTtfbMs: 1800 },
        findings: [ttfb(1800, 900)],
      });
      // the episode re-emits with a drifted median: closing is still judged on 900
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-11T09:00:00Z'),
        summary: { homeTtfbMs: 1900 },
        findings: [ttfb(1900, 2000)],
      });
      expect(find(await list(), 'fix-health')?.status).toBe('open');
      // could not reach the site: re-checks nothing about response time
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-17T09:00:00Z'),
        status: 'unreachable',
      });
      // measured, still slow: only the drifted median (2000 * 1.3) would call this recovered
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W04',
        finishedAt: at('2027-01-18T09:00:00Z'),
        summary: { homeTtfbMs: 2400 },
      });
      const recovery = await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W05',
        finishedAt: at('2027-01-19T09:00:00Z'),
        summary: { homeTtfbMs: 300 },
      });
      advance(MINUTES_11);
      const view = find(await list(), 'fix-health');
      expect(view).toMatchObject({ status: 'resolved', resolvedAt: '2027-01-19T09:00:00.000Z' });
      expect((await historyOf(view?.id ?? '')).at(-1)).toMatchObject({
        status: 'resolved',
        at: '2027-01-19T09:00:00.000Z',
        evidenceRunId: recovery.id,
      });
      expect(opened.id).not.toBe(recovery.id);
    });

    it('leaves an item open when its finding is gone from the replay but no run proves the fix', async () => {
      const first = await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-11T09:00:00Z'),
        findings: [PRICING],
        summary: { pages: [PRICING_PAGE] },
      });
      expect(find(await list(), 'fix-health')?.status).toBe('open');
      // the run that had the finding no longer counts (never finished), and a later run
      // that did not fetch the page followed: nothing here re-checked the page
      await db.prisma.healthRun.update({ where: { id: first.id }, data: { status: 'skipped' } });
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
      });
      advance(MINUTES_11);
      expect(find(await list(), 'fix-health')).toMatchObject({ status: 'open', resolvedAt: null });
    });
  });

  describe('directory evidence (B2)', () => {
    it('counts answers, takes the most any one host had across subdomains, never a sum', async () => {
      await seedCitingAnswers();
      const directory = find(
        await list(),
        'appear-in-directory',
        (item) => item.params.directoryKey === 'yelp',
      );
      // yelp.com: 2 answers (4 links); m.yelp.com: 1 answer. Max 2; a sum would say 3, links 5.
      expect(directory?.evidence).toEqual({ citations: 2, weeks: 4 });
      expect(directory?.params.citations).toBe(2);
    });

    it('drops the count for a finished month and keeps it for the current one', async () => {
      await seedCitingAnswers();
      await list();
      const yelp = (summaries: readonly { kind: string; params: Record<string, unknown> }[]) =>
        summaries.find((summary) => summary.params.directoryKey === 'yelp');
      const current = await actionsForReport(deps(), world.siteId, {
        start: at('2027-01-10T12:00:00Z'),
        end: at('2027-02-10T12:00:00Z'),
      });
      expect(yelp(current.open)?.params.citations).toBe(2);
      const past = await actionsForReport(deps(), world.siteId, {
        start: at('2027-01-01T00:00:00Z'),
        end: at('2027-01-19T12:00:00Z'),
      });
      const shown = past.open.find((summary) => summary.params.directoryKey === 'yelp');
      expect(shown).toBeDefined();
      expect(shown?.params).not.toHaveProperty('citations');
      expect(actionDescription(shown!, 'en')).not.toMatch(/\d/);
      // still in the group of directories the answers cite: ahead of the catalog-only ones
      expect(past.open[0]?.params.directoryKey).toBe('yelp');
    });
  });

  describe('a page that now answers the question (N5)', () => {
    it('retires the item silently instead of showing it as fixed', async () => {
      const home = { ...PRICING_PAGE, url: 'https://example.com/', title: 'Smile Clinic' };
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        summary: { pages: [home] },
      });
      await seedCitingAnswers();
      const before = await list();
      expect(before.filter((item) => item.kind === 'page-for-question')).toHaveLength(2);
      const whitening = {
        ...PRICING_PAGE,
        url: 'https://example.com/w',
        title: 'Teeth whitening in Kyiv',
      };
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
        summary: { pages: [home, whitening] },
      });
      advance(MINUTES_11);
      const after = (await list()).filter((item) => item.kind === 'page-for-question');
      expect(after).toHaveLength(1);
      const rows = await db.prisma.actionItem.findMany({
        where: { monitoredSiteId: world.siteId, kind: 'page-for-question', status: 'resolved' },
      });
      expect(rows).toHaveLength(1);
      expect(readItemState(rows[0]?.paramsJson ?? '').history.at(-1)).toMatchObject({
        status: 'resolved',
        reason: 'retired',
      });
    });
  });

  describe('a write that lands during a refresh (N1)', () => {
    it('keeps a "done" the customer clicked while the refresh was reading', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [ROBOTS],
      });
      const robots = find(await list(), 'fix-health');
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
        findings: [ROBOTS_WIDER],
      });
      advance(MINUTES_11);
      let clicked = false;
      const racing = new Proxy(db.prisma, {
        get(target, property) {
          const value = Reflect.get(target, property) as unknown;
          if (property !== '$transaction' || typeof value !== 'function') {
            return typeof value === 'function' ? value.bind(target) : value;
          }
          return async (...args: unknown[]) => {
            if (!clicked) {
              clicked = true;
              await changeActionStatus(
                deps(),
                world.accountId,
                world.siteId,
                robots?.id ?? '',
                'done',
              );
            }
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      });
      await list({ ...deps(), prisma: racing });
      expect(clicked).toBe(true);
      const row = await db.prisma.actionItem.findUniqueOrThrow({ where: { id: robots?.id ?? '' } });
      expect(row.status).toBe('done');
      expect(row.doneAt).not.toBeNull();
      expect((await historyOf(row.id)).at(-1)).toMatchObject({
        status: 'done',
        reason: 'customer',
      });
    });
  });

  describe('dates (N2, N9)', () => {
    it('dates a new item and a reopen by the evidence, and shows that date as the source date', async () => {
      const first = await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-11T09:00:00Z'),
        findings: [CERT],
      });
      const view = find(await list(), 'fix-health');
      expect(view?.source.date).toBe('2027-01-11T09:00:00.000Z');
      expect(view?.createdAt).toBe('2027-01-11T09:00:00.000Z');
      expect(view?.openSince).toBe('2027-01-11T09:00:00.000Z');
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
      });
      advance(MINUTES_11);
      expect(find(await list(), 'fix-health')?.status).toBe('resolved');
      const back = await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-25T09:00:00Z'),
        findings: [CERT],
      });
      advance(7 * 24 * 3_600_000);
      expect(find(await list(), 'fix-health')?.status).toBe('open');
      expect((await historyOf(view?.id ?? '')).at(-1)).toEqual({
        status: 'open',
        at: '2027-01-25T09:00:00.000Z',
        recordedAt: '2027-01-27T10:11:00.000Z',
        params: { findingKind: 'certificate-expiring', daysLeft: 10 },
        evidenceRunId: back.id,
        reason: 'source-returned',
      });
      expect(first.id).not.toBe(back.id);
    });

    it('shows an item in the report of the month its evidence is dated in, whenever the refresh ran', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-11T09:00:00Z'),
        findings: [ROBOTS],
      });
      // the first refresh happens on the 15th, within the 7 days a month still listens for late checks
      clock.set(at('2027-01-15T10:00:00Z'));
      await list();
      clock.set(at('2027-01-20T10:00:00Z'));
      const month = { start: at('2027-01-10T12:00:00Z'), end: at('2027-01-12T12:00:00Z') };
      const report = await actionsForReport(deps(), world.siteId, month);
      expect(report.open.map((summary) => summary.params.findingKind)).toEqual([
        'robots-blocks-ai',
      ]);
      expect(report.open[0]?.openSince).toBe('2027-01-11T09:00:00.000Z');
    });

    it('dates a scan item by the scan', async () => {
      await seedGrantScan(db.prisma, world, {
        periodKey: 'sm-2027-01-10',
        completedAt: at('2027-01-12T09:00:00Z'),
        issues: [{ fingerprint: 'fp-a' }],
      });
      expect(find(await list(), 'fix-scan-issue')?.source.date).toBe('2027-01-12T09:00:00.000Z');
    });
  });

  describe('a failing refresh (N3)', () => {
    function failingDeps(errors: unknown[]): ActionReadDeps {
      const failing = new Proxy(db.prisma, {
        get(target, property) {
          if (property === 'healthRun') {
            return {
              findMany: () => Promise.reject(new Error('health read exploded')),
              findFirst: () => Promise.reject(new Error('health read exploded')),
            };
          }
          const value = Reflect.get(target, property) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      return { ...deps(), prisma: failing, onRefreshError: (error) => errors.push(error) };
    }

    it('keeps the stored items for the list, the digest and the report, reports once, and backs off a minute', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [ROBOTS],
      });
      await list();
      advance(MINUTES_11);
      const errors: unknown[] = [];
      const broken = failingDeps(errors);
      expect(await list(broken)).toHaveLength(1);
      expect(errors).toHaveLength(1);
      expect(String(errors[0])).toContain('health read exploded');
      // inside the backoff: no new attempt, so no new report
      advance(30_000);
      expect(await list(broken)).toHaveLength(1);
      expect(await topActionsForDigest(broken, world.accountId, 3)).toHaveLength(1);
      expect(
        (
          await actionsForReport(broken, world.siteId, {
            start: at('2027-01-10T12:00:00Z'),
            end: at('2027-02-10T12:00:00Z'),
          })
        ).open,
      ).toHaveLength(1);
      expect(errors).toHaveLength(1);
      // after it, one more attempt
      advance(REFRESH_FAILURE_BACKOFF_MS);
      expect(await list(broken)).toHaveLength(1);
      expect(errors).toHaveLength(2);
    });

    it('one failing site does not stop the digest from reading the others', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [ROBOTS],
      });
      const errors: unknown[] = [];
      // nothing stored yet and the refresh fails: an empty digest, not an exception
      expect(await topActionsForDigest(failingDeps(errors), world.accountId, 3)).toEqual([]);
      expect(errors).toHaveLength(1);
    });
  });

  describe('a dismissal survives the source flapping (N6)', () => {
    it('does not retire a dismissed page finding when its page leaves the key-page set', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-11T09:00:00Z'),
        findings: [PRICING],
        summary: { pages: [PRICING_PAGE] },
      });
      const item = find(await list(), 'fix-health');
      await changeActionStatus(deps(), world.accountId, world.siteId, item?.id ?? '', 'dismiss');
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        summary: { keyPagesChanged: { reason: 'sitemap-changed' } },
      });
      advance(MINUTES_11);
      expect(find(await list(), 'fix-health')?.status).toBe('dismissed');
    });
  });

  describe('a scan issue resolves on a later period only (N8)', () => {
    it('stores the period and ignores a scan that is not of a later period', async () => {
      await seedGrantScan(db.prisma, world, {
        periodKey: 'sm-2027-01-10',
        completedAt: at('2027-01-12T09:00:00Z'),
        issues: [{ fingerprint: 'fp-a' }],
      });
      const item = find(await list(), 'fix-scan-issue');
      expect(item?.params.periodKey).toBe('sm-2027-01-10');
      // a different scan of the same period without the issue proves nothing
      const row = await db.prisma.actionItem.findUniqueOrThrow({ where: { id: item?.id ?? '' } });
      const state = readItemState(row.paramsJson);
      await db.prisma.actionItem.update({
        where: { id: row.id },
        data: {
          paramsJson: JSON.stringify({
            ...state.params,
            periodKey: 'sm-2027-02-10',
            history: state.history,
          }),
        },
      });
      await seedGrantScan(db.prisma, world, {
        periodKey: 'sm-2027-02-10',
        completedAt: at('2027-01-19T09:00:00Z'),
        issues: [],
      });
      advance(MINUTES_11);
      expect(find(await list(), 'fix-scan-issue')?.status).toBe('open');
    });
  });
});
