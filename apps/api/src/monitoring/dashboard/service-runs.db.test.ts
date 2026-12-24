import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MonitoredQuestion } from '@prisma/client';
import { questionDetailResponseSchema, type MonitoringEngine } from '@fluxradar/contracts';

import { seedMonitoredSite } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import { createDashboardFixtures } from './service-fixtures.ts';
import { SERVICE_MONTH_KEY, seedQuestion, seedResult, seedRun } from './test-support.ts';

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

  describe('"N of M" on a failed run', () => {
    const weeklyModels = {
      chatgpt: 'gpt-6-luna',
      perplexity: 'perplexity/sonar',
      gemini: 'gemini-3.8-flash',
    };

    it('counts the planned questions of a failed weekly run that wrote no rows: 0 of 3', async () => {
      const f = await fixture();
      await questions(f);
      await seedRun(db.prisma, {
        site: f.ids,
        periodKey: f.dueWeek,
        status: 'failed',
        modelIds: weeklyModels,
        plannedAnswers: 9,
      });
      const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
      expect(dashboard.usage.latestRun).toMatchObject({
        status: 'failed',
        plannedQuestions: 3,
        askedQuestions: 0,
      });
    });

    it('divides the plan by the planned engines, not the engines that have rows: 1 of 3', async () => {
      const f = await fixture();
      const [first] = await questions(f);
      const failed = await seedRun(db.prisma, {
        site: f.ids,
        periodKey: f.dueWeek,
        status: 'failed',
        modelIds: weeklyModels,
        plannedAnswers: 9,
      });
      await seedResult(db.prisma, {
        run: failed,
        question: first as MonitoredQuestion,
        engine: 'chatgpt',
        mentioned: false,
      });
      const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
      expect(dashboard.usage.latestRun).toMatchObject({
        status: 'failed',
        plannedQuestions: 3,
        askedQuestions: 1,
      });
    });

    it('falls back to the rows when the plan does not split over the planned engines', async () => {
      const f = await fixture();
      const qs = await questions(f);
      const failed = await seedRun(db.prisma, {
        site: f.ids,
        periodKey: f.dueWeek,
        status: 'failed',
        modelIds: weeklyModels,
        plannedAnswers: 8,
      });
      for (const question of qs.slice(0, 2) as MonitoredQuestion[]) {
        await seedResult(db.prisma, { run: failed, question, engine: 'chatgpt', mentioned: false });
      }
      const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
      expect(dashboard.usage.latestRun).toMatchObject({ plannedQuestions: 2, askedQuestions: 2 });
    });

    it('falls back to the rows for a failed monthly run, whose rotation does not split by engine', async () => {
      const f = await fixture();
      const qs = await questions(f);
      const failed = await seedRun(db.prisma, {
        site: f.ids,
        periodKey: SERVICE_MONTH_KEY,
        cadence: 'monthly',
        status: 'failed',
        modelIds: { ...weeklyModels, claude: 'claude-sonnet-5' },
        plannedAnswers: 16,
      });
      for (const question of qs.slice(0, 2) as MonitoredQuestion[]) {
        await seedResult(db.prisma, { run: failed, question, engine: 'chatgpt', mentioned: false });
      }
      const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
      const monthly = dashboard.runs.find((run) => run.cadence === 'monthly');
      expect(monthly).toMatchObject({ status: 'failed', plannedQuestions: 2, askedQuestions: 2 });
    });
  });

  describe('"N of M" from the question count the run stored', () => {
    const noModels = {} as const;

    it('reads a job-failed weekly run as 3 of 6 even when the consent widened after the plan', async () => {
      // Planned on two engines (12 items = 6 questions); all three are consented today.
      const f = await fixture();
      const qs = (await questions(f)) as MonitoredQuestion[];
      const failed = await seedRun(db.prisma, {
        site: f.ids,
        periodKey: f.dueWeek,
        status: 'failed',
        statusReason: 'job-failed',
        modelIds: noModels,
        plannedAnswers: 12,
        plannedQuestions: 6,
      });
      for (const question of qs) {
        for (const engine of ['chatgpt', 'perplexity'] as const) {
          await seedResult(db.prisma, { run: failed, question, engine, mentioned: false });
        }
      }
      const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
      expect(dashboard.usage.latestRun).toMatchObject({ plannedQuestions: 6, askedQuestions: 3 });
    });

    it('reads a run written before the count was stored by the engines that answered, not by the consent of today', async () => {
      const f = await fixture();
      const qs = (await questions(f)) as MonitoredQuestion[];
      const failed = await seedRun(db.prisma, {
        site: f.ids,
        periodKey: f.dueWeek,
        status: 'failed',
        statusReason: 'job-failed',
        modelIds: noModels,
        plannedAnswers: 12,
        plannedQuestions: null,
      });
      for (const question of qs) {
        for (const engine of ['chatgpt', 'perplexity'] as const) {
          await seedResult(db.prisma, { run: failed, question, engine, mentioned: false });
        }
      }
      const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
      expect(dashboard.usage.latestRun).toMatchObject({ plannedQuestions: 6, askedQuestions: 3 });
    });

    it('reads a job-failed monthly run as 5 of 10', async () => {
      const f = await fixture();
      const reached = await Promise.all(
        Array.from({ length: 5 }, (_unused, index) =>
          seedQuestion(db.prisma, { site: f.ids, isPriority: true, priorityRank: index + 1 }),
        ),
      );
      const failed = await seedRun(db.prisma, {
        site: f.ids,
        cadence: 'monthly',
        periodKey: SERVICE_MONTH_KEY,
        status: 'failed',
        statusReason: 'job-failed',
        modelIds: noModels,
        plannedAnswers: 10,
        plannedQuestions: 10,
      });
      for (const question of reached) {
        await seedResult(db.prisma, { run: failed, question, engine: 'claude', mentioned: false });
      }
      const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
      const monthly = dashboard.runs.find((run) => run.cadence === 'monthly');
      expect(monthly).toMatchObject({ plannedQuestions: 10, askedQuestions: 5 });
    });

    it('reads an open monthly run as its stored count', async () => {
      const f = await fixture();
      await seedRun(db.prisma, {
        site: f.ids,
        cadence: 'monthly',
        periodKey: SERVICE_MONTH_KEY,
        status: 'running',
        modelIds: noModels,
        plannedAnswers: 40,
        plannedQuestions: 25,
        finishedAt: null,
      });
      const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
      const monthly = dashboard.runs.find((run) => run.cadence === 'monthly');
      expect(monthly).toMatchObject({ status: 'running', plannedQuestions: 25, askedQuestions: 0 });
    });
  });

  describe('the latest run', () => {
    it('is a newer monthly run that stopped on its budget, with the allowance as its reason', async () => {
      const f = await fixture();
      const qs = await questions(f);
      await finishedWeek(f, 0, qs);
      await seedRun(db.prisma, {
        site: f.ids,
        cadence: 'monthly',
        periodKey: SERVICE_MONTH_KEY,
        status: 'budget-stopped',
        statusReason: 'budget',
        scheduledFor: new Date('2027-01-19T09:00:00Z'),
      });
      const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
      expect(dashboard.usage.latestRun).toMatchObject({
        cadence: 'monthly',
        status: 'budget-stopped',
        stopReason: 'allowance',
      });
    });

    it('is a newer monthly run that is deferred', async () => {
      const f = await fixture();
      const qs = await questions(f);
      await finishedWeek(f, 0, qs);
      await seedRun(db.prisma, {
        site: f.ids,
        cadence: 'monthly',
        periodKey: SERVICE_MONTH_KEY,
        status: 'deferred',
        finishedAt: null,
        scheduledFor: new Date('2027-01-19T09:00:00Z'),
      });
      const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
      expect(dashboard.usage.latestRun).toMatchObject({ cadence: 'monthly', status: 'deferred' });
    });

    it('stays the weekly run when the newer monthly run is only running, or the budget-stopped one is older', async () => {
      const f = await fixture();
      const qs = await questions(f);
      await finishedWeek(f, 0, qs);
      await seedRun(db.prisma, {
        site: f.ids,
        cadence: 'monthly',
        periodKey: SERVICE_MONTH_KEY,
        status: 'running',
        finishedAt: null,
        scheduledFor: new Date('2027-01-19T09:00:00Z'),
      });
      const running = await f.service.siteDashboard(f.account.accountId, f.site.id);
      expect(running.usage.latestRun).toMatchObject({ cadence: 'weekly', status: 'completed' });

      await db.prisma.visibilityRun.updateMany({
        where: { monitoredSiteId: f.site.id, cadence: 'monthly' },
        data: {
          status: 'budget-stopped',
          statusReason: 'budget',
          scheduledFor: new Date('2027-01-05T09:00:00Z'),
        },
      });
      const older = await f.service.siteDashboard(f.account.accountId, f.site.id);
      expect(older.usage.latestRun).toMatchObject({ cadence: 'weekly', status: 'completed' });
    });
  });

  it('counts the run plan in questions, not in question-and-engine items, when every engine answered', async () => {
    const f = await fixture();
    const qs = await questions(f);
    const run = await seedRun(db.prisma, {
      site: f.ids,
      periodKey: f.dueWeek,
      plannedAnswers: 9,
    });
    for (const question of qs) {
      for (const engine of WEEKLY_ENGINES) {
        await seedResult(db.prisma, { run, question, engine, mentioned: false });
      }
    }
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.usage.latestRun).toMatchObject({ plannedQuestions: 3, askedQuestions: 3 });
  });

  it('names an engine that is not consented or not in the plan, and does not measure it', async () => {
    const f = await fixture({ tier: 'Monitor', providers: ['openai'] });
    const qs = await questions(f);
    await finishedWeek(f, 0, qs);
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    const byEngine = Object.fromEntries(dashboard.engines.map((view) => [view.engine, view]));
    expect(byEngine.chatgpt?.availability).toBe('measured');
    expect(byEngine.perplexity?.availability).toBe('not-consented');
    expect(byEngine.gemini?.availability).toBe('not-consented');
    expect(byEngine.claude?.availability).toBe('not-in-plan');
    expect(dashboard.trend.map((series) => series.engine)).toEqual(['headline', 'chatgpt']);
  });

  it('treats an account without a consent as having none for any engine', async () => {
    const f = await fixture({ providers: null });
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.headline.availability).toBe('not-consented');
    // The three weekly engines and Claude, which then has to say why it is absent.
    expect(dashboard.engines.map((view) => view.availability)).toEqual(
      Array.from({ length: 4 }, () => 'not-consented'),
    );
  });

  it('gives Claude as one observation per service month, outside the headline', async () => {
    const f = await fixture();
    const qs = await questions(f);
    await finishedWeek(f, 0, qs);
    const monthly = await seedRun(db.prisma, {
      site: f.ids,
      cadence: 'monthly',
      periodKey: SERVICE_MONTH_KEY,
      scheduledFor: new Date('2027-01-12T09:00:00Z'),
    });
    await seedResult(db.prisma, {
      run: monthly,
      question: qs[0] as MonitoredQuestion,
      engine: 'claude',
      mentioned: true,
    });
    await seedResult(db.prisma, {
      run: monthly,
      question: qs[1] as MonitoredQuestion,
      engine: 'claude',
      mentioned: false,
    });
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.monthly).toEqual([
      {
        engine: 'claude',
        searchMode: 'web-search',
        serviceMonth: SERVICE_MONTH_KEY,
        share: 0.5,
        mentioned: 1,
        answered: 2,
        method: 'single-observation',
      },
    ]);
    expect(dashboard.headline.answered).toBe(6);
    expect(dashboard.engines.map((view) => view.engine)).not.toContain('claude');
  });

  it('marks the run where an engine starts answering with another model', async () => {
    const f = await fixture();
    const qs = await questions(f);
    await finishedWeek(f, 2, qs, {
      modelIds: { gemini: 'gemini-3.7-flash', chatgpt: 'gpt-6-luna' },
    });
    await finishedWeek(f, 1, qs, {
      modelIds: { gemini: 'gemini-3.7-flash', chatgpt: 'gpt-6-luna' },
    });
    await finishedWeek(f, 0, qs, {
      modelIds: { gemini: 'gemini-3.8-flash', chatgpt: 'gpt-6-luna' },
    });
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.modelChanges).toEqual([
      {
        engine: 'gemini',
        periodKey: f.dueWeek,
        fromModelId: 'gemini-3.7-flash',
        toModelId: 'gemini-3.8-flash',
      },
    ]);
  });

  it('marks a model change against the same cadence, whatever runs of the other cadence came between', async () => {
    const f = await fixture();
    const qs = await questions(f);
    await finishedWeek(f, 2, qs, { modelIds: { chatgpt: 'model-x' } });
    await finishedWeek(f, 1, qs, { modelIds: { chatgpt: 'model-y' } });
    await finishedWeek(f, 0, qs, { modelIds: { chatgpt: 'model-y' } });
    const day = 86_400_000;
    const weekRun = async (weeksBack: number) =>
      db.prisma.visibilityRun.findFirstOrThrow({
        where: { monitoredSiteId: f.site.id, cadence: 'weekly', periodKey: f.week(weeksBack) },
      });
    // Monthly runs sit in time between the weekly ones: weekly X, monthly Y, weekly Y.
    await seedRun(db.prisma, {
      site: f.ids,
      cadence: 'monthly',
      periodKey: 'sm-2027-01-05',
      scheduledFor: new Date((await weekRun(2)).scheduledFor.getTime() + day),
      modelIds: { chatgpt: 'model-y' },
    });
    await seedRun(db.prisma, {
      site: f.ids,
      cadence: 'monthly',
      periodKey: 'sm-2027-02-05',
      scheduledFor: new Date((await weekRun(0)).scheduledFor.getTime() + day),
      modelIds: { chatgpt: 'model-z' },
    });
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.modelChanges).toEqual([
      { engine: 'chatgpt', periodKey: f.week(1), fromModelId: 'model-x', toModelId: 'model-y' },
      {
        engine: 'chatgpt',
        periodKey: 'sm-2027-02-05',
        fromModelId: 'model-y',
        toModelId: 'model-z',
      },
    ]);
  });

  it("reports sources, competitors and directories from this site's own answers only", async () => {
    const f = await fixture();
    const qs = await questions(f);
    await finishedWeek(f, 0, qs);
    const other = await seedAccountWithProfile(db.prisma);
    const otherSite = await seedMonitoredSite(db.prisma, {
      accountId: other.accountId,
      siteProfileId: other.siteProfileId,
      domain: 'https://other.example',
    });
    const otherIds = { id: otherSite.id, accountId: other.accountId };
    const otherQuestion = await seedQuestion(db.prisma, { site: otherIds });
    const otherRun = await seedRun(db.prisma, { site: otherIds, periodKey: f.dueWeek });
    await seedResult(db.prisma, {
      run: otherRun,
      question: otherQuestion,
      engine: 'chatgpt',
      mentioned: true,
      competitors: [{ name: 'Leaked Rival', source: 'extracted', domain: null }],
      citations: [{ url: 'https://leak.example/', title: null, domain: 'leak.example' }],
      sourceDomains: ['leak.example'],
    });
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.sources.map((source) => source.domain)).toEqual([
      'dentalux.example',
      'doc.example',
    ]);
    expect(
      dashboard.sources.find((source) => source.domain === 'dentalux.example')?.competitor,
    ).toBe(true);
    const names = dashboard.shareOfVoice.recommendedInstead.map((item) => item.name);
    expect(names).toEqual(['Dentalux']);
    expect(JSON.stringify(dashboard)).not.toContain('Leaked Rival');
    expect(JSON.stringify(dashboard)).not.toContain('leak.example');
  });

  it('keeps the raw answer text out of the dashboard and in the question detail only', async () => {
    const f = await fixture();
    const [first] = await questions(f);
    const run = await seedRun(db.prisma, { site: f.ids, periodKey: f.dueWeek });
    await seedResult(db.prisma, {
      run,
      question: first as MonitoredQuestion,
      engine: 'perplexity',
      mentioned: true,
      rawText: 'RAW-PERPLEXITY-TEXT',
      citations: [{ url: 'https://doc.example/p', title: 'Doc', domain: 'doc.example' }],
    });
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(JSON.stringify(dashboard)).not.toContain('RAW-PERPLEXITY-TEXT');
    const detail = await f.service.questionDetail(
      f.account.accountId,
      f.site.id,
      (first as MonitoredQuestion).id,
    );
    expect(JSON.stringify(detail)).toContain('RAW-PERPLEXITY-TEXT');
    expect(questionDetailResponseSchema.safeParse(detail).success).toBe(true);
  });

  it('shows dates in the account time zone, UTC without settings', async () => {
    const f = await fixture();
    expect((await f.service.siteDashboard(f.account.accountId, f.site.id)).displayTimeZone).toBe(
      'UTC',
    );
    await db.prisma.monitoringSettings.create({
      data: { accountId: f.account.accountId, timezone: 'Europe/Kyiv', unsubscribeToken: 'tok-1' },
    });
    expect((await f.service.siteDashboard(f.account.accountId, f.site.id)).displayTimeZone).toBe(
      'Europe/Kyiv',
    );
  });

  it('lists active and paused questions with their latest cell per engine and cadence', async () => {
    const f = await fixture();
    const qs = await questions(f);
    await seedQuestion(db.prisma, {
      site: f.ids,
      text: 'Disabled one, hidden?',
      status: 'disabled',
    });
    const paused = await seedQuestion(db.prisma, {
      site: f.ids,
      text: 'Paused one, shown?',
      status: 'paused',
    });
    await finishedWeek(f, 1, qs);
    await finishedWeek(f, 0, qs);
    const dashboard = await f.service.siteDashboard(f.account.accountId, f.site.id);
    expect(dashboard.questions.map((row) => row.questionId)).toContain(paused.id);
    expect(dashboard.questions.map((row) => row.text)).not.toContain('Disabled one, hidden?');
    const first = dashboard.questions.find(
      (row) => row.questionId === (qs[0] as MonitoredQuestion).id,
    );
    expect(first?.latest).toEqual(
      WEEKLY_ENGINES.map((engine) => ({
        engine,
        cadence: 'weekly',
        periodKey: f.dueWeek,
        mentioned: true,
        position: 2,
        confirmation: 'single',
      })),
    );
  });
});
