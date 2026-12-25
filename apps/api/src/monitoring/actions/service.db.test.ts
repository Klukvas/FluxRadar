import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ActionItemView } from '@fluxradar/contracts';

import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedConsent, seedQuestion, seedResult, seedRun } from '../dashboard/test-support.ts';
import { healthFingerprint, type HealthFindingDetail } from '../health/finding-kinds.ts';
import { readItemState } from './history.ts';
import {
  ACTION_LIST_LIMIT,
  changeActionStatus,
  listActions,
  refreshActions,
  resetRefreshThrottle,
} from './service.ts';
import {
  FIRST_NOW,
  readDeps,
  seedActionsWorld,
  seedGrantScan,
  seedHealthRun,
  testClock,
  type ActionsWorld,
} from './test-support.ts';
import { actionsForReport, topActionsForDigest } from './top-actions.ts';

const ROBOTS: HealthFindingDetail = {
  kind: 'robots-blocks-ai',
  agents: ['GPTBot'],
  purposes: ['search'],
};
const CERT: HealthFindingDetail = {
  kind: 'certificate-expiring',
  validTo: '2027-01-30',
  daysLeft: 10,
};
const LLMS: HealthFindingDetail = { kind: 'llms-txt-missing' };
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

describeDb('action list service', () => {
  let db: TestDb;
  let world: ActionsWorld;
  const clock = testClock();
  const deps = () => readDeps(db.prisma, clock.now);

  beforeEach(async () => {
    db = await createTestDb();
    resetRefreshThrottle();
    clock.set(FIRST_NOW);
    world = await seedActionsWorld(db.prisma);
    await seedConsent(db.prisma, world.accountId);
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const list = async (): Promise<ActionItemView[]> => [
    ...(await listActions(deps(), world.accountId, world.siteId)).items,
  ];
  const find = (
    items: readonly ActionItemView[],
    kind: string,
    match: (item: ActionItemView) => boolean = () => true,
  ) => items.find((item) => item.kind === kind && match(item));
  const advance = (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const rows = () =>
    db.prisma.actionItem.findMany({
      where: { monitoredSiteId: world.siteId },
      orderBy: { sourceRef: 'asc' },
    });
  const historyOf = async (id: string) => {
    const row = await db.prisma.actionItem.findUniqueOrThrow({ where: { id } });
    return readItemState(row.paramsJson).history;
  };

  it('refreshes idempotently: one row per source, one history entry each', async () => {
    const seeded = await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W02',
      finishedAt: at('2027-01-18T09:00:00Z'),
      findings: [ROBOTS, CERT, LLMS],
    });
    const first = await list();
    advance(MINUTES_11);
    const second = await list();
    expect(first.map((item) => item.kind)).toEqual(['fix-health', 'fix-health', 'add-llms-txt']);
    expect(first[0]?.params.findingKind).toBe('robots-blocks-ai');
    expect(second.map((item) => item.id)).toEqual(first.map((item) => item.id));
    expect(await rows()).toHaveLength(3);
    for (const row of await rows()) {
      // dated by the run that showed it, not by the refresh (N2)
      const state = readItemState(row.paramsJson);
      expect(state.history).toEqual([
        {
          status: 'open',
          at: '2027-01-18T09:00:00.000Z',
          recordedAt: '2027-01-20T10:00:00.000Z',
          params: state.params,
          evidenceRunId: seeded.id,
        },
      ]);
      expect(row.createdAt.toISOString()).toBe('2027-01-18T09:00:00.000Z');
    }
  });

  it('refreshes at most once per 10 minutes per site', async () => {
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W02',
      finishedAt: at('2027-01-18T09:00:00Z'),
      findings: [ROBOTS],
    });
    expect(await list()).toHaveLength(1);
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W03',
      finishedAt: at('2027-01-19T09:00:00Z'),
      findings: [ROBOTS, CERT],
    });
    advance(9 * 60_000);
    expect(await list()).toHaveLength(1);
    advance(2 * 60_000);
    expect(await list()).toHaveLength(2);
  });

  it('resolves only when the subject was re-checked and passed, at the proving check, not at refresh time', async () => {
    const run1 = await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W01',
      finishedAt: at('2027-01-11T09:00:00Z'),
      findings: [CERT],
    });
    const open = find(await list(), 'fix-health');
    expect(open?.status).toBe('open');
    const run2 = await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W02',
      finishedAt: at('2027-01-18T09:00:00Z'),
    });
    advance(MINUTES_11);
    const resolved = find(await list(), 'fix-health');
    expect(resolved?.status).toBe('resolved');
    expect(resolved?.resolvedAt).toBe('2027-01-18T09:00:00.000Z');
    const history = await historyOf(open?.id ?? '');
    expect(history).toEqual([
      {
        status: 'open',
        at: '2027-01-11T09:00:00.000Z',
        recordedAt: '2027-01-20T10:00:00.000Z',
        params: { findingKind: 'certificate-expiring', daysLeft: 10 },
        evidenceRunId: run1.id,
      },
      {
        status: 'resolved',
        at: '2027-01-18T09:00:00.000Z',
        recordedAt: '2027-01-20T10:11:00.000Z',
        evidenceRunId: run2.id,
      },
    ]);
    expect(run1.id).not.toBe(run2.id);
  });

  it('keeps a page finding open when its page was not fetched again, and resolves it when it is fetched and fine', async () => {
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W01',
      finishedAt: at('2027-01-11T09:00:00Z'),
      findings: [PRICING],
      summary: { pages: [PRICING_PAGE] },
    });
    expect(find(await list(), 'fix-health')?.status).toBe('open');
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W02',
      finishedAt: at('2027-01-18T09:00:00Z'),
    });
    advance(MINUTES_11);
    expect(find(await list(), 'fix-health')?.status).toBe('open');
    const proof = await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W03',
      finishedAt: at('2027-01-19T09:00:00Z'),
      summary: { pages: [PRICING_PAGE] },
    });
    advance(MINUTES_11);
    const view = find(await list(), 'fix-health');
    expect(view?.status).toBe('resolved');
    expect(view?.resolvedAt).toBe('2027-01-19T09:00:00.000Z');
    const history = await historyOf(view?.id ?? '');
    expect(history.at(-1)?.evidenceRunId).toBe(proof.id);
  });

  it('retires a page finding silently when the key-page set changed and the page is gone', async () => {
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W01',
      finishedAt: at('2027-01-11T09:00:00Z'),
      findings: [PRICING],
      summary: { pages: [PRICING_PAGE] },
    });
    expect(find(await list(), 'fix-health')).toBeDefined();
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W02',
      finishedAt: at('2027-01-18T09:00:00Z'),
      summary: { keyPagesChanged: { reason: 'sitemap-changed' } },
    });
    advance(MINUTES_11);
    expect(find(await list(), 'fix-health')).toBeUndefined();
    const [row] = await rows();
    expect(row?.status).toBe('resolved');
    expect(readItemState(row?.paramsJson ?? '').history.at(-1)).toMatchObject({
      status: 'resolved',
      reason: 'retired',
    });
  });

  it('lists grant-scan issues of a finished scan with their title key, link and no engine text; a void scan is ignored', async () => {
    const scan = await seedGrantScan(db.prisma, world, {
      periodKey: 'sm-2027-01-10',
      completedAt: at('2027-01-12T09:00:00Z'),
      issues: [
        { fingerprint: 'fp-a', severityRank: 0 },
        { fingerprint: 'fp-b', ruleId: 'A11Y-012', severityRank: 2 },
      ],
    });
    await seedGrantScan(db.prisma, world, {
      periodKey: 'sm-2027-02-10',
      completedAt: at('2027-01-19T09:00:00Z'),
      grantStatus: 'void',
      issues: [{ fingerprint: 'fp-void' }],
    });
    await seedGrantScan(db.prisma, world, {
      periodKey: 'sm-2027-03-10',
      completedAt: at('2027-01-19T09:00:00Z'),
      scanStatus: 'Running',
      issues: [{ fingerprint: 'fp-running' }],
    });
    const items = await list();
    const scanItems = items.filter((item) => item.kind === 'fix-scan-issue');
    expect(scanItems.map((item) => item.params.fingerprint)).toEqual(['fp-a', 'fp-b']);
    expect(scanItems[0]).toMatchObject({
      severity: 'critical',
      link: `/scans/${scan.scanId}/issues`,
      source: { type: 'grant-scan' },
    });
    expect(scanItems[1]?.severity).toBe('warning');
    expect(JSON.stringify(items)).not.toContain('MUST-NOT-LEAK');
  });

  it('resolves a scan issue only when absent from the FULL list of a newer finished scan', async () => {
    await seedGrantScan(db.prisma, world, {
      periodKey: 'sm-2026-12-10',
      completedAt: at('2027-01-05T09:00:00Z'),
      issues: [
        { fingerprint: 'fp-a', severityRank: 0 },
        { fingerprint: 'fp-b', severityRank: 1 },
      ],
    });
    expect((await list()).filter((item) => item.kind === 'fix-scan-issue')).toHaveLength(2);
    // b falls out of the top 10 of the next scan but is still in it: that resolves nothing
    const crowd = Array.from({ length: 10 }, (_, index) => ({
      fingerprint: `fp-x${index}`,
      severityRank: 0,
    }));
    const next = await seedGrantScan(db.prisma, world, {
      periodKey: 'sm-2027-01-10',
      completedAt: at('2027-01-15T09:00:00Z'),
      issues: [...crowd, { fingerprint: 'fp-b', severityRank: 3 }],
    });
    advance(MINUTES_11);
    const items = await list();
    const byFingerprint = (fp: string) =>
      find(items, 'fix-scan-issue', (item) => item.params.fingerprint === fp);
    expect(byFingerprint('fp-a')).toMatchObject({
      status: 'resolved',
      resolvedAt: '2027-01-15T09:00:00.000Z',
    });
    expect(byFingerprint('fp-b')?.status).toBe('open');
    const history = await historyOf(byFingerprint('fp-a')?.id ?? '');
    expect(history.at(-1)).toMatchObject({ status: 'resolved', evidenceRunId: next.scanId });
  });

  it('does not resolve a scan issue on a partial scan', async () => {
    await seedGrantScan(db.prisma, world, {
      periodKey: 'sm-2026-12-10',
      completedAt: at('2027-01-05T09:00:00Z'),
      issues: [{ fingerprint: 'fp-a' }],
    });
    await list();
    await seedGrantScan(db.prisma, world, {
      periodKey: 'sm-2027-01-10',
      completedAt: at('2027-01-15T09:00:00Z'),
      scanStatus: 'Partial',
      issues: [],
    });
    advance(MINUTES_11);
    expect(find(await list(), 'fix-scan-issue')?.status).toBe('open');
  });

  describe('answers', () => {
    async function seedAnswers(options: {
      cited: boolean;
      periodKey?: string;
      scheduledFor?: Date;
      mentioned?: boolean;
    }) {
      const run = await seedRun(db.prisma, {
        site: { id: world.siteId, accountId: world.accountId },
        periodKey: options.periodKey ?? '2027-W03',
        ...(options.scheduledFor === undefined ? {} : { scheduledFor: options.scheduledFor }),
      });
      const questions = [];
      for (const text of [
        'Скільки коштує імплантація зубів у Києві?',
        'Де зробити відбілювання зубів у Києві?',
      ]) {
        const stored = await db.prisma.monitoredQuestion.findFirst({
          where: { monitoredSiteId: world.siteId, text },
        });
        const question =
          stored ??
          (await seedQuestion(db.prisma, {
            site: { id: world.siteId, accountId: world.accountId },
            text,
            isPriority: true,
          }));
        questions.push(question);
        await seedResult(db.prisma, {
          run,
          question,
          engine: 'chatgpt',
          mentioned: options.mentioned ?? false,
          citations: options.cited
            ? [
                {
                  url: 'https://www.yelp.com/biz/other-clinic',
                  title: 'Other clinic',
                  domain: 'yelp.com',
                },
              ]
            : [],
        });
      }
      return { run, questions };
    }

    it('suggests a directory cited without the brand, with the citation count as evidence', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
      });
      await seedAnswers({ cited: true });
      const items = await list();
      const directory = find(items, 'appear-in-directory');
      expect(directory?.params).toMatchObject({ directoryKey: 'yelp', domain: 'yelp.com' });
      expect(directory?.evidence?.weeks).toBe(4);
      expect(directory?.evidence?.citations).toBeGreaterThan(0);
      // the catalog directories nobody cites come after, at most 3
      const catalogOnly = items.filter(
        (item) => item.kind === 'appear-in-directory' && item.evidence?.citations === 0,
      );
      expect(catalogOnly.length).toBeLessThanOrEqual(3);
      expect(items.indexOf(directory as ActionItemView)).toBeLessThan(
        items.indexOf(catalogOnly[0] as ActionItemView),
      );
    });

    it('creates a page-for-question item only behind the gate, and retires it silently when the question is disabled', async () => {
      await seedAnswers({ cited: false });
      expect(find(await list(), 'page-for-question')).toBeUndefined();
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
      });
      advance(MINUTES_11);
      const pages = (await list()).filter((item) => item.kind === 'page-for-question');
      expect(pages).toHaveLength(2);
      expect(pages[0]?.draftKinds).toEqual(['faq', 'schema']);
      await db.prisma.monitoredQuestion.updateMany({
        where: { monitoredSiteId: world.siteId, text: { contains: 'імплантація' } },
        data: { status: 'disabled' },
      });
      advance(MINUTES_11);
      const after = (await list()).filter((item) => item.kind === 'page-for-question');
      expect(after).toHaveLength(1);
      const retired = (await rows()).find((row) => row.status === 'resolved');
      expect(readItemState(retired?.paramsJson ?? '').history.at(-1)).toMatchObject({
        status: 'resolved',
        reason: 'retired',
      });
    });

    it('creates no page item when the brand was mentioned for the question', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
      });
      await seedAnswers({ cited: false, mentioned: true });
      expect(find(await list(), 'page-for-question')).toBeUndefined();
    });

    it('never reopens an answer-dependent item once done: it says "not yet seen in answers since"', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
      });
      await seedAnswers({ cited: true });
      const directory = find(await list(), 'appear-in-directory');
      advance(60_000);
      await changeActionStatus(deps(), world.accountId, world.siteId, directory?.id ?? '', 'done');
      advance(7 * 24 * 3_600_000);
      await seedAnswers({
        cited: true,
        periodKey: '2027-W05',
        scheduledFor: at('2027-02-01T09:00:00Z'),
      });
      const view = find(await list(), 'appear-in-directory', (item) => item.id === directory?.id);
      expect(view?.status).toBe('done');
      expect(view?.notSeenInAnswersSince).toBe(view?.doneAt);
    });
  });

  describe("the customer's writes", () => {
    it('reopens a done item when a later check still finds its source, and keeps the baseline in history', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [ROBOTS],
      });
      const robots = find(await list(), 'fix-health');
      advance(60_000);
      await changeActionStatus(deps(), world.accountId, world.siteId, robots?.id ?? '', 'done');
      // no new check yet: still done, even after a refresh
      advance(MINUTES_11);
      expect(find(await list(), 'fix-health')?.status).toBe('done');
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W04',
        finishedAt: at('2027-01-27T09:00:00Z'),
        findings: [ROBOTS],
      });
      advance(7 * 24 * 3_600_000);
      const reopened = find(await list(), 'fix-health');
      expect(reopened).toMatchObject({ status: 'open', doneAt: null, impact: null });
      const row = await db.prisma.actionItem.findUniqueOrThrow({ where: { id: robots?.id ?? '' } });
      expect(row.baselineJson).toBeNull();
      const history = readItemState(row.paramsJson).history;
      expect(history.map((entry) => entry.status)).toEqual(['open', 'done', 'open']);
      expect(history[2]).toMatchObject({
        reason: 'source-returned',
        baseline: { version: 1, scope: 'headline' },
      });
    });

    it('resolves a done item when a later check passes, keeping its done date', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [ROBOTS],
      });
      const robots = find(await list(), 'fix-health');
      advance(60_000);
      await changeActionStatus(deps(), world.accountId, world.siteId, robots?.id ?? '', 'done');
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W04',
        finishedAt: at('2027-01-27T09:00:00Z'),
      });
      advance(7 * 24 * 3_600_000);
      expect(find(await list(), 'fix-health')).toMatchObject({
        status: 'resolved',
        resolvedAt: '2027-01-27T09:00:00.000Z',
        doneAt: '2027-01-20T10:01:00.000Z',
      });
    });

    it('reopens a resolved item when its source comes back as a new episode', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-11T09:00:00Z'),
        findings: [CERT],
      });
      await list();
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
      });
      advance(MINUTES_11);
      expect(find(await list(), 'fix-health')?.status).toBe('resolved');
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-25T09:00:00Z'),
        findings: [CERT],
      });
      advance(7 * 24 * 3_600_000);
      expect(find(await list(), 'fix-health')?.status).toBe('open');
    });

    it('lets dismiss cover the current episode only', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-11T09:00:00Z'),
        findings: [ROBOTS],
      });
      const robots = find(await list(), 'fix-health');
      await changeActionStatus(deps(), world.accountId, world.siteId, robots?.id ?? '', 'dismiss');
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [ROBOTS],
      });
      advance(MINUTES_11);
      expect(find(await list(), 'fix-health')?.status).toBe('dismissed');
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
      });
      advance(MINUTES_11);
      expect(find(await list(), 'fix-health')?.status).toBe('resolved');
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W04',
        finishedAt: at('2027-01-26T09:00:00Z'),
        findings: [ROBOTS],
      });
      advance(7 * 24 * 3_600_000);
      expect(find(await list(), 'fix-health')?.status).toBe('open');
    });

    it('stores a baseline when marking done and reports the weeks after, from runs that started after the click', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [LLMS],
      });
      const site = { id: world.siteId, accountId: world.accountId };
      const question = await seedQuestion(db.prisma, { site, isPriority: true });
      for (const [periodKey, mentioned] of [
        ['2027-W01', false],
        ['2027-W02', true],
        ['2027-W03', true],
      ] as const) {
        const run = await seedRun(db.prisma, { site, periodKey });
        await seedResult(db.prisma, { run, question, engine: 'chatgpt', mentioned });
      }
      const llms = find(await list(), 'add-llms-txt');
      advance(60_000);
      await changeActionStatus(deps(), world.accountId, world.siteId, llms?.id ?? '', 'done');
      const stored = await db.prisma.actionItem.findUniqueOrThrow({
        where: { id: llms?.id ?? '' },
      });
      expect(JSON.parse(stored.baselineJson ?? '{}')).toMatchObject({
        answered: 3,
        share: 0.6667,
        window: { toWeek: '2027-W03' },
      });
      expect(find(await list(), 'add-llms-txt')?.impact?.after).toBeNull();
      for (const [periodKey, mentioned] of [
        ['2027-W04', true],
        ['2027-W05', false],
      ] as const) {
        const run = await seedRun(db.prisma, { site, periodKey });
        await seedResult(db.prisma, { run, question, engine: 'chatgpt', mentioned });
      }
      advance(14 * 24 * 3_600_000);
      const impact = find(await list(), 'add-llms-txt')?.impact;
      expect(impact?.after).toMatchObject({
        weeks: 2,
        answered: 2,
        share: 0.5,
        window: { fromWeek: '2027-W04', toWeek: '2027-W05' },
      });
      expect(impact?.baseline.window).toEqual({ fromWeek: '2027-W01', toWeek: '2027-W03' });
    });

    it('treats a repeat of a command as a no-op and refuses a status that does not allow it', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [ROBOTS],
      });
      const robots = find(await list(), 'fix-health');
      const id = robots?.id ?? '';
      await changeActionStatus(deps(), world.accountId, world.siteId, id, 'done');
      await changeActionStatus(deps(), world.accountId, world.siteId, id, 'done');
      expect((await historyOf(id)).map((entry) => entry.status)).toEqual(['open', 'done']);
      await expect(
        changeActionStatus(deps(), world.accountId, world.siteId, id, 'dismiss'),
      ).rejects.toMatchObject({ status: 409 });
      await changeActionStatus(deps(), world.accountId, world.siteId, id, 'reopen');
      expect((await historyOf(id)).map((entry) => entry.status)).toEqual(['open', 'done', 'open']);
    });
  });

  describe('digest and report', () => {
    it('ranks new or changed items first in the digest, then by the pinned order, and refreshes', async () => {
      clock.set(at('2027-01-05T10:00:00Z'));
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-04T09:00:00Z'),
        findings: [ROBOTS],
      });
      await refreshActions(deps(), world.accountId, world.siteId);
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
        findings: [ROBOTS, CERT, LLMS],
      });
      clock.set(FIRST_NOW);
      const top = await topActionsForDigest(deps(), world.accountId, 5);
      expect(top.map((summary) => summary.params.findingKind ?? summary.kind)).toEqual([
        'certificate-expiring',
        'add-llms-txt',
        'robots-blocks-ai',
      ]);
      expect(top.map((summary) => summary.isNewOrChanged)).toEqual([true, true, false]);
      expect(top[2]?.openSince).toBe('2027-01-04T09:00:00.000Z');
      expect(top[0]).toMatchObject({
        appPath: `/monitoring/sites/${world.siteId}`,
        domain: world.domain,
        status: 'open',
      });
      expect(await topActionsForDigest(deps(), world.accountId, 1)).toHaveLength(1);
    });

    const MONTH_A = { start: at('2027-01-10T12:00:00Z'), end: at('2027-01-25T12:00:00Z') };

    it('rebuilds a past month from the history and never refreshes it', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [CERT, ROBOTS],
      });
      await list();
      const robots = find(
        await list(),
        'fix-health',
        (item) => item.params.findingKind === 'robots-blocks-ai',
      );
      advance(60_000);
      await changeActionStatus(deps(), world.accountId, world.siteId, robots?.id ?? '', 'done');
      // after the month ended: the certificate got fixed, and a brand new finding appeared
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W05',
        finishedAt: at('2027-02-01T09:00:00Z'),
        findings: [ROBOTS, LLMS],
      });
      clock.set(at('2027-02-05T10:00:00Z'));
      const before = await actionsForReport(deps(), world.siteId, MONTH_A);
      expect(before.open.map((summary) => summary.params.findingKind)).toEqual([
        'certificate-expiring',
      ]);
      expect(before.done.map((summary) => summary.params.findingKind)).toEqual([
        'robots-blocks-ai',
      ]);
      expect(before.resolved).toEqual([]);
      expect(await rows()).toHaveLength(2);
      // a later refresh of the live list changes the items, not the past report
      advance(MINUTES_11);
      await list();
      expect(await rows()).toHaveLength(3);
      expect(await actionsForReport(deps(), world.siteId, MONTH_A)).toEqual(before);
    });

    it('lists as resolved only what a check proved within the month, and refreshes for the current month', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-11T09:00:00Z'),
        findings: [CERT],
      });
      await list();
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
      });
      advance(MINUTES_11);
      const current = { start: at('2027-01-10T12:00:00Z'), end: at('2027-02-10T12:00:00Z') };
      const report = await actionsForReport(deps(), world.siteId, current);
      expect(report.resolved).toHaveLength(1);
      expect(report.resolved[0]).toMatchObject({
        status: 'resolved',
        resolvedAt: '2027-01-18T09:00:00.000Z',
      });
      expect(report.open).toEqual([]);
      const earlier = await actionsForReport(deps(), world.siteId, {
        start: at('2026-12-10T12:00:00Z'),
        end: at('2027-01-10T12:00:00Z'),
      });
      expect(earlier).toEqual({ open: [], done: [], resolved: [] });
    });
  });

  it('caps the list at 100 items', async () => {
    const findings = Array.from({ length: 4 }, (_, index) => ({
      kind: 'page-rule' as const,
      ruleId: 'SEO-ONPAGE-007',
      url: `https://example.com/p${index}`,
    }));
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W02',
      finishedAt: at('2027-01-18T09:00:00Z'),
      findings,
    });
    expect(ACTION_LIST_LIMIT).toBe(100);
    expect((await list()).length).toBeLessThanOrEqual(ACTION_LIST_LIMIT);
    expect(findings.map((detail) => healthFingerprint(world.siteId, detail))).toHaveLength(4);
  });
});
