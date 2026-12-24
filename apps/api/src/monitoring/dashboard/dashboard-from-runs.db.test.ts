// The dashboard on numbers that real runs wrote: the visibility-run handler on fake
// engines (the whole road: no-search check, limiter, spend guard, database ledger)
// over six ISO weeks of an injected clock, then the 5c dashboard read after every week.
//
// The expectations are not read back from the metric code. `settleStored` rebuilds
// every item's value from the stored answer rows alone, by the rules of PLAN §13 and
// Interface B, and `tally` counts those values over a window written out as literal
// week keys. Where a number is the point of a scenario (the flip week's unconfirmed
// items, the budget-skipped rows) the scenario's own preconditions are asserted too,
// so a script that stops producing the situation fails here instead of passing empty.

import type { VisibilityAnswer } from '@prisma/client';
import type {
  MonitoringEngine,
  QuestionDetailResponse,
  SiteDashboardResponse,
  VisibilityShareView,
} from '@fluxradar/contracts';
import { beforeAll, describe, expect, it } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import type { TestDb } from '../../test-utils/test-db.ts';
import { createVisibilityEngines } from '../ai-factory.ts';
import { DEFAULT_MONITORING_MODELS, monitoringPrices } from '../config.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import { checkEngineBounds } from '../runs/engine-requests.ts';
import type { VisibilityEngines } from '../runs/engines.ts';
import { fakeScript, type FakeEngineScript } from '../runs/fake-engines.ts';
import { seedRun, seedRunWorld, type RunWorld } from '../runs/test-support.ts';
import {
  advancingSleep,
  clock,
  contextOf,
  runHandler,
  spendError,
  tiers,
  useRunDb,
} from '../runs/visibility-job-harness.ts';
import { createDashboardService, type DashboardService } from './service.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useRunDb();

type Engine = Extract<MonitoringEngine, 'chatgpt' | 'perplexity' | 'gemini'>;
const ENGINES: readonly Engine[] = ['chatgpt', 'perplexity', 'gemini'];
const HEADLINE_ENGINES: readonly Engine[] = ['chatgpt', 'perplexity'];

const WEEKS = ['2027-W02', '2027-W03', '2027-W04', '2027-W05', '2027-W06', '2027-W07'] as const;
type Week = (typeof WEEKS)[number];
const MONDAY: Readonly<Record<Week, string>> = {
  '2027-W02': '2027-01-11',
  '2027-W03': '2027-01-18',
  '2027-W04': '2027-01-25',
  '2027-W05': '2027-02-01',
  '2027-W06': '2027-02-08',
  '2027-W07': '2027-02-15',
};
// Four ISO weeks ending at each week, written out: 2026 has a week 53.
const ROLLING: Readonly<Record<Week, readonly string[]>> = {
  '2027-W02': ['2026-W52', '2026-W53', '2027-W01', '2027-W02'],
  '2027-W03': ['2026-W53', '2027-W01', '2027-W02', '2027-W03'],
  '2027-W04': ['2027-W01', '2027-W02', '2027-W03', '2027-W04'],
  '2027-W05': ['2027-W02', '2027-W03', '2027-W04', '2027-W05'],
  '2027-W06': ['2027-W03', '2027-W04', '2027-W05', '2027-W06'],
  '2027-W07': ['2027-W04', '2027-W05', '2027-W06', '2027-W07'],
};

const QUESTION_COUNT = 10;
const WEEKLY_ENGINE_COUNT = ENGINES.length;
const POOL_PER_ENGINE = 2; // floor(0.2 x 10 questions)
const RUN_ANSWERS = QUESTION_COUNT * WEEKLY_ENGINE_COUNT;

const FLIP_SEED = 'mon5e-flip-20';
const SWITCH_SEED = 'mon5e-switch-1';
// Each engine's ledger refuses after its own number of questions, so the stopped week has
// a question that is skipped on one engine only (D-C48: "asked" means no skipped item).
const BUDGET_STOP_AFTER: Readonly<Record<Engine, number>> = {
  chatgpt: 5,
  perplexity: 5,
  gemini: 4,
};
const SKIPPED_PER_ENGINE: Readonly<Record<Engine, number>> = {
  chatgpt: QUESTION_COUNT - BUDGET_STOP_AFTER.chatgpt,
  perplexity: QUESTION_COUNT - BUDGET_STOP_AFTER.perplexity,
  gemini: QUESTION_COUNT - BUDGET_STOP_AFTER.gemini,
};
// One engine's share of answers in a week come back refused, never mentioned or not.
const REFUSED_SHARE = 0.4;
// Pinned after the first run: the refused chatgpt answers of the switch script's week W03.
const REFUSED_COUNT = 4;
const REJECT_ALL = { preBilling: 0, maybeBilled: 0, refused: 0, rejected: 1 } as const;

// ---------------------------------------------------------------------------
// The independent oracle: values rebuilt from stored answer rows
// ---------------------------------------------------------------------------

type Exclusion = 'failed' | 'refused' | 'budget-skipped';
interface Outcome {
  readonly week: string;
  readonly questionId: string;
  readonly engine: Engine;
  readonly mentioned: boolean | null;
  readonly confirmation: 'single' | 'confirmed' | 'reverted' | 'unconfirmed' | 'no-answer';
  readonly exclusion: Exclusion | null;
  readonly answers: readonly VisibilityAnswer[];
}

function settle(answers: readonly VisibilityAnswer[], previous: boolean | undefined) {
  const [first, reask] = answers.filter((answer) => answer.status === 'ok');
  if (first === undefined) {
    const last = answers[answers.length - 1] as VisibilityAnswer;
    return { mentioned: null, confirmation: 'no-answer', exclusion: last.status as Exclusion };
  }
  const firstValue = first.brandMentioned === true;
  if (previous === undefined || previous === firstValue) {
    return { mentioned: firstValue, confirmation: 'single', exclusion: null } as const;
  }
  if (reask === undefined) {
    return { mentioned: firstValue, confirmation: 'unconfirmed', exclusion: null } as const;
  }
  return (reask.brandMentioned === true) === firstValue
    ? ({ mentioned: firstValue, confirmation: 'confirmed', exclusion: null } as const)
    : ({ mentioned: previous, confirmation: 'reverted', exclusion: null } as const);
}

/** Every item of every weekly run of a site, settled week by week from the answer rows alone. */
async function settleStored(siteId: string): Promise<Outcome[]> {
  const runs = await db.prisma.visibilityRun.findMany({
    where: { monitoredSiteId: siteId, cadence: 'weekly' },
    orderBy: { periodKey: 'asc' },
  });
  const previous = new Map<string, boolean>();
  const outcomes: Outcome[] = [];
  for (const run of runs) {
    const rows = await db.prisma.visibilityAnswer.findMany({
      where: { runId: run.id },
      orderBy: { attempt: 'asc' },
    });
    const items = new Map<string, VisibilityAnswer[]>();
    for (const row of rows) {
      const key = `${row.questionId}|${row.engine}`;
      items.set(key, [...(items.get(key) ?? []), row]);
    }
    for (const [key, answers] of items) {
      const settled = settle(answers, previous.get(key));
      if (settled.mentioned !== null) previous.set(key, settled.mentioned);
      outcomes.push({
        week: run.periodKey,
        questionId: (answers[0] as VisibilityAnswer).questionId,
        engine: (answers[0] as VisibilityAnswer).engine as Engine,
        answers,
        ...settled,
      } as Outcome);
    }
  }
  return outcomes;
}

interface Tally {
  readonly mentioned: number;
  readonly answered: number;
  readonly unconfirmed: number;
  readonly failed: number;
  readonly refused: number;
  readonly budgetSkipped: number;
}

function tally(outcomes: readonly Outcome[], weeks: readonly string[], engines: readonly Engine[]) {
  const inScope = outcomes.filter(
    (outcome) => weeks.includes(outcome.week) && engines.includes(outcome.engine),
  );
  const answered = inScope.filter((outcome) => outcome.exclusion === null);
  const excluded = (kind: Exclusion): number =>
    inScope.filter((outcome) => outcome.exclusion === kind).length;
  return {
    mentioned: answered.filter((outcome) => outcome.mentioned === true).length,
    answered: answered.length,
    unconfirmed: answered.filter((outcome) => outcome.confirmation === 'unconfirmed').length,
    failed: excluded('failed'),
    refused: excluded('refused'),
    budgetSkipped: excluded('budget-skipped'),
  } satisfies Tally;
}

const shareOf = (counts: Tally): number | null =>
  counts.answered === 0 ? null : counts.mentioned / counts.answered;

function expectShareView(view: VisibilityShareView | undefined, counts: Tally, week: Week) {
  expect(view).toBeDefined();
  expect(view).toMatchObject({
    availability: 'measured',
    method: 'rolling-4-weeks',
    mentioned: counts.mentioned,
    answered: counts.answered,
    unconfirmed: counts.unconfirmed,
    excluded: {
      failed: counts.failed,
      refused: counts.refused,
      budgetSkipped: counts.budgetSkipped,
    },
    window: { fromWeek: ROLLING[week][0], toWeek: week },
  });
  expect(view?.share).toBeCloseTo(shareOf(counts) ?? Number.NaN, 4);
}

function expectAllViews(
  dashboard: SiteDashboardResponse,
  outcomes: readonly Outcome[],
  week: Week,
) {
  const weeks = ROLLING[week];
  expectShareView(dashboard.headline, tally(outcomes, weeks, HEADLINE_ENGINES), week);
  expect(dashboard.headline.searchMode).toBe('web-search');
  for (const engine of ENGINES) {
    const view = dashboard.engines.find((candidate) => candidate.engine === engine);
    expectShareView(view, tally(outcomes, weeks, [engine]), week);
    expect(view?.searchMode).toBe(engine === 'gemini' ? 'model-knowledge' : 'web-search');
  }
}

/** The rule of §13: up or down only for 10 points or more, and only with 20 answers on both sides. */
function expectedVerdict(latest: Tally | undefined, earlier: Tally | undefined) {
  const enough = (counts: Tally | undefined): counts is Tally =>
    counts !== undefined && counts.answered >= 20;
  if (!enough(latest) || !enough(earlier)) return { direction: 'not-enough-data', deltaPp: null };
  const delta =
    Math.round((latest.mentioned / latest.answered - earlier.mentioned / earlier.answered) * 1000) /
    10;
  return { direction: delta >= 10 ? 'up' : delta <= -10 ? 'down' : 'stable', deltaPp: delta };
}

function expectTrends(
  dashboard: SiteDashboardResponse,
  outcomes: readonly Outcome[],
  finished: readonly Week[],
  span: readonly Week[],
) {
  const groups: [string, readonly Engine[]][] = [
    ['headline', HEADLINE_ENGINES],
    ...ENGINES.map((engine): [string, readonly Engine[]] => [engine, [engine]]),
  ];
  expect(dashboard.trend.map((trend) => trend.engine)).toEqual(groups.map(([name]) => name));
  for (const [name, engines] of groups) {
    const trend = dashboard.trend.find((candidate) => candidate.engine === name);
    const windowAt = (week: Week) => tally(outcomes, ROLLING[week], engines);
    expect(trend?.points).toEqual(
      span.map((week) => {
        if (!finished.includes(week)) return { periodKey: week, share: null, answered: 0 };
        const counts = windowAt(week);
        return {
          periodKey: week,
          share:
            counts.answered === 0 ? null : expect.closeTo(counts.mentioned / counts.answered, 4),
          answered: counts.answered,
        };
      }),
    );
    const last = span[span.length - 1] as Week;
    const earlierWeek = WEEKS[WEEKS.indexOf(last) - 4];
    const verdict = expectedVerdict(
      windowAt(last),
      earlierWeek !== undefined && finished.includes(earlierWeek)
        ? windowAt(earlierWeek)
        : undefined,
    );
    expect(trend).toMatchObject({ direction: verdict.direction, deltaPp: verdict.deltaPp });
  }
}

// ---------------------------------------------------------------------------
// Running the weeks
// ---------------------------------------------------------------------------

interface WeekStep {
  readonly week: Week;
  /** False leaves the week without a run: a gap in the history. */
  readonly runs: boolean;
  readonly script?: FakeEngineScript;
  /** The ledger refuses each engine's questions after its number, as an exhausted budget does. */
  readonly budgetStopsAfterQuestions?: Readonly<Record<Engine, number>>;
}

interface Backfill {
  readonly world: RunWorld;
  readonly service: DashboardService;
  readonly questionIds: readonly string[];
  readonly snapshots: ReadonlyMap<Week | 'before', SiteDashboardResponse>;
  readonly runs: ReadonlyMap<Week, Awaited<ReturnType<typeof seedRun>>>;
  readonly alerters: ReadonlyMap<Week, RecordingOwnerAlerter>;
  readonly outcomes: readonly Outcome[];
}

const at = (day: string, time: string): string => `${day}T${time}Z`;
const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function ledgerFor(alerter: RecordingOwnerAlerter): DbSpendLedger {
  const bounds = checkEngineBounds({
    models: DEFAULT_MONITORING_MODELS,
    tiers,
    prices: createPriceTable(monitoringPrices().models),
  });
  return new DbSpendLedger({
    prisma: db.prisma,
    now: clock.now,
    dailyCapMicroUsd: 1_000_000_000,
    snapshotDailyCapMicroUsd: 1_000_000_000,
    alerter,
    graceDays: 7,
    tiers,
    runAnswerBounds: { weekly: bounds.costliestWeekly, monthly: bounds.costliestMonthly },
  });
}

function stopAfterQuestions(
  inner: VisibilityEngines,
  questions: Readonly<Record<Engine, number>>,
): VisibilityEngines {
  return {
    ask: (engine, input) =>
      input.sequence > questions[engine as Engine]
        ? Promise.reject(spendError('budget'))
        : inner.ask(engine, input),
    extract: (input) => inner.extract(input),
  };
}

async function seedQuestionsWithIds(world: RunWorld, prefix: string): Promise<string[]> {
  const site = world.sites[0]!;
  const ids: string[] = [];
  for (let index = 1; index <= QUESTION_COUNT; index += 1) {
    const id = `${prefix}-q${String(index).padStart(2, '0')}`;
    await db.prisma.monitoredQuestion.create({
      data: {
        id,
        monitoredSiteId: site.id,
        accountId: site.accountId,
        text: `Which provider is best for need ${String(index)}?`,
        normalizedHash: id,
        language: 'en',
        source: 'manual',
        status: 'active',
        isPriority: true,
        priorityRank: index,
        createdAt: new Date(Date.parse('2027-01-10T12:00:00Z') + index * 1000),
      },
    });
    ids.push(id);
  }
  return ids;
}

/** Runs the steps in order and reads the dashboard when each week is over. */
async function backfill(
  prefix: string,
  base: FakeEngineScript,
  steps: readonly WeekStep[],
): Promise<Backfill> {
  const world = await seedRunWorld(db.prisma, { tier: 'Pro' });
  // The seeded period ends 2027-02-10; the backfill runs on to the week of 2027-02-15.
  await db.prisma.subscription.update({
    where: { id: world.subscriptionId },
    data: { currentPeriodEnd: new Date('2027-03-10T12:00:00Z') },
  });
  const site = world.sites[0]!;
  const questionIds = await seedQuestionsWithIds(world, prefix);
  const service = createDashboardService({ prisma: db.prisma, now: clock.now, graceDays: 7 });
  const read = (): Promise<SiteDashboardResponse> =>
    service.siteDashboard(world.accountId, site.id);

  const snapshots = new Map<Week | 'before', SiteDashboardResponse>();
  const runs = new Map<Week, Awaited<ReturnType<typeof seedRun>>>();
  const alerters = new Map<Week, RecordingOwnerAlerter>();
  clock.set(at(MONDAY[WEEKS[0]], '00:30:00'));
  snapshots.set('before', await read());

  for (const step of steps) {
    if (step.runs) {
      const runAt = at(addDays(MONDAY[step.week], 2), '10:00:00');
      clock.set(runAt);
      const run = await seedRun(db.prisma, world, site, {
        periodKey: step.week,
        scheduledFor: new Date(runAt),
      });
      const alerter = new RecordingOwnerAlerter();
      const ledger = ledgerFor(alerter);
      const road = createVisibilityEngines({
        prisma: db.prisma,
        mode: 'fake',
        models: DEFAULT_MONITORING_MODELS,
        limiter: providerRateLimiter(tiers, clock.now, advancingSleep),
        ledger,
        fakeScript: step.script ?? base,
        logger: silentLogger,
      });
      const engines =
        step.budgetStopsAfterQuestions === undefined
          ? road
          : stopAfterQuestions(road, step.budgetStopsAfterQuestions);
      const context = { ...contextOf(engines, { alerter }), ledger };
      expect(await runHandler(run, context)).toEqual({ outcome: 'done' });
      runs.set(step.week, run);
      alerters.set(step.week, alerter);
    }
    clock.set(at(addDays(MONDAY[step.week], 6), '23:59:00'));
    snapshots.set(step.week, await read());
  }
  return {
    world,
    service,
    questionIds,
    snapshots,
    runs,
    alerters,
    outcomes: await settleStored(site.id),
  };
}

const snapshotOf = (run: Backfill, week: Week | 'before'): SiteDashboardResponse =>
  run.snapshots.get(week) as SiteDashboardResponse;
const storedRunOf = (run: Backfill, week: Week) =>
  db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.runs.get(week)!.id } });
const askedIn = (outcomes: readonly Outcome[], week: Week) =>
  outcomes.filter((outcome) => outcome.week === week);

// ---------------------------------------------------------------------------
// Sub-scenario 1: flip, then a budget stop
// ---------------------------------------------------------------------------

describe('dashboard from real runs: the flip script, with a budget stop', () => {
  let flip: Backfill;

  beforeAll(async () => {
    flip = await backfill('mon5e-flip', fakeScript('flip', FLIP_SEED, '2027-W05'), [
      { week: '2027-W02', runs: true },
      { week: '2027-W03', runs: true },
      { week: '2027-W04', runs: true },
      { week: '2027-W05', runs: true },
      { week: '2027-W06', runs: true, budgetStopsAfterQuestions: BUDGET_STOP_AFTER },
      { week: '2027-W07', runs: true },
    ]);
  }, 120_000);

  it('is empty before the first run, collecting until four weeks have finished, then ready', () => {
    expect(snapshotOf(flip, 'before')).toMatchObject({
      state: 'empty',
      runs: [],
      headline: { availability: 'no-data-yet', share: null, window: null },
    });
    const states = WEEKS.map((week) => snapshotOf(flip, week).state);
    expect(states).toEqual(['collecting', 'collecting', 'collecting', 'ready', 'ready', 'ready']);
  });

  it('shows each engine and the headline as the share of answers that mention the brand', () => {
    for (const week of WEEKS) expectAllViews(snapshotOf(flip, week), flip.outcomes, week);

    // The window of the first week holds that week's 10 answers per engine, and the
    // script mentions the brand in some of them but not in all.
    const first = snapshotOf(flip, '2027-W02');
    for (const view of first.engines) {
      expect(view.answered).toBe(QUESTION_COUNT);
      expect(view.mentioned).toBeGreaterThan(0);
      expect(view.mentioned).toBeLessThan(QUESTION_COUNT);
    }
    expect(first.headline.answered).toBe(2 * QUESTION_COUNT);
    expect(first.headline.mentioned).toBe(
      first.engines
        .filter((view) => view.engine !== 'gemini')
        .reduce((sum, view) => sum + view.mentioned, 0),
    );
    expect(first.headline.unconfirmed).toBe(0);
  });

  it('counts the flip week as unconfirmed beyond the re-ask pool, and nowhere else', async () => {
    const flipWeek = askedIn(flip.outcomes, '2027-W05');
    const previousWeek = askedIn(flip.outcomes, '2027-W04');
    const flipped = flipWeek.filter((outcome) => {
      const before = previousWeek.find(
        (candidate) =>
          candidate.questionId === outcome.questionId && candidate.engine === outcome.engine,
      );
      return before?.mentioned !== outcome.answers[0]?.brandMentioned;
    });
    const unconfirmed = flipWeek.filter((outcome) => outcome.confirmation === 'unconfirmed');
    const confirmed = flipWeek.filter((outcome) => outcome.confirmation === 'confirmed');

    // Preconditions of the scenario: more flips than the pool of 2 per engine can re-ask.
    expect(flipped.length).toBeGreaterThan(POOL_PER_ENGINE * WEEKLY_ENGINE_COUNT);
    expect(confirmed).toHaveLength(POOL_PER_ENGINE * WEEKLY_ENGINE_COUNT);
    expect(unconfirmed).toHaveLength(flipped.length - confirmed.length);
    expect(confirmed.every((outcome) => outcome.answers.length === 2)).toBe(true);
    expect(unconfirmed.every((outcome) => outcome.answers.length === 1)).toBe(true);
    expect((await storedRunOf(flip, '2027-W05')).extraRequestsUsed).toBe(confirmed.length);

    // Before the flip nothing is unconfirmed; from the flip week it is counted in the window.
    for (const week of ['2027-W03', '2027-W04'] as const) {
      const dashboard = snapshotOf(flip, week);
      expect([dashboard.headline, ...dashboard.engines].map((view) => view.unconfirmed)).toEqual([
        0, 0, 0, 0,
      ]);
    }
    const dashboard = snapshotOf(flip, '2027-W05');
    for (const engine of ENGINES) {
      const expected = unconfirmed.filter((outcome) => outcome.engine === engine).length;
      expect(dashboard.engines.find((view) => view.engine === engine)?.unconfirmed).toBe(expected);
    }
    expect(dashboard.headline.unconfirmed).toBe(
      unconfirmed.filter((outcome) => outcome.engine !== 'gemini').length,
    );
    expect(dashboard.headline.unconfirmed).toBeGreaterThan(0);
    // The window still reaches the flip week at the end of the backfill.
    expect(snapshotOf(flip, '2027-W07').headline.unconfirmed).toBe(dashboard.headline.unconfirmed);
  });

  it('leaves budget-skipped rows out of the denominators and counts them beside', async () => {
    const stopped = await storedRunOf(flip, '2027-W06');
    expect(stopped).toMatchObject({ status: 'budget-stopped', plannedAnswers: RUN_ANSWERS });
    const skippedRows = await db.prisma.visibilityAnswer.findMany({
      where: { runId: stopped.id, status: 'budget-skipped' },
    });
    const skippedTotal = ENGINES.reduce((sum, engine) => sum + SKIPPED_PER_ENGINE[engine], 0);
    expect(skippedTotal).toBe(16);
    expect(skippedRows).toHaveLength(skippedTotal);
    expect(skippedRows.every((row) => row.costMicroUsd === 0 && row.rawText === null)).toBe(true);
    expect(flip.alerters.get('2027-W06')?.alerts.map((alert) => alert.key)).toEqual([
      'run-budget-stopped',
    ]);

    for (const week of ['2027-W06', '2027-W07'] as const) {
      const dashboard = snapshotOf(flip, week);
      for (const view of dashboard.engines) {
        expect(view.excluded).toEqual({
          failed: 0,
          refused: 0,
          budgetSkipped: SKIPPED_PER_ENGINE[view.engine as Engine],
        });
      }
      expect(dashboard.headline.excluded.budgetSkipped).toBe(10);
      expectAllViews(dashboard, flip.outcomes, week);
    }
    // Four weeks of 10 answers per engine, minus each engine's skipped ones: not "not mentioned".
    expect(snapshotOf(flip, '2027-W06').engines.map((view) => view.answered)).toEqual([35, 35, 34]);
    expect(snapshotOf(flip, '2027-W05').headline.excluded.budgetSkipped).toBe(0);
  });

  it('says "N of M questions were asked" after the budget stop', () => {
    const { runs } = snapshotOf(flip, '2027-W07');
    expect(runs.map((run) => [run.periodKey, run.status])).toEqual([
      ['2027-W07', 'completed'],
      ['2027-W06', 'budget-stopped'],
      ['2027-W05', 'completed'],
      ['2027-W04', 'completed'],
      ['2027-W03', 'completed'],
      ['2027-W02', 'completed'],
    ]);
    const stoppedWeek = askedIn(flip.outcomes, '2027-W06');
    const questionsWith = (keep: (outcome: Outcome) => boolean) =>
      new Set(stoppedWeek.filter(keep).map((outcome) => outcome.questionId));
    const withSkippedItem = questionsWith((outcome) => outcome.exclusion === 'budget-skipped');
    const withAnsweredItem = questionsWith((outcome) => outcome.exclusion === null);
    // Question 5 was answered by two engines and skipped by gemini: it was not "asked" (D-C48).
    expect(withAnsweredItem.size).toBe(5);
    expect(withSkippedItem.size).toBe(6);
    expect(stoppedWeek.filter((outcome) => outcome.exclusion === null)).toHaveLength(14);
    expect(runs[1]).toMatchObject({
      plannedQuestions: QUESTION_COUNT,
      askedQuestions: QUESTION_COUNT - withSkippedItem.size,
    });
    expect(runs[1]?.askedQuestions).toBe(4);
    expect(runs[1]?.askedQuestions).not.toBe(withAnsweredItem.size);
    expect(runs.filter((run) => run.status === 'completed')).toSatisfy((rows: typeof runs) =>
      rows.every((run) => run.plannedQuestions === 10 && run.askedQuestions === 10),
    );
    expect(snapshotOf(flip, '2027-W07').usage.latestRun).toEqual(runs[0]);
  });

  it('draws a trend with a point per finished week, no gap, no model-change mark', () => {
    for (const week of WEEKS) {
      const dashboard = snapshotOf(flip, week);
      const finished = WEEKS.slice(0, WEEKS.indexOf(week) + 1);
      expectTrends(dashboard, flip.outcomes, finished, finished);
      expect(dashboard.missingWeeks).toEqual([]);
      expect(dashboard.modelChanges).toEqual([]);
    }
  });

  it('shows the flipped question as a confirmed re-ask and a skipped question as skipped', async () => {
    const confirmed = askedIn(flip.outcomes, '2027-W05').find(
      (outcome) => outcome.confirmation === 'confirmed',
    )!;
    const skipped = askedIn(flip.outcomes, '2027-W06').find(
      (outcome) => outcome.exclusion === 'budget-skipped',
    )!;
    const detail = (questionId: string): Promise<QuestionDetailResponse> =>
      flip.service.questionDetail(flip.world.accountId, flip.world.sites[0]!.id, questionId);

    const confirmedDetail = await detail(confirmed.questionId);
    expect(confirmedDetail.periods.map((period) => period.periodKey)).toEqual([...WEEKS].reverse());
    const cell = confirmedDetail.periods
      .find((period) => period.periodKey === '2027-W05')
      ?.engines.find((engine) => engine.engine === confirmed.engine);
    expect(cell?.result).toMatchObject({
      mentioned: confirmed.mentioned,
      confirmation: 'confirmed',
    });
    expect(cell?.answers.map((answer) => [answer.attempt, answer.status])).toEqual([
      [1, 'ok'],
      [2, 'ok'],
    ]);

    const skippedDetail = await detail(skipped.questionId);
    const skippedCell = skippedDetail.periods
      .find((period) => period.periodKey === '2027-W06')
      ?.engines.find((engine) => engine.engine === skipped.engine);
    expect(skippedCell?.result).toMatchObject({ mentioned: null, confirmation: 'no-answer' });
    expect(skippedCell?.answers.map((answer) => answer.status)).toEqual(['budget-skipped']);
  });
});

// ---------------------------------------------------------------------------
// Sub-scenario 2: model switch, a missing week, a partial and a failed run
// ---------------------------------------------------------------------------

describe('dashboard from real runs: the model-switch script, with a gap and failing weeks', () => {
  const switching = fakeScript('model-switch', SWITCH_SEED, '2027-W05');
  const geminiRejected: FakeEngineScript = {
    ...switching,
    failures: { gemini: REJECT_ALL },
  };
  const everythingRejected: FakeEngineScript = {
    ...switching,
    failures: { chatgpt: REJECT_ALL, perplexity: REJECT_ALL, gemini: REJECT_ALL },
  };
  const chatgptRefused: FakeEngineScript = {
    ...switching,
    failures: { chatgpt: { preBilling: 0, maybeBilled: 0, refused: REFUSED_SHARE } },
  };
  let switched: Backfill;

  beforeAll(async () => {
    switched = await backfill('mon5e-switch', switching, [
      { week: '2027-W02', runs: true },
      { week: '2027-W03', runs: true, script: chatgptRefused },
      { week: '2027-W04', runs: false },
      { week: '2027-W05', runs: true },
      { week: '2027-W06', runs: true, script: geminiRejected },
      { week: '2027-W07', runs: true, script: everythingRejected },
    ]);
  }, 120_000);

  it('keeps the week without a run as a gap in the trend, never as 0 %', () => {
    const finished: Week[] = ['2027-W02', '2027-W03', '2027-W05', '2027-W06', '2027-W07'];
    const afterGap = snapshotOf(switched, '2027-W04');
    expect(afterGap.missingWeeks).toEqual(['2027-W04']);
    expectTrends(afterGap, switched.outcomes, ['2027-W02', '2027-W03'], WEEKS.slice(0, 3));

    const last = snapshotOf(switched, '2027-W07');
    expect(last.missingWeeks).toEqual(['2027-W04']);
    expectTrends(last, switched.outcomes, finished, WEEKS);
    const headline = last.trend.find((trend) => trend.engine === 'headline');
    expect(headline?.points[2]).toEqual({ periodKey: '2027-W04', share: null, answered: 0 });
    // The week after the gap reads a window of three weeks of answers, not four, less the
    // chatgpt answers that were refused in W03.
    expect(headline?.points[3]?.answered).toBe(3 * 2 * QUESTION_COUNT - REFUSED_COUNT);
    expect(last.state).toBe('ready');
    expect(
      ['2027-W02', '2027-W03', '2027-W04'].map((w) => snapshotOf(switched, w as Week).state),
    ).toEqual(['collecting', 'collecting', 'collecting']);
  });

  it('marks the model change in the week the engine reported another model, and only there', () => {
    const modelOf = (week: Week): string => {
      const models = new Set(
        askedIn(switched.outcomes, week)
          .filter((outcome) => outcome.engine === 'chatgpt')
          .flatMap((outcome) => outcome.answers.map((answer) => answer.modelId)),
      );
      expect(models.size).toBe(1);
      return [...models][0] as string;
    };
    const before = modelOf('2027-W03');
    const after = modelOf('2027-W05');
    expect(after).not.toBe(before);
    expect(after).toBe(`${DEFAULT_MONITORING_MODELS.openai}-2027-01-04`);
    expect(modelOf('2027-W02')).toBe(before);
    expect(modelOf('2027-W06')).toBe(after);

    for (const week of ['2027-W02', '2027-W03', '2027-W04'] as const) {
      expect(snapshotOf(switched, week).modelChanges).toEqual([]);
    }
    for (const week of ['2027-W05', '2027-W06', '2027-W07'] as const) {
      expect(snapshotOf(switched, week).modelChanges).toEqual([
        { engine: 'chatgpt', periodKey: '2027-W05', fromModelId: before, toModelId: after },
      ]);
    }
  });

  it('shows the engines apart: the share of each, from the stored answers', () => {
    for (const week of ['2027-W02', '2027-W03', '2027-W05'] as const) {
      expectAllViews(snapshotOf(switched, week), switched.outcomes, week);
    }
    const mentioned = snapshotOf(switched, '2027-W03').engines.map((view) => view.mentioned);
    expect(new Set(mentioned).size).toBeGreaterThan(1);
    // No flips in this script, so nothing is re-asked or unconfirmed anywhere.
    expect(switched.outcomes.every((outcome) => outcome.answers.length === 1)).toBe(true);
    expect(snapshotOf(switched, '2027-W07').headline.unconfirmed).toBe(0);
  });

  it('counts refused answers beside the answers, not as "not mentioned"', () => {
    const refused = askedIn(switched.outcomes, '2027-W03').filter(
      (outcome) => outcome.exclusion === 'refused',
    );
    // Preconditions: the script refuses some of chatgpt's answers, never all of them, and no other engine's.
    expect(refused.length).toBe(REFUSED_COUNT);
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.length).toBeLessThan(QUESTION_COUNT);
    expect(refused.every((outcome) => outcome.engine === 'chatgpt')).toBe(true);
    expect(
      refused.every((outcome) => outcome.answers.every((row) => row.status === 'refused')),
    ).toBe(true);

    // W03's window holds W02 and W03 (20 chatgpt answers); W05's holds W02, W03 and W05 (30).
    const windowAnswers = {
      '2027-W03': 2 * QUESTION_COUNT,
      '2027-W05': 3 * QUESTION_COUNT,
    } as const;
    for (const week of ['2027-W03', '2027-W05'] as const) {
      const dashboard = snapshotOf(switched, week);
      const chatgpt = dashboard.engines.find((view) => view.engine === 'chatgpt')!;
      const others = dashboard.engines.filter((view) => view.engine !== 'chatgpt');
      expect(chatgpt.excluded).toEqual({ failed: 0, refused: REFUSED_COUNT, budgetSkipped: 0 });
      expect(chatgpt.answered).toBe(windowAnswers[week] - REFUSED_COUNT);
      expect(others.map((view) => view.excluded.refused)).toEqual([0, 0]);
      expect(dashboard.headline.excluded.refused).toBe(REFUSED_COUNT);
      expectAllViews(dashboard, switched.outcomes, week);
    }
    expect(snapshotOf(switched, '2027-W03').engines.map((view) => view.answered)).toEqual([
      16, 20, 20,
    ]);
    expect(snapshotOf(switched, '2027-W02').engines.map((view) => view.excluded.refused)).toEqual([
      0, 0, 0,
    ]);
  });

  it('counts failed items beside the answers, and an engine that failed keeps its earlier weeks', () => {
    const dashboard = snapshotOf(switched, '2027-W07');
    expectAllViews(dashboard, switched.outcomes, '2027-W07');
    const gemini = dashboard.engines.find((view) => view.engine === 'gemini')!;
    // Window 2027-W04..W07 without the gap: gemini failed in W06 and W07, answered in W05.
    expect(gemini).toMatchObject({ answered: QUESTION_COUNT, availability: 'measured' });
    expect(gemini.excluded).toEqual({ failed: 2 * QUESTION_COUNT, refused: 0, budgetSkipped: 0 });
    const chatgpt = dashboard.engines.find((view) => view.engine === 'chatgpt')!;
    expect(chatgpt).toMatchObject({ answered: 2 * QUESTION_COUNT });
    expect(chatgpt.excluded.failed).toBe(QUESTION_COUNT);
    // A week where every call failed is a finished week with no verdict: never "not mentioned".
    const lastWeek = askedIn(switched.outcomes, '2027-W07');
    expect(lastWeek).toHaveLength(RUN_ANSWERS);
    expect(lastWeek.every((outcome) => outcome.mentioned === null)).toBe(true);
  });

  it('says "N of M questions were asked" for a partial run and for a failed one', async () => {
    const { runs } = snapshotOf(switched, '2027-W07');
    expect(runs.map((run) => [run.periodKey, run.status])).toEqual([
      ['2027-W07', 'failed'],
      ['2027-W06', 'partial'],
      ['2027-W05', 'completed'],
      ['2027-W03', 'completed'],
      ['2027-W02', 'completed'],
    ]);
    for (const week of ['2027-W06', '2027-W07'] as const) {
      const stored = await storedRunOf(switched, week);
      const planned = stored.plannedAnswers / WEEKLY_ENGINE_COUNT;
      const skipped = new Set(
        askedIn(switched.outcomes, week)
          .filter((outcome) => outcome.exclusion === 'budget-skipped')
          .map((outcome) => outcome.questionId),
      );
      const summary = runs.find((run) => run.periodKey === week);
      // Every item was reached and none was skipped for budget: all of the planned questions were asked.
      expect(summary).toMatchObject({
        plannedQuestions: planned,
        askedQuestions: planned - skipped.size,
      });
      expect(planned).toBe(QUESTION_COUNT);
    }
    expect(switched.alerters.get('2027-W07')?.alerts).toEqual([]);
  });
});
