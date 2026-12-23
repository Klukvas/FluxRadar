// Visibility metrics, pure: settled results in, shares and positions out.
//
// A result counts as an answer only when the answer that settled it is `ok`.
// A failed, refused or budget-skipped answer is left out of every denominator and
// counted beside it, so a week the providers failed in never reads as "not
// mentioned". Weeks are ISO weeks in UTC and the window rolls over the year end:
// 2026 has a week 53, so the four weeks ending 2027-W02 are 2026-W52, 2026-W53, 2027-W01 and 2027-W02.
//
// Nothing here reads the clock or the database; the service loads the rows and
// passes the moment it computes at.

import type {
  EngineAvailability,
  EngineOrHeadline,
  ExcludedCounts,
  MonitoringEngine,
  MonthlyObservationView,
  PositionView,
  SearchMode,
  VisibilityAnswerStatus,
  VisibilityConfirmation,
  VisibilityRunCadence,
  VisibilityShareView,
  WeekRange,
} from '@fluxradar/contracts';
import { foldForMatching } from '@fluxradar/ai';
import { z } from 'zod';

import { isoWeekKey, isoWeekStart, DAY_MS } from '../scheduler/periods.ts';

export const ROLLING_WEEKS = 4;
/** The headline pools the two engines that answer from a live web search. */
export const HEADLINE_ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'perplexity'];
/** The engines asked every week. Claude is a monthly observation. */
export const WEEKLY_ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'perplexity', 'gemini'];

export const SEARCH_MODE_BY_ENGINE: Readonly<Record<MonitoringEngine, SearchMode>> = {
  chatgpt: 'web-search',
  perplexity: 'web-search',
  gemini: 'model-knowledge',
  claude: 'web-search',
};

const DAYS_PER_WEEK = 7;
const SHARE_DECIMALS = 10_000;

// ---------------------------------------------------------------------------
// Stored answer JSON. Mirrors runs/answer-json.ts (package 5a); swap the import at integration.
// ---------------------------------------------------------------------------

export interface StoredCitation {
  readonly url: string;
  readonly title: string | null;
  readonly domain: string;
}

export interface StoredCompetitor {
  readonly name: string;
  readonly source: 'tracked' | 'extracted';
  readonly domain: string | null;
}

const storedCitationsSchema = z.array(
  z.object({ url: z.string(), title: z.string().nullable(), domain: z.string() }),
);
const storedCompetitorsSchema = z.array(
  z.object({
    name: z.string(),
    source: z.enum(['tracked', 'extracted']),
    domain: z.string().nullable(),
  }),
);
const storedDomainsSchema = z.array(z.string());

/** Derived columns that cannot be read are treated as absent: the raw answer stays the source of truth. */
function readJson<T>(json: string | null, schema: z.ZodType<T>): T | null {
  if (json === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function readCitations(json: string | null): readonly StoredCitation[] {
  return readJson(json, storedCitationsSchema) ?? [];
}

export function readCompetitors(json: string | null): readonly StoredCompetitor[] {
  return readJson(json, storedCompetitorsSchema) ?? [];
}

export function readSourceDomains(json: string | null): readonly string[] {
  return readJson(json, storedDomainsSchema) ?? [];
}

export function readModelIds(json: string): Partial<Record<MonitoringEngine, string>> {
  const parsed = readJson(json, z.record(z.string(), z.string()));
  if (parsed === null) return {};
  const modelIds: Partial<Record<MonitoringEngine, string>> = {};
  for (const engine of ['chatgpt', 'perplexity', 'gemini', 'claude'] as const) {
    const modelId = parsed[engine];
    if (modelId !== undefined && modelId !== '') modelIds[engine] = modelId;
  }
  return modelIds;
}

// ---------------------------------------------------------------------------
// Names and hosts
// ---------------------------------------------------------------------------

/** Unicode case fold with one apostrophe and collapsed spaces: what two spellings of a business name compare by. */
export function foldName(name: string): string {
  return foldForMatching(name)
    .replace(/[\u2019\u02bc`´]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** `https://www.Example.com/path` → `example.com`; anything unreadable → the folded input. */
export function hostOf(domainOrUrl: string): string {
  const text = domainOrUrl.trim().toLowerCase();
  try {
    const url = new URL(text.includes('://') ? text : `https://${text}`);
    return url.hostname.replace(/^www\./, '');
  } catch {
    return text.replace(/^www\./, '');
  }
}

// ---------------------------------------------------------------------------
// ISO weeks
// ---------------------------------------------------------------------------

const WEEK_KEY = /^(\d{4})-W(\d{2})$/;

export function isWeekKey(value: string): boolean {
  return WEEK_KEY.test(value);
}

/** `2027-W01` shifted by whole weeks, through the calendar: 2027-W01 minus one is 2026-W53. */
export function shiftWeek(weekKey: string, weeks: number): string {
  const match = WEEK_KEY.exec(weekKey);
  if (match === null) throw new Error(`not an ISO week key: ${weekKey}`);
  const start = isoWeekStart({ year: Number(match[1]), week: Number(match[2]) });
  return isoWeekKey(new Date(start.getTime() + weeks * DAYS_PER_WEEK * DAY_MS));
}

/** The weeks of a rolling window ending at `toWeek`, oldest first. */
export function rollingWeekKeys(toWeek: string, length: number = ROLLING_WEEKS): string[] {
  return Array.from({ length }, (_, index) => shiftWeek(toWeek, index - (length - 1)));
}

export function weekRange(weeks: readonly string[]): WeekRange | null {
  const first = weeks[0];
  const last = weeks[weeks.length - 1];
  return first === undefined || last === undefined ? null : { fromWeek: first, toWeek: last };
}

// ---------------------------------------------------------------------------
// Settled results
// ---------------------------------------------------------------------------

/** One result row with the answer that settled it. The service builds these from the database. */
export interface SettledResult {
  readonly questionId: string;
  readonly engine: MonitoringEngine;
  readonly cadence: VisibilityRunCadence;
  readonly periodKey: string;
  readonly mentioned: boolean | null;
  readonly position: number | null;
  readonly confirmation: VisibilityConfirmation;
  /** Status of the chosen answer; null when the result names none. */
  readonly answerStatus: VisibilityAnswerStatus | null;
  readonly competitors: readonly StoredCompetitor[];
  readonly citations: readonly StoredCitation[];
  readonly sourceDomains: readonly string[];
}

export interface ShareCounts {
  readonly mentioned: number;
  readonly answered: number;
  readonly unconfirmed: number;
  readonly excluded: ExcludedCounts;
}

const EXCLUDED_ANSWER_STATUSES: ReadonlySet<VisibilityAnswerStatus> = new Set([
  'failed',
  'refused',
  'budget-skipped',
]);

/** Whether the result carries a mention verdict that counts. */
export function isAnswered(result: SettledResult): boolean {
  return (
    result.mentioned !== null &&
    (result.answerStatus === null || !EXCLUDED_ANSWER_STATUSES.has(result.answerStatus))
  );
}

export function countShare(results: readonly SettledResult[]): ShareCounts {
  let mentioned = 0;
  let answered = 0;
  let unconfirmed = 0;
  let failed = 0;
  let refused = 0;
  let budgetSkipped = 0;
  for (const result of results) {
    if (result.answerStatus === 'budget-skipped') budgetSkipped += 1;
    else if (result.answerStatus === 'refused') refused += 1;
    else if (result.answerStatus === 'failed' || result.mentioned === null) failed += 1;
    else {
      answered += 1;
      if (result.mentioned) mentioned += 1;
      if (result.confirmation === 'unconfirmed') unconfirmed += 1;
    }
  }
  return { mentioned, answered, unconfirmed, excluded: { failed, refused, budgetSkipped } };
}

export function roundShare(value: number): number {
  return Math.round(value * SHARE_DECIMALS) / SHARE_DECIMALS;
}

export function shareOf(counts: Pick<ShareCounts, 'mentioned' | 'answered'>): number | null {
  return counts.answered === 0 ? null : roundShare(counts.mentioned / counts.answered);
}

/** The weekly results of `engines` inside `weeks`. */
export function weeklyResultsIn(
  results: readonly SettledResult[],
  engines: readonly MonitoringEngine[],
  weeks: readonly string[],
): SettledResult[] {
  const wanted = new Set(weeks);
  return results.filter(
    (result) =>
      result.cadence === 'weekly' &&
      engines.includes(result.engine) &&
      wanted.has(result.periodKey),
  );
}

export type EngineEligibility = 'in-plan' | 'not-in-plan' | 'not-consented';

function availabilityOf(eligibility: EngineEligibility, counts: ShareCounts): EngineAvailability {
  if (eligibility !== 'in-plan') return eligibility;
  const excluded = counts.excluded.failed + counts.excluded.refused + counts.excluded.budgetSkipped;
  return counts.answered + excluded === 0 ? 'no-data-yet' : 'measured';
}

/**
 * The engines a view pools: the one engine named, or for the headline the engines
 * that are consented and in the plan right now (`headlineEngines`, every headline
 * engine when the caller does not narrow it).
 */
export function enginesOfView(
  engine: EngineOrHeadline,
  headlineEngines: readonly MonitoringEngine[] = HEADLINE_ENGINES,
): readonly MonitoringEngine[] {
  return engine === 'headline' ? headlineEngines : [engine];
}

/** The rolling-window share of one engine, or of the headline pool (`engine: 'headline'`). */
export function buildShareView(input: {
  readonly engine: EngineOrHeadline;
  readonly eligibility: EngineEligibility;
  readonly results: readonly SettledResult[];
  readonly weeks: readonly string[];
  /** Headline only: the engines pooled, narrowed to the consented ones in the plan. */
  readonly headlineEngines?: readonly MonitoringEngine[];
}): VisibilityShareView {
  const engines = enginesOfView(input.engine, input.headlineEngines);
  const counts = countShare(weeklyResultsIn(input.results, engines, input.weeks));
  const availability = availabilityOf(input.eligibility, counts);
  const shown = availability === 'measured' || availability === 'no-data-yet';
  const searchMode =
    input.engine === 'headline' ? 'web-search' : SEARCH_MODE_BY_ENGINE[input.engine];
  return {
    engine: input.engine,
    searchMode,
    availability,
    share: availability === 'measured' ? shareOf(counts) : null,
    mentioned: counts.mentioned,
    answered: counts.answered,
    unconfirmed: counts.unconfirmed,
    excluded: counts.excluded,
    window: shown ? weekRange(input.weeks) : null,
    method: 'rolling-4-weeks',
  };
}

/** The headline is measured when either of its engines is; consented only if one of them is. */
export function headlineEligibility(
  eligibilities: Readonly<Record<'chatgpt' | 'perplexity', EngineEligibility>>,
): EngineEligibility {
  const all = [eligibilities.chatgpt, eligibilities.perplexity];
  if (all.includes('in-plan')) return 'in-plan';
  return all.includes('not-consented') ? 'not-consented' : 'not-in-plan';
}

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

const TOP_RANKS = 3;

function median(sortedAscending: readonly number[]): number | null {
  const count = sortedAscending.length;
  if (count === 0) return null;
  const middle = Math.floor(count / 2);
  const upper = sortedAscending[middle] as number;
  return count % 2 === 1 ? upper : ((sortedAscending[middle - 1] as number) + upper) / 2;
}

/**
 * Where the brand stands in the answers that name it: the median list rank and
 * the share of ranked answers that put it in the top three. Only answers with a
 * list rank have a position; `mentionedAnswers` counts every answer that names it.
 */
export function buildPositionView(input: {
  readonly engine: EngineOrHeadline;
  readonly results: readonly SettledResult[];
  readonly weeks: readonly string[];
  readonly headlineEngines?: readonly MonitoringEngine[];
}): PositionView {
  const engines = enginesOfView(input.engine, input.headlineEngines);
  const mentionedResults = weeklyResultsIn(input.results, engines, input.weeks).filter(
    (result) => isAnswered(result) && result.mentioned === true,
  );
  const ranks = mentionedResults
    .map((result) => result.position)
    .filter((position): position is number => position !== null)
    .sort((a, b) => a - b);
  return {
    engine: input.engine,
    medianRank: median(ranks),
    top3Share:
      ranks.length === 0
        ? null
        : roundShare(ranks.filter((rank) => rank <= TOP_RANKS).length / ranks.length),
    mentionedAnswers: mentionedResults.length,
    window: weekRange(input.weeks),
  };
}

// ---------------------------------------------------------------------------
// Monthly observations
// ---------------------------------------------------------------------------

const ENGINE_ORDER: readonly MonitoringEngine[] = ['chatgpt', 'perplexity', 'gemini', 'claude'];

/**
 * One observation per engine and service month: no re-ask and no rolling
 * window, so it is never pooled into the headline. Newest service month first.
 */
export function buildMonthlyObservations(
  results: readonly SettledResult[],
): MonthlyObservationView[] {
  const groups = new Map<string, SettledResult[]>();
  for (const result of results) {
    if (result.cadence !== 'monthly') continue;
    const key = `${result.periodKey}\u0000${result.engine}`;
    groups.set(key, [...(groups.get(key) ?? []), result]);
  }
  return [...groups.values()]
    .map((group) => {
      const first = group[0] as SettledResult;
      const counts = countShare(group);
      return {
        engine: first.engine,
        searchMode: SEARCH_MODE_BY_ENGINE[first.engine],
        serviceMonth: first.periodKey,
        share: shareOf(counts),
        mentioned: counts.mentioned,
        answered: counts.answered,
        method: 'single-observation' as const,
      };
    })
    .sort(
      (a, b) =>
        b.serviceMonth.localeCompare(a.serviceMonth) ||
        ENGINE_ORDER.indexOf(a.engine) - ENGINE_ORDER.indexOf(b.engine),
    );
}
