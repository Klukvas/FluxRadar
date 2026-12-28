// The site dashboard and the question detail: what the customer reads about the
// visibility of one monitored site.
//
// Everything is scoped to the account that owns the site, through the same
// `findOwnSite` the question routes use: another account's site, a removed site and
// a question of another site all answer 404. Reads are open in every access state,
// because the brief keeps the data of a paused site until retention. Only finished
// runs count (`completed`, `partial`, `budget-stopped`, `failed`); a run that is
// still going never moves a number. Queries are bounded: 12 weeks of trend (plus the
// three weeks before the first one, which its rolling window needs) and 12 service
// months, so a long history costs the same as a short one.

import { Prisma, type PrismaClient } from '@prisma/client';
import type {
  MonitoredQuestionStatus,
  MonitoringEngine,
  AnswerView,
  QuestionDetailResponse,
  QuestionResultCell,
  QuestionResultRowView,
  RunSummaryView,
  SiteDashboardResponse,
  VisibilityAnswerStatus,
  VisibilityConfirmation,
  VisibilityRunCadence,
  VisibilityRunStatus,
  VisibilityShareView,
} from '@fluxradar/contracts';

import { monitoringTiers, type MonitoringTierConfig } from '../config.ts';
import { latestMonitoringConsent } from '../consent.ts';
import { detectModelChanges } from '../metrics/model-changes.ts';
import { buildShareOfVoice } from '../metrics/share-of-voice.ts';
import { buildTrend, missingWeeksOf, TREND_MAX_WEEKS } from '../metrics/trend.ts';
import {
  ROLLING_WEEKS,
  SEARCH_MODE_BY_ENGINE,
  WEEKLY_ENGINES,
  buildMonthlyObservations,
  buildPositionView,
  buildShareView,
  HEADLINE_ENGINES,
  headlineEligibility,
  hostOf,
  isAnswered,
  rollingWeekKeys,
  weeklyResultsIn,
  type EngineEligibility,
  type SettledResult,
} from '../metrics/visibility-metrics.ts';
import {
  readCitations,
  readCompetitors,
  readModelIds,
  readSourceDomains,
} from '../runs/answer-json.ts';
import { ENGINE_PROVIDER } from '../runs/engine-requests.ts';
import {
  findOwnQuestion,
  findOwnSite,
  loadPlan,
  type SiteWithProfile,
} from '../questions/store.ts';
import { competitorsFromJson } from '../../profiles/competitors.ts';
import { detectNiche } from '../questions/templates.ts';
import { isoWeekKey } from '../scheduler/periods.ts';
import { countCountedQuestions } from '../sites/limits.ts';
import { withSiteLinks } from '../sources/directory-presence.ts';
import { buildLocalDirectories, catalogFor } from '../sources/local-directories.ts';
import { buildSources, competitorHostsOf } from '../sources/sources.ts';
import {
  FINISHED_RUN_STATUSES,
  isFinished,
  pickLatestRun,
  stateOf,
  summariseRun,
  windowOf,
  type DashboardWindow,
  type ItemReach,
  type ResultRow,
  type RunRow,
} from './run-window.ts';

export interface DashboardServiceDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly graceDays: number;
}

/**
 * Weekly periods read: the trend weeks, the weeks the first window reaches back over,
 * and one more because the trend can end on last week while this week's slot is not
 * reached yet.
 */
const WEEKLY_PERIODS_READ = TREND_MAX_WEEKS + ROLLING_WEEKS;
const MONTHLY_PERIODS_READ = 12;
const RUNS_SHOWN = 8;
const QUESTION_DETAIL_WEEKS = 8;
const QUESTION_DETAIL_MONTHS = 3;
const QUESTION_ROWS_LIMIT = 300;
const ENGINE_ORDER: readonly MonitoringEngine[] = ['chatgpt', 'perplexity', 'gemini', 'claude'];

interface EvidenceRow {
  readonly runId: string;
  readonly questionId: string;
  readonly engine: MonitoringEngine;
  readonly competitorsJson: string | null;
  readonly citationsJson: string | null;
  readonly sourceDomainsJson: string | null;
}

type Db = PrismaClient | Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * The week the weekly reads end at. A site that is being run reads up to this week;
 * a paused one or one without access has no newer runs, so it reads up to its last
 * finished weekly run and keeps showing that data however long it has been paused.
 */
async function readAnchorWeek(
  db: Db,
  siteId: string,
  currentWeek: string,
  isBeingRun: boolean,
): Promise<string> {
  if (isBeingRun) return currentWeek;
  const last = await db.visibilityRun.findFirst({
    where: {
      monitoredSiteId: siteId,
      cadence: 'weekly',
      status: { in: [...FINISHED_RUN_STATUSES] },
      periodKey: { lte: currentWeek },
    },
    orderBy: { periodKey: 'desc' },
    select: { periodKey: true },
  });
  return last?.periodKey ?? currentWeek;
}

async function loadRuns(db: Db, siteId: string, currentWeek: string): Promise<RunRow[]> {
  const select = {
    id: true,
    cadence: true,
    periodKey: true,
    status: true,
    scheduledFor: true,
    finishedAt: true,
    modelIdsJson: true,
    plannedAnswers: true,
    plannedQuestions: true,
    statusReason: true,
  } as const;
  const [weekly, monthly] = await Promise.all([
    db.visibilityRun.findMany({
      where: {
        monitoredSiteId: siteId,
        cadence: 'weekly',
        periodKey: { in: rollingWeekKeys(currentWeek, WEEKLY_PERIODS_READ) },
      },
      select,
    }),
    db.visibilityRun.findMany({
      where: { monitoredSiteId: siteId, cadence: 'monthly' },
      orderBy: { periodKey: 'desc' },
      take: MONTHLY_PERIODS_READ,
      select,
    }),
  ]);
  return [...weekly, ...monthly].map((run) => ({
    ...run,
    cadence: run.cadence as VisibilityRunCadence,
    status: run.status as VisibilityRunStatus,
  }));
}

/** Every result of the given runs with its settling answer's status: no JSON columns, so it stays light. */
async function loadResultRows(
  db: Db,
  accountId: string,
  siteId: string,
  runIds: readonly string[],
): Promise<ResultRow[]> {
  if (runIds.length === 0) return [];
  return db.$queryRaw<ResultRow[]>(Prisma.sql`
    SELECT r."runId", r."questionId", r."engine", r."cadence", r."periodKey", r."mentioned",
           r."position", r."confirmation", a."status" AS "answerStatus", ru."scheduledFor"
    FROM "VisibilityResult" r
    JOIN "VisibilityRun" ru ON ru."id" = r."runId"
    LEFT JOIN "VisibilityAnswer" a ON a."id" = r."chosenAnswerId" AND a."accountId" = ${accountId}
    WHERE r."monitoredSiteId" = ${siteId} AND r."runId" = ANY(${runIds as string[]})`);
}

/**
 * Per item of the given runs: whether a stored answer or a budget-skipped row exists.
 * Reads the answer rows, not the results, because a run that is still open has no
 * results yet and a job-failed one only for the items it reached.
 */
async function loadItemReach(
  db: Db,
  accountId: string,
  runIds: readonly string[],
): Promise<ItemReach[]> {
  if (runIds.length === 0) return [];
  return db.$queryRaw<ItemReach[]>(Prisma.sql`
    SELECT "runId", "questionId", "engine",
           bool_or("status" IN ('ok', 'failed', 'refused')) AS "hasStoredAnswer",
           bool_or("status" = 'budget-skipped') AS "hasSkippedAnswer"
    FROM "VisibilityAnswer"
    WHERE "accountId" = ${accountId} AND "runId" = ANY(${runIds as string[]})
    GROUP BY "runId", "questionId", "engine"`);
}

/** The derived JSON of the settling answers of some runs: read only for the rolling window. */
async function loadEvidenceRows(
  db: Db,
  accountId: string,
  siteId: string,
  runIds: readonly string[],
): Promise<EvidenceRow[]> {
  if (runIds.length === 0) return [];
  return db.$queryRaw<EvidenceRow[]>(Prisma.sql`
    SELECT r."runId", r."questionId", r."engine", a."competitorsJson", a."citationsJson",
           a."sourceDomainsJson"
    FROM "VisibilityResult" r
    JOIN "VisibilityAnswer" a ON a."id" = r."chosenAnswerId" AND a."accountId" = ${accountId}
    WHERE r."monitoredSiteId" = ${siteId} AND r."runId" = ANY(${runIds as string[]})
      AND a."status" = 'ok'`);
}

function evidenceKey(row: { runId: string; questionId: string; engine: string }): string {
  return `${row.runId}:${row.questionId}:${row.engine}`;
}

function toSettled(row: ResultRow, evidence: ReadonlyMap<string, EvidenceRow>): SettledResult {
  const found = evidence.get(evidenceKey(row));
  return {
    questionId: row.questionId,
    engine: row.engine,
    cadence: row.cadence,
    periodKey: row.periodKey,
    mentioned: row.mentioned,
    position: row.position,
    confirmation: row.confirmation,
    answerStatus: row.answerStatus,
    competitors: readCompetitors(found?.competitorsJson ?? null),
    citations: readCitations(found?.citationsJson ?? null),
    sourceDomains: readSourceDomains(found?.sourceDomainsJson ?? null),
  };
}

function trackedCompetitorNames(json: string | null, limit: number): string[] {
  if (json === null) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((name): name is string => typeof name === 'string').slice(0, limit);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Engine availability
// ---------------------------------------------------------------------------

function eligibilityOf(
  engine: MonitoringEngine,
  consented: ReadonlySet<string> | null,
  tier: MonitoringTierConfig | null,
): EngineEligibility {
  if (engine === 'claude' && tier !== null && tier.claudeQuestions === 0) return 'not-in-plan';
  if (consented === null || !consented.has(ENGINE_PROVIDER[engine])) return 'not-consented';
  return 'in-plan';
}

// ---------------------------------------------------------------------------
// Question rows
// ---------------------------------------------------------------------------

/** The newest result of each question and engine, whichever cadence it came from. */
function latestCellsByQuestion(rows: readonly ResultRow[]): Map<string, QuestionResultCell[]> {
  const newest = new Map<string, Map<MonitoringEngine, ResultRow>>();
  for (const row of rows) {
    const perEngine = newest.get(row.questionId) ?? new Map<MonitoringEngine, ResultRow>();
    const held = perEngine.get(row.engine);
    if (held === undefined || row.scheduledFor.getTime() > held.scheduledFor.getTime()) {
      perEngine.set(row.engine, row);
    }
    newest.set(row.questionId, perEngine);
  }
  return new Map(
    [...newest].map(([questionId, perEngine]) => [
      questionId,
      ENGINE_ORDER.flatMap((engine) => {
        const row = perEngine.get(engine);
        return row === undefined
          ? []
          : [
              {
                engine,
                cadence: row.cadence,
                periodKey: row.periodKey,
                mentioned: row.mentioned,
                position: row.position,
                confirmation: row.confirmation,
              },
            ];
      }),
    ]),
  );
}

async function buildQuestionRows(
  db: Db,
  accountId: string,
  siteId: string,
  finishedRows: readonly ResultRow[],
): Promise<QuestionResultRowView[]> {
  const questions = await db.monitoredQuestion.findMany({
    where: { monitoredSiteId: siteId, accountId, status: { in: ['active', 'paused'] } },
    orderBy: [{ isPriority: 'desc' }, { priorityRank: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take: QUESTION_ROWS_LIMIT,
  });
  const cells = latestCellsByQuestion(finishedRows);
  return questions.map((question) => ({
    questionId: question.id,
    text: question.text,
    isPriority: question.isPriority,
    status: question.status as MonitoredQuestionStatus,
    latest: cells.get(question.id) ?? [],
  }));
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

type Plan = Awaited<ReturnType<typeof loadPlan>>;

async function buildUsage(
  db: Db,
  accountId: string,
  site: SiteWithProfile,
  plan: Plan,
  tier: MonitoringTierConfig | null,
  latestRun: RunSummaryView | null,
): Promise<SiteDashboardResponse['usage']> {
  const [activeSites, countedQuestions, countedPriority] = await Promise.all([
    db.monitoredSite.count({ where: { accountId, status: 'active' } }),
    countCountedQuestions(db, accountId),
    db.monitoredQuestion.count({
      where: { accountId, status: 'active', isPriority: true, monitoredSite: { status: 'active' } },
    }),
  ]);
  const questionLimit = plan.subscription?.questionLimit ?? 0;
  const weeklyLimit = tier?.weeklyQuestions ?? 0;
  const competitorLimit = tier?.competitorLimit ?? 0;
  return {
    sites: { used: activeSites, limit: plan.subscription?.siteLimit ?? 0 },
    questions: { used: countedQuestions, limit: questionLimit },
    weeklyQuestions: {
      used: weeklyLimit >= questionLimit ? countedQuestions : countedPriority,
      limit: weeklyLimit,
    },
    monthlyRotationQuestions: tier?.monthlyRotationQuestions ?? 0,
    claudeQuestions: tier?.claudeQuestions ?? 0,
    competitors: {
      tracked: trackedCompetitorNames(site.siteProfile.competitorsJson, competitorLimit).length,
      limit: competitorLimit,
    },
    latestRun,
  };
}

async function displayTimeZoneOf(db: Db, accountId: string): Promise<string> {
  const settings = await db.monitoringSettings.findUnique({
    where: { accountId },
    select: { timezone: true },
  });
  return settings?.timezone ?? 'UTC';
}

async function hasAnyFinishedRun(db: Db, siteId: string): Promise<boolean> {
  const run = await db.visibilityRun.findFirst({
    where: { monitoredSiteId: siteId, status: { in: [...FINISHED_RUN_STATUSES] } },
    select: { id: true },
  });
  return run !== null;
}

/**
 * The runs table (the newest of either cadence) and the latest run, which is
 * the one whose notice the usage panel shows (see `pickLatestRun`).
 */
async function summariseRuns(
  db: Db,
  accountId: string,
  runs: readonly RunRow[],
  eligibility: Readonly<Record<MonitoringEngine, EngineEligibility>>,
): Promise<{ shown: RunSummaryView[]; latestRun: RunSummaryView | null }> {
  const newestFirst = [...runs].sort((a, b) => b.scheduledFor.getTime() - a.scheduledFor.getTime());
  const shown = newestFirst.slice(0, RUNS_SHOWN);
  const latest = pickLatestRun(newestFirst);
  const reach = await loadItemReach(
    db,
    accountId,
    [...new Set([...shown, ...(latest === null ? [] : [latest])])].map((run) => run.id),
  );
  const consentedEngines = WEEKLY_ENGINES.filter((engine) => eligibility[engine] === 'in-plan');
  const summarise = (run: RunRow): RunSummaryView =>
    summariseRun(run, reach, consentedEngines.length);
  return {
    shown: shown.map(summarise),
    latestRun: latest === null ? null : summarise(latest),
  };
}

// ---------------------------------------------------------------------------
// The site dashboard
// ---------------------------------------------------------------------------

async function settledResultsOf(
  db: Db,
  accountId: string,
  siteId: string,
  runs: readonly RunRow[],
  rows: readonly ResultRow[],
  window: DashboardWindow,
): Promise<SettledResult[]> {
  const windowRunIds = runs
    .filter(
      (run) =>
        run.cadence === 'weekly' && isFinished(run.status) && window.weeks.includes(run.periodKey),
    )
    .map((run) => run.id);
  const evidence = new Map(
    (await loadEvidenceRows(db, accountId, siteId, windowRunIds)).map((row) => [
      evidenceKey(row),
      row,
    ]),
  );
  return rows.map((row) => toSettled(row, evidence));
}

function engineViews(
  settled: readonly SettledResult[],
  weeks: readonly string[],
  eligibility: Readonly<Record<MonitoringEngine, EngineEligibility>>,
): VisibilityShareView[] {
  const view = (engine: MonitoringEngine): VisibilityShareView =>
    buildShareView({ engine, eligibility: eligibility[engine], results: settled, weeks });
  // Claude is a monthly observation; it appears here only to say why it is absent.
  const claude = eligibility.claude === 'in-plan' ? [] : [view('claude')];
  return [...WEEKLY_ENGINES.map(view), ...claude];
}

function profileViews(
  site: SiteWithProfile,
  settled: readonly SettledResult[],
  weeks: readonly string[],
  headlineEngines: readonly MonitoringEngine[],
): Pick<SiteDashboardResponse, 'shareOfVoice' | 'sources' | 'localDirectories'> {
  const ownHost = hostOf(site.domain);
  const own = { names: [site.siteProfile.name], host: ownHost };
  const answered = weeklyResultsIn(settled, WEEKLY_ENGINES, weeks).filter(isAnswered);
  const trackedCompetitors = competitorsFromJson(site.siteProfile.competitorsJson) ?? [];
  return {
    shareOfVoice: buildShareOfVoice({ results: settled, weeks, own, engines: headlineEngines }),
    sources: buildSources({ results: settled, weeks, ownHost, trackedCompetitors }),
    localDirectories: buildLocalDirectories({
      catalog: catalogFor(
        { domain: site.domain, marketLanguage: site.marketLanguage },
        detectNiche(site.siteProfile),
      ),
      results: answered,
      brand: own,
      competitorHosts: competitorHostsOf(answered),
      trackedCompetitors,
    }),
  };
}

async function buildSiteDashboard(
  db: Db,
  deps: DashboardServiceDeps,
  accountId: string,
  siteId: string,
): Promise<SiteDashboardResponse> {
  const now = deps.now();
  const site = await findOwnSite(db, accountId, siteId);
  const plan = await loadPlan(db, accountId, now, deps.graceDays);
  const tier =
    plan.subscription === null
      ? null
      : (monitoringTiers().tiers[
          plan.subscription.tier as keyof ReturnType<typeof monitoringTiers>['tiers']
        ] ?? null);
  const isBeingRun = site.status === 'active' && plan.access.state !== 'none';
  const [consent, displayTimeZone, runs] = await Promise.all([
    latestMonitoringConsent(db as PrismaClient, accountId),
    displayTimeZoneOf(db, accountId),
    readAnchorWeek(db, site.id, isoWeekKey(now), isBeingRun).then((week) =>
      loadRuns(db, site.id, week),
    ),
  ]);
  const consented = consent === null ? null : new Set(consent.providers);
  const eligibility = Object.fromEntries(
    ENGINE_ORDER.map((engine) => [engine, eligibilityOf(engine, consented, tier)]),
  ) as Record<MonitoringEngine, EngineEligibility>;

  const allRows = await loadResultRows(
    db,
    accountId,
    site.id,
    runs.map((run) => run.id),
  );
  const finishedIds = new Set(runs.filter((run) => isFinished(run.status)).map((run) => run.id));
  const finishedRows = allRows.filter((row) => finishedIds.has(row.runId));
  const window = windowOf(runs, site.id, now, isBeingRun);
  const settled = await settledResultsOf(db, accountId, site.id, runs, finishedRows, window);
  const trendEngines = WEEKLY_ENGINES.filter((engine) => eligibility[engine] === 'in-plan');
  // The headline pools only the engines consented and in the plan now, so a reader can
  // name them from `engines[].availability`.
  const headlineEngines = HEADLINE_ENGINES.filter((engine) => eligibility[engine] === 'in-plan');
  const { shown, latestRun } = await summariseRuns(db, accountId, runs, eligibility);
  const hasFinishedRun = finishedIds.size > 0 || (await hasAnyFinishedRun(db, site.id));
  const profile = profileViews(site, settled, window.weeks, headlineEngines);

  return {
    site: {
      id: site.id,
      domain: site.domain,
      status: site.status as SiteDashboardResponse['site']['status'],
      pausedReason: site.pausedReason as SiteDashboardResponse['site']['pausedReason'],
      accessState: plan.access.state,
    },
    generatedAt: now.toISOString(),
    displayTimeZone,
    state: stateOf(window, hasFinishedRun),
    headline: buildShareView({
      engine: 'headline',
      eligibility: headlineEligibility({
        chatgpt: eligibility.chatgpt,
        perplexity: eligibility.perplexity,
      }),
      results: settled,
      weeks: window.weeks,
      headlineEngines,
    }),
    engines: engineViews(settled, window.weeks, eligibility),
    monthly: buildMonthlyObservations(settled),
    trend: (['headline', ...trendEngines] as const).map((engine) =>
      buildTrend({
        engine,
        results: settled,
        span: window.span,
        finishedWeeks: window.finishedWeeks,
        headlineEngines,
      }),
    ),
    missingWeeks: missingWeeksOf(window.span, window.finishedWeeks),
    modelChanges: detectModelChanges(
      runs
        .filter((run) => isFinished(run.status))
        .map((run) => ({
          cadence: run.cadence,
          periodKey: run.periodKey,
          scheduledFor: run.scheduledFor,
          modelIds: readModelIds(run.modelIdsJson),
        })),
    ),
    positions: (['headline', ...trendEngines] as const).map((engine) =>
      buildPositionView({ engine, results: settled, weeks: window.weeks, headlineEngines }),
    ),
    ...profile,
    localDirectories: await withSiteLinks(db, site.id, now, profile.localDirectories),
    questions: await buildQuestionRows(db, accountId, site.id, finishedRows),
    usage: await buildUsage(db, accountId, site, plan, tier, latestRun),
    runs: shown,
  };
}

// ---------------------------------------------------------------------------
// The question detail
// ---------------------------------------------------------------------------

async function buildQuestionDetail(
  db: Db,
  accountId: string,
  siteId: string,
  questionId: string,
): Promise<QuestionDetailResponse> {
  const site = await findOwnSite(db, accountId, siteId);
  const question = await findOwnQuestion(db, accountId, site.id, questionId);
  const finished = { status: { in: [...FINISHED_RUN_STATUSES] } };
  const newestPeriods = async (cadence: VisibilityRunCadence, take: number): Promise<string[]> =>
    (
      await db.visibilityResult.groupBy({
        by: ['periodKey'],
        where: { questionId: question.id, monitoredSiteId: site.id, cadence, run: finished },
        orderBy: { periodKey: 'desc' },
        take,
      })
    ).map((group) => group.periodKey);
  const [weeklyKeys, monthlyKeys, displayTimeZone] = await Promise.all([
    newestPeriods('weekly', QUESTION_DETAIL_WEEKS),
    newestPeriods('monthly', QUESTION_DETAIL_MONTHS),
    displayTimeZoneOf(db, accountId),
  ]);
  const results = await db.visibilityResult.findMany({
    where: {
      questionId: question.id,
      monitoredSiteId: site.id,
      run: finished,
      OR: [
        { cadence: 'weekly', periodKey: { in: weeklyKeys } },
        { cadence: 'monthly', periodKey: { in: monthlyKeys } },
      ],
    },
    include: { run: { select: { scheduledFor: true } } },
  });
  const answers = await db.visibilityAnswer.findMany({
    where: { questionId: question.id, accountId, runId: { in: results.map((row) => row.runId) } },
    orderBy: [{ attempt: 'asc' }, { askedAt: 'asc' }],
  });
  const answersOf = (runId: string, engine: string): AnswerView[] =>
    answers
      .filter((answer) => answer.runId === runId && answer.engine === engine)
      .map(toAnswerView);

  const byRun = new Map<string, typeof results>();
  for (const row of results) byRun.set(row.runId, [...(byRun.get(row.runId) ?? []), row]);
  const periods = [...byRun.values()]
    .sort(
      (a, b) =>
        (b[0] as (typeof results)[number]).run.scheduledFor.getTime() -
        (a[0] as (typeof results)[number]).run.scheduledFor.getTime(),
    )
    .map((rows) => {
      const first = rows[0] as (typeof results)[number];
      return {
        periodKey: first.periodKey,
        cadence: first.cadence as VisibilityRunCadence,
        engines: ENGINE_ORDER.flatMap((engine) => {
          const row = rows.find((candidate) => candidate.engine === engine);
          return row === undefined
            ? []
            : [
                {
                  engine,
                  modelId: row.modelId,
                  searchMode: SEARCH_MODE_BY_ENGINE[engine],
                  result: {
                    mentioned: row.mentioned,
                    position: row.position,
                    confirmation: row.confirmation as VisibilityConfirmation,
                  },
                  answers: answersOf(row.runId, engine),
                },
              ];
        }),
      };
    });

  return {
    question: {
      id: question.id,
      text: question.text,
      language: question.language,
      isPriority: question.isPriority,
      status: question.status as MonitoredQuestionStatus,
    },
    displayTimeZone,
    periods,
  };
}

type AnswerRow = Prisma.VisibilityAnswerGetPayload<Record<string, never>>;

function toAnswerView(answer: AnswerRow): AnswerView {
  return {
    id: answer.id,
    attempt: answer.attempt,
    status: answer.status as VisibilityAnswerStatus,
    askedAt: answer.askedAt.toISOString(),
    text: answer.rawText,
    citations: readCitations(answer.citationsJson).map(({ url, title }) => ({ url, title })),
    competitors: readCompetitors(answer.competitorsJson).map((competitor) => competitor.name),
  };
}

export interface DashboardService {
  siteDashboard(accountId: string, siteId: string): Promise<SiteDashboardResponse>;
  questionDetail(
    accountId: string,
    siteId: string,
    questionId: string,
  ): Promise<QuestionDetailResponse>;
}

export function createDashboardService(deps: DashboardServiceDeps): DashboardService {
  return {
    siteDashboard: (accountId, siteId) => buildSiteDashboard(deps.prisma, deps, accountId, siteId),
    questionDetail: (accountId, siteId, questionId) =>
      buildQuestionDetail(deps.prisma, accountId, siteId, questionId),
  };
}
