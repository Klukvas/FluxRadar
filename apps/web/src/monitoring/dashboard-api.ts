// What the site dashboard and the question detail ask the monitoring API, and the
// small pure functions that turn what comes back into display values.
//
// The web app does not depend on the contracts package, so these shapes mirror
// monitoring-results.ts there by hand (interfaces E and F of the package plan),
// the same way monitoring-api.ts does. The e2e journey is typed against the
// contracts package itself, so a drift between the two shows up there.

import { apiRequest } from '../api';
import { INTL_LOCALES, type Language } from '../i18n';

export type MonitoringEngine = 'chatgpt' | 'perplexity' | 'gemini' | 'claude';
export type EngineOrHeadline = MonitoringEngine | 'headline';
export type SearchMode = 'web-search' | 'model-knowledge';
export type EngineAvailability = 'measured' | 'no-data-yet' | 'not-in-plan' | 'not-consented';
export type RunCadence = 'weekly' | 'monthly';
export type RunStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'partial'
  | 'budget-stopped'
  | 'deferred'
  | 'failed'
  | 'skipped';
/** Why a run is `budget-stopped`: the plan's allowance, or an answer that cost more than the bound. */
export type RunStopReason = 'allowance' | 'bound-violation';
export type AnswerStatus = 'ok' | 'failed' | 'refused' | 'budget-skipped';
export type Confirmation = 'single' | 'confirmed' | 'reverted' | 'unconfirmed' | 'no-answer';
export type TrendDirection = 'up' | 'down' | 'stable' | 'not-enough-data';

export interface WeekRange {
  readonly fromWeek: string;
  readonly toWeek: string;
}
export interface ExcludedCounts {
  readonly failed: number;
  readonly refused: number;
  readonly budgetSkipped: number;
}
export interface VisibilityShareView {
  readonly engine: EngineOrHeadline;
  readonly searchMode: SearchMode;
  readonly availability: EngineAvailability;
  readonly share: number | null;
  readonly mentioned: number;
  readonly answered: number;
  readonly unconfirmed: number;
  readonly excluded: ExcludedCounts;
  readonly window: WeekRange | null;
  readonly method: 'rolling-4-weeks';
}
export interface MonthlyObservationView {
  readonly engine: MonitoringEngine;
  readonly searchMode: SearchMode;
  readonly serviceMonth: string;
  readonly share: number | null;
  readonly mentioned: number;
  readonly answered: number;
  readonly method: 'single-observation';
}
export interface TrendPointView {
  readonly periodKey: string;
  /** Rolling 4-week share ending this week; null when this week has no finished run. */
  readonly share: number | null;
  readonly answered: number;
}
export interface EngineTrendView {
  readonly engine: EngineOrHeadline;
  readonly points: readonly TrendPointView[];
  readonly direction: TrendDirection;
  readonly deltaPp: number | null;
}
export interface ModelChangeView {
  readonly engine: MonitoringEngine;
  readonly periodKey: string;
  readonly fromModelId: string;
  readonly toModelId: string;
}
export interface PositionView {
  readonly engine: EngineOrHeadline;
  readonly medianRank: number | null;
  readonly top3Share: number | null;
  readonly mentionedAnswers: number;
  readonly window: WeekRange | null;
}
export interface CompetitorView {
  readonly name: string;
  readonly answers: number;
  readonly tracked: boolean;
}
export interface ShareOfVoiceView {
  readonly share: number | null;
  readonly brandMentions: number;
  readonly totalMentions: number;
  readonly recommendedInstead: readonly CompetitorView[];
  readonly engines: readonly MonitoringEngine[];
  readonly window: WeekRange | null;
}
export interface SourceDomainView {
  readonly domain: string;
  readonly answers: number;
  readonly citations: number;
  readonly ownSite: boolean;
  readonly competitor: boolean;
}
export interface LocalDirectoryView {
  readonly key: string;
  readonly name: string;
  readonly domain: string;
  readonly origin: 'catalog' | 'found-in-answers';
  readonly presence: 'found-in-answers' | 'linked-from-site' | 'not-found-in-answers';
  readonly evidenceUrl: string | null;
  readonly siteLinkUrl?: string | null;
}
export interface RunSummaryView {
  readonly cadence: RunCadence;
  readonly periodKey: string;
  readonly status: RunStatus;
  /**
   * "N of M questions were asked": M = planned questions, N = planned questions with
   * no budget-skipped item. While the run is pending, running or deferred, N is the
   * number of questions reached so far.
   */
  readonly plannedQuestions: number;
  readonly askedQuestions: number;
  /** Non-null only for `budget-stopped`. */
  readonly stopReason: RunStopReason | null;
  readonly finishedAt: string | null;
}
interface UsedOfLimit {
  readonly used: number;
  readonly limit: number;
}
export interface UsageView {
  readonly sites: UsedOfLimit;
  readonly questions: UsedOfLimit;
  readonly weeklyQuestions: UsedOfLimit;
  readonly monthlyRotationQuestions: number;
  readonly claudeQuestions: number;
  readonly competitors: { readonly tracked: number; readonly limit: number };
  readonly latestRun: RunSummaryView | null;
}
export interface QuestionResultCell {
  readonly engine: MonitoringEngine;
  readonly cadence: RunCadence;
  readonly periodKey: string;
  readonly mentioned: boolean | null;
  readonly position: number | null;
  readonly confirmation: Confirmation;
}
export interface QuestionResultRowView {
  readonly questionId: string;
  readonly text: string;
  readonly isPriority: boolean;
  readonly status: 'active' | 'disabled' | 'paused';
  readonly latest: readonly QuestionResultCell[];
}

export type DashboardState = 'empty' | 'collecting' | 'ready';

export interface SiteDashboardResponse {
  readonly site: {
    readonly id: string;
    readonly domain: string;
    readonly status: 'active' | 'paused' | 'removed';
    readonly pausedReason: 'user' | 'downgrade' | 'unpaid' | 'ended' | 'refunded' | null;
    readonly accessState: 'active' | 'grace' | 'none';
  };
  readonly generatedAt: string;
  readonly displayTimeZone: string;
  readonly state: DashboardState;
  readonly headline: VisibilityShareView;
  readonly engines: readonly VisibilityShareView[];
  readonly monthly: readonly MonthlyObservationView[];
  readonly trend: readonly EngineTrendView[];
  readonly missingWeeks: readonly string[];
  readonly modelChanges: readonly ModelChangeView[];
  readonly positions: readonly PositionView[];
  readonly shareOfVoice: ShareOfVoiceView;
  readonly sources: readonly SourceDomainView[];
  readonly localDirectories: readonly LocalDirectoryView[];
  readonly questions: readonly QuestionResultRowView[];
  readonly usage: UsageView;
  readonly runs: readonly RunSummaryView[];
}

export interface AnswerView {
  readonly id: string;
  readonly attempt: number;
  readonly status: AnswerStatus;
  readonly askedAt: string;
  /** Null after the 12-month purge. */
  readonly text: string | null;
  readonly citations: readonly { readonly url: string; readonly title: string | null }[];
  readonly competitors: readonly string[];
}
export interface QuestionDetailEngineView {
  readonly engine: MonitoringEngine;
  readonly modelId: string;
  readonly searchMode: SearchMode;
  readonly result: Omit<QuestionResultCell, 'engine' | 'periodKey' | 'cadence'> | null;
  readonly answers: readonly AnswerView[];
}
export interface QuestionDetailPeriodView {
  readonly periodKey: string;
  readonly cadence: RunCadence;
  readonly engines: readonly QuestionDetailEngineView[];
}
export interface QuestionDetailResponse {
  readonly question: {
    readonly id: string;
    readonly text: string;
    readonly language: string;
    readonly isPriority: boolean;
    readonly status: 'active' | 'disabled' | 'paused';
  };
  readonly displayTimeZone: string;
  readonly periods: readonly QuestionDetailPeriodView[];
}

export function loadSiteDashboard(siteId: string): Promise<SiteDashboardResponse> {
  return apiRequest<SiteDashboardResponse>(
    `/monitoring/sites/${encodeURIComponent(siteId)}/dashboard`,
  );
}

export function loadQuestionDetail(
  siteId: string,
  questionId: string,
): Promise<QuestionDetailResponse> {
  return apiRequest<QuestionDetailResponse>(
    `/monitoring/sites/${encodeURIComponent(siteId)}/questions/${encodeURIComponent(questionId)}/results`,
  );
}

export function questionDetailPath(siteId: string, questionId: string): string {
  return `/monitoring/sites/${encodeURIComponent(siteId)}/questions/${encodeURIComponent(questionId)}`;
}

// ---------------------------------------------------------------------------
// Display helpers. Pure: the clock is never read here.
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_LOCALES: Readonly<Record<Language, string>> = { ...INTL_LOCALES, en: 'en-GB' };

/** A share as a whole percent, or a dash when nothing was answered. */
export function formatShare(share: number | null): string {
  return share === null ? '—' : `${Math.round(share * 100)}%`;
}

/** A signed number of percentage points with one decimal: "+7.5", "−3.0", "0.0". */
export function formatDeltaPp(deltaPp: number, language: Language): string {
  return new Intl.NumberFormat(DATE_LOCALES[language], {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero',
  }).format(deltaPp);
}

/** A median list position: whole when it is whole, one decimal otherwise ("2", "2.5"). */
export function formatRank(rank: number, language: Language): string {
  return new Intl.NumberFormat(DATE_LOCALES[language], { maximumFractionDigits: 1 }).format(rank);
}

/** The UTC midnight that starts an ISO week ("2027-W03"), or null for a key that is not one. */
export function isoWeekStart(periodKey: string): Date | null {
  const match = /^(\d{4})-W(\d{2})$/.exec(periodKey);
  if (match === null) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  // January 4th is always in ISO week 1; step back to that week's Monday.
  const january4 = Date.UTC(year, 0, 4);
  const dayOfWeek = new Date(january4).getUTCDay() || 7;
  return new Date(january4 - (dayOfWeek - 1) * DAY_MS + (week - 1) * 7 * DAY_MS);
}

/** The first day of a service month ("sm-2027-01-10"), or null for a key that is not one. */
export function serviceMonthStart(periodKey: string): Date | null {
  const match = /^sm-(\d{4})-(\d{2})-(\d{2})$/.exec(periodKey);
  if (match === null) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function weekNumber(periodKey: string): number | null {
  const match = /^\d{4}-W(\d{2})$/.exec(periodKey);
  return match === null ? null : Number(match[1]);
}

/** A calendar day, written in UTC: weeks and service months are UTC periods. */
export function formatPeriodDay(date: Date, language: Language, withYear = true): string {
  return new Intl.DateTimeFormat(DATE_LOCALES[language], {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(date);
}

/** The Monday and Sunday of a week window, as one range: "28 Dec 2026 – 24 Jan 2027". */
export function formatWindowRange(range: WeekRange, language: Language): string | null {
  const from = isoWeekStart(range.fromWeek);
  const to = isoWeekStart(range.toWeek);
  if (from === null || to === null) return null;
  const lastDay = new Date(to.getTime() + 6 * DAY_MS);
  return `${formatPeriodDay(from, language)} – ${formatPeriodDay(lastDay, language)}`;
}

/** A moment in the account's display time zone; an unknown zone falls back to UTC. */
export function formatMoment(iso: string, timeZone: string, language: Language): string {
  const options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  };
  try {
    return new Intl.DateTimeFormat(DATE_LOCALES[language], { ...options, timeZone }).format(
      new Date(iso),
    );
  } catch {
    return new Intl.DateTimeFormat(DATE_LOCALES[language], { ...options, timeZone: 'UTC' }).format(
      new Date(iso),
    );
  }
}

/** The address of a page a link may open: only https, never a script or a data URL. */
export function externalHttpsUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** The https address of a directory's own site, only when the domain is a plain host name. */
export function directoryUrl(domain: string): string | null {
  const url = externalHttpsUrl(`https://${domain}`);
  return url !== null && new URL(url).hostname === domain.toLowerCase() ? url : null;
}

/** The host of a page address, for a link's accessible name. */
export function hostOf(value: string): string {
  try {
    return new URL(value).hostname;
  } catch {
    return value;
  }
}
