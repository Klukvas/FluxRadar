// The weekly trend: the rolling 4-week share at each week, with the gaps kept.
//
// A week without a finished run has no point (`share: null`) and is listed in
// `missingWeeks`; it is never drawn as 0 %. Up or down is claimed only when the
// change against four weeks earlier is large (10 points) and both windows hold
// enough answers (20) to carry it; otherwise the trend says "stable" or "not
// enough data yet".

import type {
  EngineOrHeadline,
  EngineTrendView,
  MonitoringEngine,
  TrendPointView,
} from '@fluxradar/contracts';

import {
  ROLLING_WEEKS,
  countShare,
  enginesOfView,
  rollingWeekKeys,
  roundShare,
  shiftWeek,
  weeklyResultsIn,
  type SettledResult,
} from './visibility-metrics.ts';

export const TREND_MAX_WEEKS = 12;
export const TREND_MIN_DELTA_PP = 10;
export const TREND_MIN_ANSWERS = 20;

const PERCENT = 100;
const ONE_DECIMAL = 10;

export interface TrendSpanInput {
  /** Weeks that have a weekly run in `completed`, `partial`, `budget-stopped` or `failed`. */
  readonly finishedWeeks: ReadonlySet<string>;
  /** Weeks whose weekly run is still `pending`, `running` or `deferred`. */
  readonly openWeeks: ReadonlySet<string>;
  /**
   * The newest week whose slot has been reached for this site, or null when the
   * site is no longer being run (paused, no access): then the trend ends at its
   * last finished week and the weeks since are not gaps.
   */
  readonly dueWeek: string | null;
}

function newest(weeks: Iterable<string>): string | null {
  let latest: string | null = null;
  for (const week of weeks) if (latest === null || week > latest) latest = week;
  return latest;
}

/**
 * The weeks the trend covers, oldest first: from the first finished week (at
 * most 12 back) to the newest week that was due and is not simply still running.
 * A due week with no run at all is a gap, not something to wait for.
 */
export function trendSpan(input: TrendSpanInput): string[] {
  const first = [...input.finishedWeeks].sort()[0];
  if (first === undefined) return [];
  const { dueWeek } = input;
  const dueIsSettled = dueWeek !== null && !input.openWeeks.has(dueWeek);
  const end = newest(dueIsSettled ? [...input.finishedWeeks, dueWeek] : input.finishedWeeks);
  if (end === null) return [];
  const earliest = shiftWeek(end, -(TREND_MAX_WEEKS - 1));
  const start = first > earliest ? first : earliest;
  const span: string[] = [];
  for (let week = start; week <= end; week = shiftWeek(week, 1)) span.push(week);
  return span;
}

export function missingWeeksOf(
  span: readonly string[],
  finishedWeeks: ReadonlySet<string>,
): string[] {
  return span.filter((week) => !finishedWeeks.has(week));
}

interface WindowFigure {
  readonly share: number | null;
  readonly rawShare: number | null;
  readonly answered: number;
}

function windowFigure(
  results: readonly SettledResult[],
  engines: readonly MonitoringEngine[],
  endWeek: string,
): WindowFigure {
  const counts = countShare(weeklyResultsIn(results, engines, rollingWeekKeys(endWeek)));
  const rawShare = counts.answered === 0 ? null : counts.mentioned / counts.answered;
  return {
    share: rawShare === null ? null : roundShare(rawShare),
    rawShare,
    answered: counts.answered,
  };
}

export function buildTrend(input: {
  readonly engine: EngineOrHeadline;
  readonly results: readonly SettledResult[];
  readonly span: readonly string[];
  readonly finishedWeeks: ReadonlySet<string>;
  readonly headlineEngines?: readonly MonitoringEngine[];
}): EngineTrendView {
  const engines = enginesOfView(input.engine, input.headlineEngines);
  const figures = new Map<string, WindowFigure>();
  const points: TrendPointView[] = input.span.map((week) => {
    if (!input.finishedWeeks.has(week)) return { periodKey: week, share: null, answered: 0 };
    const figure = windowFigure(input.results, engines, week);
    figures.set(week, figure);
    return { periodKey: week, share: figure.share, answered: figure.answered };
  });
  const latestWeek = input.span[input.span.length - 1];
  const verdict =
    latestWeek === undefined
      ? NOT_ENOUGH_DATA
      : directionOf(figures.get(latestWeek), figures.get(shiftWeek(latestWeek, -ROLLING_WEEKS)));
  return { engine: input.engine, points, ...verdict };
}

const NOT_ENOUGH_DATA = { direction: 'not-enough-data', deltaPp: null } as const;

function directionOf(
  latest: WindowFigure | undefined,
  earlier: WindowFigure | undefined,
): Pick<EngineTrendView, 'direction' | 'deltaPp'> {
  if (latest?.rawShare == null || earlier?.rawShare == null) return NOT_ENOUGH_DATA;
  if (latest.answered < TREND_MIN_ANSWERS || earlier.answered < TREND_MIN_ANSWERS) {
    return NOT_ENOUGH_DATA;
  }
  // Rounded first: 0.5 - 0.4 is 9.999999999999998 points in floating point, and a
  // move of exactly ten points must read as ten.
  const delta =
    Math.round((latest.rawShare - earlier.rawShare) * PERCENT * ONE_DECIMAL) / ONE_DECIMAL;
  const direction =
    delta >= TREND_MIN_DELTA_PP ? 'up' : delta <= -TREND_MIN_DELTA_PP ? 'down' : 'stable';
  return { direction, deltaPp: delta };
}
