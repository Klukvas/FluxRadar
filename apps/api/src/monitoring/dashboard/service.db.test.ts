import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MonitoredQuestion } from '@prisma/client';
import {
  questionDetailResponseSchema,
  siteDashboardResponseSchema,
  type MonitoringEngine,
} from '@fluxradar/contracts';

import { ApiError } from '../../http/errors.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { createDashboardFixtures } from './service-fixtures.ts';
import { seedQuestion, seedResult, seedRun } from './test-support.ts';

const WEEKLY_ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'perplexity', 'gemini'];

describe('dashboard service', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const { fixture, questions, finishedWeek } = createDashboardFixtures(() => db);

  it('is empty before any run has finished, and still says what the plan holds', async () => {
    const f = await fixture();
    await questions(f);
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.state).toBe('empty');
    expect(dashboard.headline).toMatchObject({
      engine: 'headline',
      availability: 'no-data-yet',
      share: null,
      window: null,
    });
    expect(dashboard.trend.every((series) => series.points.length === 0)).toBe(true);
    expect(dashboard.missingWeeks).toEqual([]);
    expect(dashboard.questions).toHaveLength(3);
    expect(dashboard.questions.every((row) => row.latest.length === 0)).toBe(true);
    expect(dashboard.usage).toMatchObject({
      sites: { used: 1, limit: 3 },
      questions: { used: 3, limit: 100 },
      weeklyQuestions: { used: 3, limit: 50 },
      competitors: { tracked: 2, limit: 5 },
      latestRun: null,
    });
    expect(siteDashboardResponseSchema.safeParse(dashboard).success).toBe(true);
  });

  it('reads a tracked competitor no answer named the same way in sources and directories', async () => {
    const f = await fixture();
    await db.prisma.siteProfile.update({
      where: { id: f.account.siteProfileId },
      data: { competitorsJson: JSON.stringify(['Dental Kyiv']) },
    });
    const qs = await questions(f);
    const run = await seedRun(db.prisma, { site: f.ids, periodKey: f.week(0) });
    const cited = ['dentalkyiv.test', 'guide.test'];
    for (const question of qs.slice(0, 2)) {
      await seedResult(db.prisma, {
        run,
        question,
        engine: 'chatgpt',
        mentioned: false,
        citations: cited.map((domain) => ({ url: `https://${domain}/a`, title: null, domain })),
        sourceDomains: cited,
      });
    }

    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);

    expect(
      Object.fromEntries(dashboard.sources.map((source) => [source.domain, source.competitor])),
    ).toEqual({ 'dentalkyiv.test': true, 'guide.test': false });
    const fromAnswers = dashboard.localDirectories.filter(
      (view) => view.origin === 'found-in-answers',
    );
    expect(fromAnswers.map((view) => view.domain)).toEqual(['guide.test']);
  });

  it('is collecting after the first finished run, with numbers that carry their window', async () => {
    const f = await fixture();
    const qs = await questions(f);
    await finishedWeek(f, 0, qs);
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.state).toBe('collecting');
    expect(dashboard.headline).toMatchObject({
      availability: 'measured',
      mentioned: 2,
      answered: 6,
      window: { toWeek: f.dueWeek },
    });
    expect(dashboard.headline.share).toBeCloseTo(1 / 3, 3);
  });

  it('is ready once the history covers a whole rolling window', async () => {
    const f = await fixture();
    const qs = await questions(f);
    for (const back of [4, 3, 2, 1, 0]) await finishedWeek(f, back, qs);
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.state).toBe('ready');
    expect(dashboard.headline.window).toEqual({ fromWeek: f.week(3), toWeek: f.dueWeek });
    // 4 weeks x 3 questions x 2 engines, one mentioned question of three.
    expect(dashboard.headline).toMatchObject({ answered: 24, mentioned: 8 });
    const byEngine = Object.fromEntries(dashboard.engines.map((view) => [view.engine, view]));
    expect(byEngine.chatgpt).toMatchObject({
      answered: 12,
      mentioned: 4,
      searchMode: 'web-search',
    });
    expect(byEngine.gemini).toMatchObject({ searchMode: 'model-knowledge' });
    expect(dashboard.positions.find((view) => view.engine === 'headline')).toMatchObject({
      medianRank: 2,
      top3Share: 1,
      mentionedAnswers: 8,
    });
    expect(dashboard.trend.map((series) => series.engine)).toEqual([
      'headline',
      'chatgpt',
      'perplexity',
      'gemini',
    ]);
    expect(dashboard.trend[0]?.points).toHaveLength(5);
    expect(siteDashboardResponseSchema.safeParse(dashboard).success).toBe(true);
  });

  it('shows a skipped week as a null point and lists it in missingWeeks', async () => {
    const f = await fixture();
    const qs = await questions(f);
    for (const back of [4, 3, 1, 0]) await finishedWeek(f, back, qs);
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.missingWeeks).toEqual([f.week(2)]);
    const headline = dashboard.trend.find((series) => series.engine === 'headline');
    expect(headline?.points.find((point) => point.periodKey === f.week(2))).toEqual({
      periodKey: f.week(2),
      share: null,
      answered: 0,
    });
  });

  it('shows a due week whose run never came as a gap, but not a run that is still going', async () => {
    const f = await fixture();
    const qs = await questions(f);
    await finishedWeek(f, 2, qs);
    await finishedWeek(f, 1, qs);
    expect((await f.service.siteDashboard(f.account.accountId, f.site.id)).missingWeeks).toEqual([
      f.dueWeek,
    ]);

    await seedRun(db.prisma, {
      site: f.ids,
      periodKey: f.dueWeek,
      status: 'running',
      finishedAt: null,
    });
    const running = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(running.missingWeeks).toEqual([]);
    expect(running.runs[0]).toMatchObject({ periodKey: f.dueWeek, status: 'running' });
  });

  it('never moves a number for a run that has not finished', async () => {
    const f = await fixture();
    const qs = await questions(f);
    await finishedWeek(f, 1, qs);
    const open = await seedRun(db.prisma, {
      site: f.ids,
      periodKey: f.dueWeek,
      status: 'running',
      finishedAt: null,
    });
    const before = await f.service.siteDashboard(f.account.accountId, f.site.id);
    for (const engine of WEEKLY_ENGINES) {
      await seedResult(db.prisma, {
        run: open,
        question: qs[1] as MonitoredQuestion,
        engine,
        mentioned: true,
      });
    }
    const after = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(after.headline).toEqual(before.headline);
    expect(after.questions[1]?.latest).toEqual(before.questions[1]?.latest);
  });

  it('counts failed, refused and budget-skipped answers beside the shares and never as "not mentioned"', async () => {
    const f = await fixture();
    const qs = await questions(f);
    const run = await seedRun(db.prisma, {
      site: f.ids,
      periodKey: f.dueWeek,
      status: 'budget-stopped',
    });
    const statuses = ['ok', 'failed', 'refused', 'budget-skipped'] as const;
    for (const [index, status] of statuses.entries()) {
      const question = (qs[index] ??
        (await seedQuestion(db.prisma, { site: f.ids }))) as MonitoredQuestion;
      await seedResult(db.prisma, {
        run,
        question,
        engine: 'chatgpt',
        mentioned: status === 'ok' ? true : null,
        answerStatus: status,
      });
    }
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    const chatgpt = dashboard.engines.find((view) => view.engine === 'chatgpt');
    expect(chatgpt).toMatchObject({
      share: 1,
      answered: 1,
      excluded: { failed: 1, refused: 1, budgetSkipped: 1 },
    });
  });

  it('says "N of M questions were asked" after a budget stop: planned questions against those never skipped', async () => {
    const f = await fixture();
    const qs = await questions(f);
    const run = await seedRun(db.prisma, {
      site: f.ids,
      periodKey: f.dueWeek,
      status: 'budget-stopped',
    });
    await seedResult(db.prisma, {
      run,
      question: qs[0] as MonitoredQuestion,
      engine: 'chatgpt',
      mentioned: true,
    });
    await seedResult(db.prisma, {
      run,
      question: qs[0] as MonitoredQuestion,
      engine: 'perplexity',
      mentioned: false,
    });
    // Question 2 was asked on one engine and skipped on the other: not "asked".
    await seedResult(db.prisma, {
      run,
      question: qs[1] as MonitoredQuestion,
      engine: 'chatgpt',
      mentioned: false,
    });
    await seedResult(db.prisma, {
      run,
      question: qs[1] as MonitoredQuestion,
      engine: 'perplexity',
      mentioned: null,
      answerStatus: 'budget-skipped',
    });
    await seedResult(db.prisma, {
      run,
      question: qs[2] as MonitoredQuestion,
      engine: 'chatgpt',
      mentioned: null,
      answerStatus: 'budget-skipped',
    });
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.usage.latestRun).toMatchObject({
      status: 'budget-stopped',
      plannedQuestions: 3,
      askedQuestions: 1,
    });
    expect(dashboard.runs[0]).toEqual(dashboard.usage.latestRun);
  });

  it('reads a paused site of a cancelled subscription, with the access state in the body', async () => {
    const f = await fixture({ siteStatus: 'paused', subscriptionStatus: 'canceled' });
    const qs = await questions(f);
    await finishedWeek(f, 1, qs);
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.site).toMatchObject({ status: 'paused', accessState: 'none' });
    expect(dashboard.headline.answered).toBeGreaterThan(0);
    expect(dashboard.usage.sites.limit).toBe(0);
  });

  it('keeps a paused site on its last finished weeks, with no gaps for the weeks since', async () => {
    const f = await fixture({ siteStatus: 'paused' });
    const qs = await questions(f);
    for (const back of [8, 7, 6, 5]) await finishedWeek(f, back, qs);
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.state).toBe('ready');
    expect(dashboard.headline.window).toEqual({ fromWeek: f.week(8), toWeek: f.week(5) });
    expect(dashboard.headline).toMatchObject({ availability: 'measured', answered: 24 });
    expect(dashboard.missingWeeks).toEqual([]);
    expect(dashboard.trend[0]?.points.map((point) => point.periodKey)).toEqual([
      f.week(8),
      f.week(7),
      f.week(6),
      f.week(5),
    ]);
  });

  it('still shows the data of a site paused for longer than the weeks the dashboard reads', async () => {
    const f = await fixture({ siteStatus: 'paused' });
    const qs = await questions(f);
    for (const back of [25, 24, 23, 22]) await finishedWeek(f, back, qs);
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.state).toBe('ready');
    expect(dashboard.headline).toMatchObject({ availability: 'measured', answered: 24 });
    expect(dashboard.headline.window).toEqual({ fromWeek: f.week(25), toWeek: f.week(22) });
    expect(dashboard.missingWeeks).toEqual([]);
  });

  it('pools only the engines that are consented and in the plan into the headline', async () => {
    const f = await fixture({ providers: ['openai', 'google'] });
    const qs = await questions(f);
    for (const back of [3, 2, 1, 0]) await finishedWeek(f, back, qs);
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    const byEngine = Object.fromEntries(dashboard.engines.map((view) => [view.engine, view]));
    expect(byEngine.perplexity?.availability).toBe('not-consented');
    // Perplexity answered in the past, but is not consented now: it is not in the headline.
    expect(dashboard.headline).toMatchObject({
      availability: 'measured',
      answered: byEngine.chatgpt?.answered,
      mentioned: byEngine.chatgpt?.mentioned,
      share: byEngine.chatgpt?.share,
    });
    expect(dashboard.headline.answered).toBe(12);
    const headlineTrend = dashboard.trend.find((series) => series.engine === 'headline');
    const chatgptTrend = dashboard.trend.find((series) => series.engine === 'chatgpt');
    expect(headlineTrend?.points).toEqual(chatgptTrend?.points);
    expect(dashboard.positions.find((view) => view.engine === 'headline')).toMatchObject({
      mentionedAnswers: 4,
    });
  });

  describe('question detail', () => {
    it('gives the last 8 weekly and 3 monthly periods, newest first, with every attempt of an engine', async () => {
      const f = await fixture();
      const [question] = await questions(f);
      for (let back = 0; back < 10; back += 1) {
        const run = await seedRun(db.prisma, { site: f.ids, periodKey: f.week(back) });
        await seedResult(db.prisma, {
          run,
          question: question as MonitoredQuestion,
          engine: 'chatgpt',
          mentioned: true,
        });
      }
      for (const [index, key] of [
        'sm-2026-09-10',
        'sm-2026-10-10',
        'sm-2026-11-10',
        'sm-2026-12-10',
      ].entries()) {
        const run = await seedRun(db.prisma, {
          site: f.ids,
          cadence: 'monthly',
          periodKey: key,
          scheduledFor: new Date(Date.UTC(2026, 8 + index, 12)),
        });
        await seedResult(db.prisma, {
          run,
          question: question as MonitoredQuestion,
          engine: 'claude',
          mentioned: false,
        });
      }
      const newest = await db.prisma.visibilityRun.findFirstOrThrow({
        where: { monitoredSiteId: f.site.id, periodKey: f.dueWeek },
      });
      await db.prisma.visibilityAnswer.create({
        data: {
          runId: newest.id,
          questionId: (question as MonitoredQuestion).id,
          accountId: f.account.accountId,
          engine: 'chatgpt',
          provider: 'openai',
          modelId: 'gpt-6-luna',
          attempt: 2,
          status: 'ok',
          rawText: 'Re-ask text',
          answerHash: 'h2',
          askedAt: new Date('2027-01-20T09:30:00Z'),
        },
      });
      const detail = await f.service.questionDetail(
        f.account.accountId,
        f.site.id,
        (question as MonitoredQuestion).id,
      );
      const keys = detail.periods.map((period) => period.periodKey);
      expect(keys.filter((key) => !key.startsWith('sm-'))).toHaveLength(8);
      expect(keys.filter((key) => key.startsWith('sm-'))).toEqual([
        'sm-2026-12-10',
        'sm-2026-11-10',
        'sm-2026-10-10',
      ]);
      expect(detail.periods[0]?.periodKey).toBe(f.dueWeek);
      expect(detail.periods[0]?.engines[0]?.answers.map((answer) => answer.attempt)).toEqual([
        1, 2,
      ]);
      expect(detail.periods[0]?.engines[0]).toMatchObject({
        engine: 'chatgpt',
        modelId: 'gpt-6-luna',
        searchMode: 'web-search',
        result: { mentioned: true, confirmation: 'single' },
      });
      expect(questionDetailResponseSchema.safeParse(detail).success).toBe(true);
    });

    it('keeps an answer whose text was purged, as null text', async () => {
      const f = await fixture();
      const [question] = await questions(f);
      const run = await seedRun(db.prisma, { site: f.ids, periodKey: f.dueWeek });
      const { answerId } = await seedResult(db.prisma, {
        run,
        question: question as MonitoredQuestion,
        engine: 'gemini',
        mentioned: false,
      });
      await db.prisma.visibilityAnswer.update({ where: { id: answerId }, data: { rawText: null } });
      const detail = await f.service.questionDetail(
        f.account.accountId,
        f.site.id,
        (question as MonitoredQuestion).id,
      );
      expect(detail.periods[0]?.engines[0]?.answers[0]).toMatchObject({ status: 'ok', text: null });
      expect(detail.periods[0]?.engines[0]?.searchMode).toBe('model-knowledge');
    });

    it("reads a disabled question that has history, and answers 404 for another site's question", async () => {
      const f = await fixture();
      const disabled = await seedQuestion(db.prisma, { site: f.ids, status: 'disabled' });
      const run = await seedRun(db.prisma, { site: f.ids, periodKey: f.dueWeek });
      await seedResult(db.prisma, { run, question: disabled, engine: 'chatgpt', mentioned: true });
      const detail = await f.service.questionDetail(f.account.accountId, f.site.id, disabled.id);
      expect(detail.question.status).toBe('disabled');
      expect(detail.periods).toHaveLength(1);

      await expect(
        f.service.questionDetail(f.account.accountId, f.site.id, 'no-such-question'),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        f.service.questionDetail(f.account.accountId, f.site.id, 'no-such-question'),
      ).rejects.toBeInstanceOf(ApiError);
    });
  });
});
