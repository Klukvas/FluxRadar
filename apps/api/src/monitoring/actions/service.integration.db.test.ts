// Carry-overs of the 7a and 6a reviews, on the merged code (PLAN-678 §6.3): what an open directory
// item does once the site links to it, a retired health item that only a later read could bring
// back, what a reopen stores, and what the digest calls new.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ActionItemView } from '@fluxradar/contracts';

import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedConsent, seedQuestion, seedResult, seedRun } from '../dashboard/test-support.ts';
import { healthFingerprint, type HealthFindingDetail } from '../health/finding-kinds.ts';
import { readItemState, writeItemState } from './history.ts';
import { listActions, refreshActions, resetRefreshThrottle } from './service.ts';
import {
  FIRST_NOW,
  readDeps,
  seedActionsWorld,
  seedHealthRun,
  testClock,
  type ActionsWorld,
} from './test-support.ts';
import { topActionsForDigest } from './top-actions.ts';

const PRICING: HealthFindingDetail = {
  kind: 'page-rule',
  ruleId: 'SEO-ONPAGE-007',
  url: 'https://example.com/pricing',
};
const PRICING_URL = 'https://example.com/pricing';
const PRICING_PAGE = {
  url: PRICING_URL,
  status: 200,
  isHtml: true,
  title: 'Pricing',
  h1: null,
  structuredDataTypes: [],
};
const certificate = (daysLeft: number): HealthFindingDetail => ({
  kind: 'certificate-expiring',
  validTo: '2027-01-30',
  daysLeft,
});

const at = (iso: string): Date => new Date(iso);
const MINUTES_11 = 11 * 60_000;

describeDb('action list integration carry-overs', () => {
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
  const advance = (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const historyOfKind = async (kind: string) => {
    const row = await db.prisma.actionItem.findFirstOrThrow({
      where: { monitoredSiteId: world.siteId, kind },
    });
    return { row, history: readItemState(row.paramsJson).history };
  };

  describe('a retired health item', () => {
    it('keeps a retired health item retired when its page returns to the key-page set and the next read fails (6a final review)', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-11T09:00:00Z'),
        findings: [PRICING],
        summary: { keyPages: [PRICING_URL], pages: [PRICING_PAGE] },
      });
      expect((await list()).map((item) => item.status)).toEqual(['open']);
      // The page drops out of the key-page set: the item retires.
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        summary: { keyPages: [] },
      });
      advance(MINUTES_11);
      expect(await list()).toEqual([]);
      expect((await historyOfKind('fix-health')).history.at(-1)).toMatchObject({
        status: 'resolved',
        reason: 'retired',
      });
      // It returns, and the read of it answers 503: nothing was seen, so nothing reopens.
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
        summary: {
          keyPages: [PRICING_URL],
          pages: [{ ...PRICING_PAGE, status: 503, isHtml: false, title: null }],
        },
      });
      advance(MINUTES_11);
      expect(await list()).toEqual([]);
      const { row, history } = await historyOfKind('fix-health');
      expect(row.status).toBe('resolved');
      expect(history.map((entry) => entry.status)).toEqual(['open', 'resolved']);
    });

    it('reopens a retired health item once a check after the retirement sees the finding again', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-11T09:00:00Z'),
        findings: [PRICING],
        summary: { keyPages: [PRICING_URL], pages: [PRICING_PAGE] },
      });
      await list();
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        summary: { keyPages: [] },
      });
      advance(MINUTES_11);
      expect(await list()).toEqual([]);
      clock.set(at('2027-01-27T10:00:00Z'));
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-26T09:00:00Z'),
        findings: [PRICING],
        summary: { keyPages: [PRICING_URL], pages: [PRICING_PAGE] },
      });
      expect((await list()).map((item) => item.status)).toEqual(['open']);
    });
  });

  describe('a reopen', () => {
    it('stores the params on a reopen only when they differ from the last stored ones', async () => {
      const finishRuns = async (daysLeftWhenBack: number, week: string, finished: string) => {
        clock.set(new Date(at(finished).getTime() + 3_600_000));
        await seedHealthRun(db.prisma, world, {
          periodKey: `${week}-clean`,
          finishedAt: at(finished),
        });
        await list();
        clock.set(new Date(at(finished).getTime() + 86_400_000 + 3_600_000));
        await seedHealthRun(db.prisma, world, {
          periodKey: week,
          finishedAt: new Date(at(finished).getTime() + 86_400_000),
          findings: [certificate(daysLeftWhenBack)],
        });
        await list();
      };
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W01',
        finishedAt: at('2027-01-11T09:00:00Z'),
        findings: [certificate(10)],
      });
      await list();
      await finishRuns(10, '2027-W03', '2027-01-18T09:00:00Z');
      const sameParams = (await historyOfKind('fix-health')).history;
      expect(sameParams.map((entry) => entry.status)).toEqual(['open', 'resolved', 'open']);
      expect(sameParams[0]?.params).toEqual({ findingKind: 'certificate-expiring', daysLeft: 10 });
      expect(sameParams[2]).not.toHaveProperty('params');

      await finishRuns(7, '2027-W05', '2027-02-01T09:00:00Z');
      const changedParams = (await historyOfKind('fix-health')).history;
      expect(changedParams.map((entry) => entry.status)).toEqual([
        'open',
        'resolved',
        'open',
        'resolved',
        'open',
      ]);
      expect(changedParams[4]?.params).toEqual({
        findingKind: 'certificate-expiring',
        daysLeft: 7,
      });
    });
  });

  describe('the digest', () => {
    it('calls a reopen new in the digest when it was written this week, however old the evidence it is dated by', async () => {
      const fingerprint = healthFingerprint(world.siteId, certificate(10));
      await db.prisma.actionItem.create({
        data: {
          monitoredSiteId: world.siteId,
          accountId: world.accountId,
          kind: 'fix-health',
          sourceRef: fingerprint,
          titleKey: 'fix-health.certificate-expiring',
          status: 'open',
          createdAt: at('2027-01-02T09:00:00Z'),
          paramsJson: writeItemState({
            params: { findingKind: 'certificate-expiring', daysLeft: 10 },
            history: [
              {
                status: 'open',
                at: '2027-01-02T09:00:00.000Z',
                recordedAt: '2027-01-02T10:00:00Z',
              },
              {
                status: 'resolved',
                at: '2027-01-05T09:00:00.000Z',
                recordedAt: '2027-01-05T10:00:00Z',
              },
              // Dated by the old first sighting of the returned episode, written two days ago.
              {
                status: 'open',
                at: '2027-01-06T09:00:00.000Z',
                recordedAt: '2027-01-18T10:00:00.000Z',
                reason: 'source-returned',
              },
            ],
          }),
        },
      });
      const [top] = await topActionsForDigest(deps(), world.accountId, 5);
      expect(top).toMatchObject({ kind: 'fix-health', status: 'open', isNewOrChanged: true });
    });
  });

  describe('a directory the site links to', () => {
    async function seedYelpCitedWithoutBrand(periodKey: string, scheduledFor: Date): Promise<void> {
      const run = await seedRun(db.prisma, {
        site: { id: world.siteId, accountId: world.accountId },
        periodKey,
        scheduledFor,
      });
      const text = 'Скільки коштує імплантація зубів у Києві?';
      const question =
        (await db.prisma.monitoredQuestion.findFirst({
          where: { monitoredSiteId: world.siteId, text },
        })) ??
        (await seedQuestion(db.prisma, {
          site: { id: world.siteId, accountId: world.accountId },
          text,
          isPriority: true,
        }));
      await seedResult(db.prisma, {
        run,
        question,
        engine: 'chatgpt',
        mentioned: false,
        citations: [
          {
            url: 'https://www.yelp.com/biz/other-clinic',
            title: 'Other clinic',
            domain: 'yelp.com',
          },
        ],
      });
    }

    const yelpLink = { directoryKey: 'yelp', url: 'https://www.yelp.com/biz/our-clinic' };

    it('keeps refreshing an open directory item once the site links to the directory, and suggests nothing new for it', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
      });
      await seedYelpCitedWithoutBrand('2027-W03', at('2027-01-19T09:00:00Z'));
      const before = (await list()).find((item) => item.kind === 'appear-in-directory');
      expect(before).toMatchObject({ status: 'open', params: { directoryKey: 'yelp' } });
      const citationsBefore = Number(before?.params.citations);

      // A newer run: the site now links to Yelp, and one more answer cites it.
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W04',
        finishedAt: at('2027-01-26T09:00:00Z'),
        summary: { directoryLinks: [yelpLink] },
      });
      await seedYelpCitedWithoutBrand('2027-W04', at('2027-01-26T09:00:00Z'));
      clock.set(at('2027-01-27T10:00:00Z'));
      const after = (await list()).filter((item) => item.kind === 'appear-in-directory');
      const yelp = after.find((item) => item.params.directoryKey === 'yelp');
      expect(yelp?.status).toBe('open');
      expect(Number(yelp?.params.citations)).toBeGreaterThan(citationsBefore);
    });

    it('creates no item for a directory the site already links to, and never reopens a closed one because of it', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W03',
        finishedAt: at('2027-01-19T09:00:00Z'),
        summary: { directoryLinks: [yelpLink] },
      });
      await seedYelpCitedWithoutBrand('2027-W03', at('2027-01-19T09:00:00Z'));
      expect(
        (await list()).find(
          (item) => item.kind === 'appear-in-directory' && item.params.directoryKey === 'yelp',
        ),
      ).toBeUndefined();

      // A resolved item stays resolved: the link is no answer evidence.
      await db.prisma.actionItem.create({
        data: {
          monitoredSiteId: world.siteId,
          accountId: world.accountId,
          kind: 'appear-in-directory',
          sourceRef: 'yelp',
          titleKey: 'appear-in-directory',
          status: 'resolved',
          createdAt: at('2027-01-05T09:00:00Z'),
          paramsJson: writeItemState({
            params: { directoryKey: 'yelp', citations: 2 },
            history: [
              {
                status: 'open',
                at: '2027-01-05T09:00:00.000Z',
                recordedAt: '2027-01-05T10:00:00Z',
              },
              {
                status: 'resolved',
                at: '2027-01-12T09:00:00.000Z',
                recordedAt: '2027-01-12T10:00:00Z',
              },
            ],
          }),
        },
      });
      advance(MINUTES_11);
      await refreshActions(deps(), world.accountId, world.siteId);
      const row = await db.prisma.actionItem.findFirstOrThrow({
        where: { monitoredSiteId: world.siteId, sourceRef: 'yelp' },
      });
      expect(row.status).toBe('resolved');
      expect(readItemState(row.paramsJson).history).toHaveLength(2);
    });
  });
});
