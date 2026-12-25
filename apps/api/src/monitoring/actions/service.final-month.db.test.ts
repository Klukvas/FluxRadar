// A finished month's report is final 7 days after the month ends (D-C70), ranks from the params
// stored with its history, and the list keeps the customer's top questions (priority before age).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ActionItemView } from '@fluxradar/contracts';

import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedConsent, seedQuestion, seedResult, seedRun } from '../dashboard/test-support.ts';
import type { HealthFindingDetail } from '../health/finding-kinds.ts';
import { readItemState } from './history.ts';
import { listActions, resetRefreshThrottle } from './service.ts';
import {
  readDeps,
  seedActionsWorld,
  seedHealthRun,
  testClock,
  type ActionsWorld,
} from './test-support.ts';
import { actionsForReport } from './top-actions.ts';

const ROBOTS: HealthFindingDetail = {
  kind: 'robots-blocks-ai',
  agents: ['GPTBot'],
  purposes: ['search'],
};
const certificate = (daysLeft: number): HealthFindingDetail => ({
  kind: 'certificate-expiring',
  validTo: '2027-02-01',
  daysLeft,
});

const at = (iso: string): Date => new Date(iso);
const MINUTES_11 = 11 * 60_000;
const JANUARY = { start: at('2027-01-01T00:00:00Z'), end: at('2027-01-31T23:59:59.999Z') };
const IMPLANTS = 'Скільки коштує імплантація зубів у Києві?';
const WHITENING = 'Де зробити відбілювання зубів у Києві?';
const CANALS = 'Скільки коштує лікування каналів у Києві?';

describeDb('the final month and the question order', () => {
  let db: TestDb;
  let world: ActionsWorld;
  const clock = testClock();
  const deps = () => readDeps(db.prisma, clock.now);
  const site = () => ({ id: world.siteId, accountId: world.accountId });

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

  const list = async (): Promise<ActionItemView[]> => [
    ...(await listActions(deps(), world.accountId, world.siteId)).items,
  ];
  const advance = (ms: number) => clock.set(new Date(clock.now().getTime() + ms));
  const historyOf = async (id: string) => {
    const row = await db.prisma.actionItem.findUniqueOrThrow({ where: { id } });
    return readItemState(row.paramsJson).history;
  };

  /** A weekly run in which every given question was answered without the brand, citing yelp.com. */
  async function seedCitingRun(periodKey: string, questions: readonly { id: string }[]) {
    const run = await seedRun(db.prisma, { site: site(), periodKey });
    for (const question of questions) {
      await seedResult(db.prisma, {
        run,
        question: question as Parameters<typeof seedResult>[1]['question'],
        engine: 'chatgpt',
        mentioned: false,
        citations: [{ url: 'https://www.yelp.com/biz/other', title: 'Other', domain: 'yelp.com' }],
      });
    }
  }

  describe('a finished month does not move after it has ended', () => {
    it('gives identical items and order on Feb 1 and Feb 9 whatever refreshes, edits and runs happen in between', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [ROBOTS, certificate(10)],
      });
      const first = await seedQuestion(db.prisma, {
        site: site(),
        text: IMPLANTS,
        isPriority: true,
        priorityRank: 0,
      });
      const second = await seedQuestion(db.prisma, {
        site: site(),
        text: WHITENING,
        isPriority: true,
        priorityRank: 1,
      });
      await seedCitingRun('2027-W03', [first, second]);
      await list();

      clock.set(at('2027-02-01T10:00:00Z'));
      const onFeb1 = await actionsForReport(deps(), world.siteId, JANUARY);
      const kinds = onFeb1.open.map(
        (summary) => `${summary.kind}:${summary.params.findingKind ?? ''}`,
      );
      // the certificate had 10 days left: not urgent, so after the questions
      const certificateAt = kinds.indexOf('fix-health:certificate-expiring');
      expect(certificateAt).toBeGreaterThan(-1);
      expect(kinds.lastIndexOf('page-for-question:')).toBeGreaterThan(-1);
      expect(kinds.lastIndexOf('page-for-question:')).toBeLessThan(certificateAt);
      const certificateSummary = onFeb1.open.find(
        (summary) => summary.params.findingKind === 'certificate-expiring',
      );
      expect(certificateSummary?.params.daysLeft).toBe(10);

      // in between: a health run changes daysLeft, a question is edited and re-ranked, a later
      // answers run changes the citations; each is refreshed into the stored items
      clock.set(at('2027-02-02T10:00:00Z'));
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W05',
        finishedAt: at('2027-02-02T09:00:00Z'),
        findings: [{ ...ROBOTS, agents: ['GPTBot', 'ClaudeBot'] }, certificate(3)],
      });
      await db.prisma.monitoredQuestion.update({
        where: { id: first.id },
        data: { text: CANALS, priorityRank: 5 },
      });
      const third = await seedQuestion(db.prisma, {
        site: site(),
        text: 'Скільки коштує протезування зубів у Києві?',
        isPriority: true,
        priorityRank: 2,
      });
      await seedCitingRun('2027-W05', [first, second, third]);
      const live = await list();
      advance(MINUTES_11);
      await list();

      // the live list did change: the certificate is urgent now and more answers cite the directory
      expect(
        live.find((item) => item.params.findingKind === 'certificate-expiring')?.params.daysLeft,
      ).toBe(3);
      expect(
        live.find((item) => item.kind === 'appear-in-directory' && item.evidence !== null)?.evidence
          ?.citations,
      ).toBeGreaterThan(2);

      clock.set(at('2027-02-09T10:00:00Z'));
      const onFeb9 = await actionsForReport(deps(), world.siteId, JANUARY);
      expect(onFeb9).toEqual(onFeb1);
    });

    it('counts a check dated Jan 30 that was recorded on Feb 5', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [ROBOTS],
      });
      await list();
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W04',
        finishedAt: at('2027-01-30T12:00:00Z'),
      });
      clock.set(at('2027-02-05T10:00:00Z'));
      const [robots] = await list();
      expect(robots?.status).toBe('resolved');
      expect((await historyOf(robots?.id ?? '')).at(-1)).toMatchObject({
        at: '2027-01-30T12:00:00.000Z',
        recordedAt: '2027-02-05T10:00:00.000Z',
      });
      clock.set(at('2027-02-12T10:00:00Z'));
      const report = await actionsForReport(deps(), world.siteId, JANUARY);
      expect(report.open).toEqual([]);
      expect(report.resolved.map((summary) => summary.resolvedAt)).toEqual([
        '2027-01-30T12:00:00.000Z',
      ]);
    });

    it('ignores the same check when it was recorded on Feb 10, after the month became final', async () => {
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W02',
        finishedAt: at('2027-01-18T09:00:00Z'),
        findings: [ROBOTS],
      });
      await list();
      await seedHealthRun(db.prisma, world, {
        periodKey: '2027-W04',
        finishedAt: at('2027-01-30T12:00:00Z'),
      });
      clock.set(at('2027-02-10T10:00:00Z'));
      expect((await list())[0]?.status).toBe('resolved');
      clock.set(at('2027-02-12T10:00:00Z'));
      const report = await actionsForReport(deps(), world.siteId, JANUARY);
      expect(report.resolved).toEqual([]);
      expect(report.open.map((summary) => summary.params.findingKind)).toEqual([
        'robots-blocks-ai',
      ]);
    });
  });

  it('dates a reopen by the new episode first sighting, not by the latest check that read it', async () => {
    const cert = certificate(10);
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W01',
      finishedAt: at('2027-01-11T09:00:00Z'),
      findings: [cert],
    });
    const [initial] = await list();
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W02',
      finishedAt: at('2027-01-18T09:00:00Z'),
    });
    advance(MINUTES_11);
    expect((await list())[0]?.status).toBe('resolved');
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W03',
      finishedAt: at('2027-01-25T09:00:00Z'),
      findings: [cert],
    });
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W04',
      finishedAt: at('2027-02-01T09:00:00Z'),
      findings: [cert],
    });
    clock.set(at('2027-02-02T10:00:00Z'));
    expect((await list())[0]?.status).toBe('open');
    expect((await historyOf(initial?.id ?? '')).at(-1)).toMatchObject({
      status: 'open',
      at: '2027-01-25T09:00:00.000Z',
      recordedAt: '2027-02-02T10:00:00.000Z',
      reason: 'source-returned',
    });
    // The params are the ones the first entry stored, so the reopen does not copy them.
    expect((await historyOf(initial?.id ?? '')).at(-1)).not.toHaveProperty('params');
  });

  it("keeps the customer's top questions of different ages: priority 1 shown, priority 7 hidden", async () => {
    // No access, so nothing is refreshed and the stored rows stay exactly as written.
    const frozen = await seedActionsWorld(db.prisma, { subscriptionEnded: true });
    clock.set(at('2027-02-10T10:00:00Z'));
    const stored = [
      { priority: 7, openedAt: '2027-01-02T09:00:00.000Z' },
      { priority: 6, openedAt: '2027-01-03T09:00:00.000Z' },
      { priority: 5, openedAt: '2027-01-04T09:00:00.000Z' },
      { priority: 4, openedAt: '2027-01-05T09:00:00.000Z' },
      { priority: 3, openedAt: '2027-01-06T09:00:00.000Z' },
      { priority: 1, openedAt: '2027-02-03T09:00:00.000Z' },
    ];
    for (const { priority, openedAt } of stored) {
      const params = {
        questionId: `q${priority}`,
        question: `Question ${priority} words`,
        priority,
      };
      await db.prisma.actionItem.create({
        data: {
          monitoredSiteId: frozen.siteId,
          accountId: frozen.accountId,
          kind: 'page-for-question',
          sourceRef: `q${priority}`,
          titleKey: 'page-for-question',
          paramsJson: JSON.stringify({
            ...params,
            history: [{ status: 'open', at: openedAt, recordedAt: openedAt, params }],
          }),
          status: 'open',
          createdAt: at(openedAt),
        },
      });
    }
    const { items } = await listActions(deps(), frozen.accountId, frozen.siteId);
    expect(items.map((item) => item.params.priority)).toEqual([1, 3, 4, 5, 6]);
  });
});
