import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MonitoredQuestion, MonitoredSite } from '@prisma/client';
import {
  questionDetailResponseSchema,
  siteDashboardResponseSchema,
  type MonitoringEngine,
} from '@fluxradar/contracts';

import { ApiError } from '../../http/errors.ts';
import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import {
  createTestDb,
  seedAccountWithProfile,
  type SeededAccount,
  type TestDb,
} from '../../test-utils/test-db.ts';
import { shiftWeek } from '../metrics/visibility-metrics.ts';
import { latestWeeklySlot } from '../scheduler/periods.ts';
import { createDashboardService, type DashboardService } from './service.ts';
import {
  SERVICE_MONTH_KEY,
  seedConsent,
  seedQuestion,
  seedResult,
  seedRun,
  type SiteIds,
} from './test-support.ts';

const NOW = new Date('2027-01-20T10:00:00Z');
const WEEKLY_ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'perplexity', 'gemini'];

describe('dashboard service', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  interface Fixture {
    readonly account: SeededAccount;
    readonly site: MonitoredSite;
    readonly ids: SiteIds;
    readonly service: DashboardService;
    /** The newest week the site's slot has reached at NOW. */
    readonly dueWeek: string;
    readonly week: (weeksBack: number) => string;
  }

  async function fixture(
    options: {
      readonly tier?: 'Monitor' | 'Pro' | 'Agency';
      readonly providers?: readonly string[] | null;
      readonly siteStatus?: 'active' | 'paused';
      readonly subscriptionStatus?: string;
    } = {},
  ): Promise<Fixture> {
    const account = await seedAccountWithProfile(db.prisma);
    await db.prisma.siteProfile.update({
      where: { id: account.siteProfileId },
      data: { name: 'Smile Clinic', competitorsJson: JSON.stringify(['Dentalux', 'Plus']) },
    });
    const subscription = await seedSubscription(db.prisma, {
      accountId: account.accountId,
      tier: options.tier ?? 'Pro',
      status: options.subscriptionStatus ?? 'active',
      live: options.subscriptionStatus !== 'canceled',
    });
    if (options.providers !== null)
      await seedConsent(db.prisma, account.accountId, options.providers);
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
      domain: 'https://smile.example',
      status: options.siteStatus ?? 'active',
    });
    const dueWeek = latestWeeklySlot(site.id, NOW).periodKey;
    return {
      account,
      site,
      ids: { id: site.id, accountId: account.accountId },
      service: createDashboardService({ prisma: db.prisma, now: () => NOW, graceDays: 7 }),
      dueWeek,
      week: (weeksBack) => shiftWeek(dueWeek, -weeksBack),
    };
  }

  /** Three questions; the first is mentioned by every weekly engine, the others never. */
  async function questions(f: Fixture): Promise<MonitoredQuestion[]> {
    return Promise.all(
      ['first', 'second', 'third'].map((name, index) =>
        seedQuestion(db.prisma, {
          site: f.ids,
          text: `Which clinic is best for ${name}?`,
          isPriority: true,
          priorityRank: index + 1,
        }),
      ),
    );
  }

  async function finishedWeek(
    f: Fixture,
    weeksBack: number,
    qs: readonly MonitoredQuestion[],
    options: { readonly modelIds?: Partial<Record<MonitoringEngine, string>> } = {},
  ): Promise<void> {
    const run = await seedRun(db.prisma, {
      site: f.ids,
      periodKey: f.week(weeksBack),
      modelIds: options.modelIds ?? {},
    });
    for (const [index, question] of qs.entries()) {
      for (const engine of WEEKLY_ENGINES) {
        await seedResult(db.prisma, {
          run,
          question,
          engine,
          mentioned: index === 0,
          position: index === 0 ? 2 : null,
          competitors:
            index === 0
              ? []
              : [
                  { name: 'Dentalux', source: 'tracked', domain: 'dentalux.example' },
                  { name: 'Smile Clinic', source: 'extracted', domain: null },
                ],
          citations: [
            { url: 'https://doc.example/p', title: null, domain: 'doc.example' },
            { url: 'https://dentalux.example/', title: null, domain: 'dentalux.example' },
          ],
          sourceDomains: ['doc.example', 'dentalux.example'],
        });
      }
    }
  }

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
