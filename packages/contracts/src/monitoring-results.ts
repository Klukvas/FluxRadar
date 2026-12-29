// Runs, answers and results: the vocabulary the schema and the queue store, and
// the two read responses of the dashboard API (site dashboard, question detail).
// The API builds them, the web renders them, and the samples under
// apps/api/src/monitoring/dashboard/fixtures are parsed with these schemas.

import { z } from 'zod';

import { MONITORED_QUESTION_STATUSES } from './monitoring-questions.js';
import {
  MONITORED_SITE_PAUSED_REASONS,
  MONITORED_SITE_STATUSES,
  MONITORING_ACCESS_STATES,
} from './monitoring-sites.js';

export const MONITORING_ENGINES = ['chatgpt', 'perplexity', 'gemini', 'claude'] as const;
export type MonitoringEngine = (typeof MONITORING_ENGINES)[number];

export const VISIBILITY_RUN_CADENCES = ['weekly', 'monthly'] as const;
export type VisibilityRunCadence = (typeof VISIBILITY_RUN_CADENCES)[number];

export const VISIBILITY_RUN_STATUSES = [
  'pending',
  'running',
  'completed',
  'partial',
  'budget-stopped',
  'deferred',
  'failed',
  'skipped',
] as const;
export type VisibilityRunStatus = (typeof VISIBILITY_RUN_STATUSES)[number];

export const VISIBILITY_ANSWER_STATUSES = ['ok', 'failed', 'refused', 'budget-skipped'] as const;
export type VisibilityAnswerStatus = (typeof VISIBILITY_ANSWER_STATUSES)[number];

export const VISIBILITY_CONFIRMATIONS = [
  'single',
  'confirmed',
  'reverted',
  'unconfirmed',
  'no-answer',
] as const;
export type VisibilityConfirmation = (typeof VISIBILITY_CONFIRMATIONS)[number];

/** The kinds the queue stores (queue/job-store.ts); a test in the API pins that the two lists match. */
export const MONITORING_JOB_KINDS = [
  'visibility-run',
  'health-check',
  'weekly-digest',
  'monthly-scan',
  'visibility-snapshot',
] as const;
export type MonitoringJobKind = (typeof MONITORING_JOB_KINDS)[number];

export const MONITORING_JOB_STATUSES = ['pending', 'claimed', 'done', 'failed', 'skipped'] as const;
export type MonitoringJobStatus = (typeof MONITORING_JOB_STATUSES)[number];

/** The sub-budgets of one billing period (D-C4). */
export const MONITORING_BUDGET_KINDS = [
  'weekly-runs',
  'monthly-runs',
  'grant-scans',
  'generation',
] as const;
export type MonitoringBudgetKind = (typeof MONITORING_BUDGET_KINDS)[number];

export const MONITORING_GRANT_STATUSES = ['granted', 'scan-created', 'completed', 'void'] as const;
export type MonitoringGrantStatus = (typeof MONITORING_GRANT_STATUSES)[number];

// ---------------------------------------------------------------------------
// Dashboard response (interface E)
// ---------------------------------------------------------------------------

const engineSchema = z.enum(MONITORING_ENGINES);
const cadenceSchema = z.enum(VISIBILITY_RUN_CADENCES);
const count = z.number().int().nonnegative();
/** A share is a fraction of 1, or null when nothing was answered. */
const shareSchema = z.number().min(0).max(1).nullable();
const isoWeekKeySchema = z.string().regex(/^\d{4}-W\d{2}$/);
/** `2026-W52` for a weekly run, `sm-2027-01-10` for a service month. */
const periodKeySchema = z.string().min(1).max(40);
const isoTimestampSchema = z.string().datetime();

export const ENGINE_OR_HEADLINE = ['headline', ...MONITORING_ENGINES] as const;
export const engineOrHeadlineSchema = z.enum(ENGINE_OR_HEADLINE);
export type EngineOrHeadline = z.infer<typeof engineOrHeadlineSchema>;

export const SEARCH_MODES = ['web-search', 'model-knowledge'] as const;
export const searchModeSchema = z.enum(SEARCH_MODES);
export type SearchMode = z.infer<typeof searchModeSchema>;

export const ENGINE_AVAILABILITIES = [
  'measured',
  'no-data-yet',
  'not-in-plan',
  'not-consented',
] as const;
export const engineAvailabilitySchema = z.enum(ENGINE_AVAILABILITIES);
export type EngineAvailability = z.infer<typeof engineAvailabilitySchema>;

export const weekRangeSchema = z.strictObject({
  fromWeek: isoWeekKeySchema,
  toWeek: isoWeekKeySchema,
});
export type WeekRange = z.infer<typeof weekRangeSchema>;

export const excludedCountsSchema = z.strictObject({
  failed: count,
  refused: count,
  budgetSkipped: count,
});
export type ExcludedCounts = z.infer<typeof excludedCountsSchema>;

export const visibilityShareViewSchema = z.strictObject({
  engine: engineOrHeadlineSchema,
  searchMode: searchModeSchema,
  availability: engineAvailabilitySchema,
  share: shareSchema,
  mentioned: count,
  answered: count,
  unconfirmed: count,
  excluded: excludedCountsSchema,
  window: weekRangeSchema.nullable(),
  method: z.literal('rolling-4-weeks'),
});
export type VisibilityShareView = z.infer<typeof visibilityShareViewSchema>;

export const monthlyObservationViewSchema = z.strictObject({
  engine: engineSchema,
  searchMode: searchModeSchema,
  serviceMonth: periodKeySchema,
  share: shareSchema,
  mentioned: count,
  answered: count,
  method: z.literal('single-observation'),
});
export type MonthlyObservationView = z.infer<typeof monthlyObservationViewSchema>;

export const trendPointViewSchema = z.strictObject({
  periodKey: isoWeekKeySchema,
  /** Rolling 4-week share ending this week; null when this week has no finished run. */
  share: shareSchema,
  answered: count,
});
export type TrendPointView = z.infer<typeof trendPointViewSchema>;

export const TREND_DIRECTIONS = ['up', 'down', 'stable', 'not-enough-data'] as const;

export const engineTrendViewSchema = z.strictObject({
  engine: engineOrHeadlineSchema,
  /** Oldest first, up to 12 weeks. */
  points: z.array(trendPointViewSchema).max(12),
  direction: z.enum(TREND_DIRECTIONS),
  /** Percentage points against 4 weeks earlier; null when it cannot be told. */
  deltaPp: z.number().nullable(),
});
export type EngineTrendView = z.infer<typeof engineTrendViewSchema>;

export const modelChangeViewSchema = z.strictObject({
  engine: engineSchema,
  periodKey: periodKeySchema,
  fromModelId: z.string().min(1),
  toModelId: z.string().min(1),
});
export type ModelChangeView = z.infer<typeof modelChangeViewSchema>;

export const positionViewSchema = z.strictObject({
  engine: engineOrHeadlineSchema,
  medianRank: z.number().positive().nullable(),
  top3Share: shareSchema,
  mentionedAnswers: count,
  window: weekRangeSchema.nullable(),
});
export type PositionView = z.infer<typeof positionViewSchema>;

export const competitorViewSchema = z.strictObject({
  name: z.string().min(1),
  answers: count,
  tracked: z.boolean(),
});
export type CompetitorView = z.infer<typeof competitorViewSchema>;

export const shareOfVoiceViewSchema = z.strictObject({
  share: shareSchema,
  brandMentions: count,
  totalMentions: count,
  /** Top 10. */
  recommendedInstead: z.array(competitorViewSchema).max(10),
  engines: z.array(engineSchema),
  window: weekRangeSchema.nullable(),
});
export type ShareOfVoiceView = z.infer<typeof shareOfVoiceViewSchema>;

export const sourceDomainViewSchema = z.strictObject({
  domain: z.string().min(1),
  answers: count,
  citations: count,
  ownSite: z.boolean(),
  competitor: z.boolean(),
});
export type SourceDomainView = z.infer<typeof sourceDomainViewSchema>;

export const localDirectoryViewSchema = z.strictObject({
  key: z.string().min(1),
  name: z.string().min(1),
  domain: z.string().min(1),
  origin: z.enum(['catalog', 'found-in-answers']),
  presence: z.enum(['found-in-answers', 'linked-from-site', 'not-found-in-answers']),
  evidenceUrl: z.string().url().nullable(),
  /** The page of this directory the site's own pages link to; set whatever the presence is. */
  siteLinkUrl: z
    .string()
    .url()
    .refine((value) => /^https?:\/\//i.test(value), 'must be an http(s) address')
    .nullable()
    .optional(),
});
export type LocalDirectoryView = z.infer<typeof localDirectoryViewSchema>;

/**
 * Why a budget-stopped run stopped: `allowance` = the plan's budget ran out;
 * `bound-violation` = an answer cost more than its bound and the ledger blocked the budget.
 */
export const RUN_STOP_REASONS = ['allowance', 'bound-violation'] as const;
export type RunStopReason = (typeof RUN_STOP_REASONS)[number];

export const runSummaryViewSchema = z
  .strictObject({
    cadence: cadenceSchema,
    periodKey: periodKeySchema,
    status: z.enum(VISIBILITY_RUN_STATUSES),
    /**
     * "N of M questions were asked": M = the plan's question count as the run stored it when it
     * was planned (for a run written before that was stored: derived from its plan and rows),
     * N = planned questions with no budget-skipped item. While the run is pending, running or
     * deferred, N = the questions reached so far (any item has an answer row). M is 0 for a run
     * that is still open and has no plan yet: it has not started.
     */
    plannedQuestions: count,
    askedQuestions: count,
    /** Non-null only when `status` is 'budget-stopped'. */
    stopReason: z.enum(RUN_STOP_REASONS).nullable(),
    finishedAt: isoTimestampSchema.nullable(),
  })
  .refine((run) => (run.status === 'budget-stopped') === (run.stopReason !== null), {
    message: 'stopReason is set exactly when the run is budget-stopped',
    path: ['stopReason'],
  });
export type RunSummaryView = z.infer<typeof runSummaryViewSchema>;

const usedOfLimitSchema = z.strictObject({ used: count, limit: count });

export const usageViewSchema = z.strictObject({
  sites: usedOfLimitSchema,
  questions: usedOfLimitSchema,
  weeklyQuestions: usedOfLimitSchema,
  monthlyRotationQuestions: count,
  claudeQuestions: count,
  competitors: z.strictObject({ tracked: count, limit: count }),
  latestRun: runSummaryViewSchema.nullable(),
});
export type UsageView = z.infer<typeof usageViewSchema>;

export const questionResultCellSchema = z.strictObject({
  engine: engineSchema,
  cadence: cadenceSchema,
  periodKey: periodKeySchema,
  mentioned: z.boolean().nullable(),
  position: z.number().int().positive().nullable(),
  confirmation: z.enum(VISIBILITY_CONFIRMATIONS),
});
export type QuestionResultCell = z.infer<typeof questionResultCellSchema>;

export const questionResultRowViewSchema = z.strictObject({
  questionId: z.string().min(1),
  text: z.string().min(1),
  isPriority: z.boolean(),
  status: z.enum(MONITORED_QUESTION_STATUSES),
  latest: z.array(questionResultCellSchema),
});
export type QuestionResultRowView = z.infer<typeof questionResultRowViewSchema>;

export const DASHBOARD_STATES = ['empty', 'collecting', 'ready'] as const;

export const siteDashboardResponseSchema = z.strictObject({
  site: z.strictObject({
    id: z.string().min(1),
    domain: z.string().min(1),
    status: z.enum(MONITORED_SITE_STATUSES),
    pausedReason: z.enum(MONITORED_SITE_PAUSED_REASONS).nullable(),
    accessState: z.enum(MONITORING_ACCESS_STATES),
  }),
  generatedAt: isoTimestampSchema,
  /** MonitoringSettings.timezone; 'UTC' when the account has no settings row. */
  displayTimeZone: z.string().min(1),
  /** empty = no finished run; collecting = at least one finished run but the 4-week window is not full; ready otherwise. */
  state: z.enum(DASHBOARD_STATES),
  headline: visibilityShareViewSchema,
  engines: z.array(visibilityShareViewSchema),
  monthly: z.array(monthlyObservationViewSchema),
  trend: z.array(engineTrendViewSchema),
  missingWeeks: z.array(isoWeekKeySchema),
  modelChanges: z.array(modelChangeViewSchema),
  positions: z.array(positionViewSchema),
  shareOfVoice: shareOfVoiceViewSchema,
  /** Top 20. */
  sources: z.array(sourceDomainViewSchema).max(20),
  localDirectories: z.array(localDirectoryViewSchema),
  questions: z.array(questionResultRowViewSchema),
  usage: usageViewSchema,
  /** Latest 8. */
  runs: z.array(runSummaryViewSchema).max(8),
});
export type SiteDashboardResponse = z.infer<typeof siteDashboardResponseSchema>;

// ---------------------------------------------------------------------------
// Question detail (interface F)
// ---------------------------------------------------------------------------

export const answerViewSchema = z.strictObject({
  id: z.string().min(1),
  attempt: z.number().int().min(1).max(3),
  status: z.enum(VISIBILITY_ANSWER_STATUSES),
  askedAt: isoTimestampSchema,
  /** Null after the 12-month purge. */
  text: z.string().nullable(),
  citations: z.array(z.strictObject({ url: z.string().url(), title: z.string().nullable() })),
  competitors: z.array(z.string()),
});
export type AnswerView = z.infer<typeof answerViewSchema>;

export const questionDetailEngineViewSchema = z.strictObject({
  engine: engineSchema,
  modelId: z.string().min(1),
  searchMode: searchModeSchema,
  result: questionResultCellSchema
    .omit({ engine: true, periodKey: true, cadence: true })
    .nullable(),
  answers: z.array(answerViewSchema),
});
export type QuestionDetailEngineView = z.infer<typeof questionDetailEngineViewSchema>;

export const questionDetailPeriodViewSchema = z.strictObject({
  periodKey: periodKeySchema,
  cadence: cadenceSchema,
  engines: z.array(questionDetailEngineViewSchema),
});
export type QuestionDetailPeriodView = z.infer<typeof questionDetailPeriodViewSchema>;

export const questionDetailResponseSchema = z.strictObject({
  question: z.strictObject({
    id: z.string().min(1),
    text: z.string().min(1),
    language: z.string().min(2).max(8),
    isPriority: z.boolean(),
    status: z.enum(MONITORED_QUESTION_STATUSES),
  }),
  displayTimeZone: z.string().min(1),
  /** Newest first: the last 8 weekly and 3 monthly. */
  periods: z.array(questionDetailPeriodViewSchema),
});
export type QuestionDetailResponse = z.infer<typeof questionDetailResponseSchema>;
