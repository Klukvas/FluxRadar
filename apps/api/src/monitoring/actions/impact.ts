// What happened to the brand's visibility around the day the customer marked an action done
// (P1). Pure: observations in, numbers out.
//
// The baseline is the 4 ISO weeks ending before `doneAt`. "After" counts only weeks whose run
// STARTED after `doneAt`, so a week that was already running when the button was pressed never
// moves into it, and it needs at least two such weeks. Both sides carry n (answered) and the weeks
// they cover. Nothing here says the action caused anything; the label is "Visibility since you
// marked this done".

import type { ActionImpactView, WeekRange } from '@fluxradar/contracts';

import { isoWeekKey } from '../scheduler/periods.ts';
import {
  ROLLING_WEEKS,
  rollingWeekKeys,
  shareOf,
  shiftWeek,
  weekRange,
} from '../metrics/visibility-metrics.ts';

/** One answered result of a headline engine in a finished weekly run. */
export interface ImpactObservation {
  readonly periodKey: string;
  /** When the run started; the run's scheduled time when it never recorded a start. */
  readonly runStartedAt: Date;
  readonly questionId: string;
  readonly mentioned: boolean;
}

export type ImpactScope =
  { readonly kind: 'headline' } | { readonly kind: 'question'; readonly questionId: string };

/** The baseline as stored when the item was marked done. */
export interface StoredBaseline {
  readonly version: 1;
  readonly scope: ImpactScope['kind'];
  readonly questionId?: string;
  readonly share: number | null;
  readonly answered: number;
  readonly window: WeekRange | null;
  readonly doneAt: string;
}

/** The weeks "after" reads at most, like the rolling window the dashboard shows. */
export const MAX_AFTER_WEEKS = ROLLING_WEEKS;
export const MIN_AFTER_WEEKS = 2;

function inScope(observation: ImpactObservation, scope: ImpactScope): boolean {
  return scope.kind === 'headline' || observation.questionId === scope.questionId;
}

function countsOf(rows: readonly ImpactObservation[]): { share: number | null; answered: number } {
  const mentioned = rows.filter((row) => row.mentioned).length;
  return { share: shareOf({ mentioned, answered: rows.length }), answered: rows.length };
}

function sortedWeeks(rows: readonly ImpactObservation[]): string[] {
  return [...new Set(rows.map((row) => row.periodKey))].sort();
}

/**
 * The 4 ISO weeks ending with the week `doneAt` falls in, when that week's run had already
 * started; otherwise the 4 before it. Only runs that started before `doneAt` count.
 */
export function baselineOf(
  observations: readonly ImpactObservation[],
  doneAt: Date,
  scope: ImpactScope,
): StoredBaseline {
  const before = observations.filter(
    (row) => row.runStartedAt.getTime() < doneAt.getTime() && inScope(row, scope),
  );
  const doneWeek = isoWeekKey(doneAt);
  const endWeek = before.some((row) => row.periodKey === doneWeek)
    ? doneWeek
    : shiftWeek(doneWeek, -1);
  const weeks = new Set(rollingWeekKeys(endWeek, ROLLING_WEEKS));
  const rows = before.filter((row) => weeks.has(row.periodKey));
  return {
    version: 1,
    scope: scope.kind,
    ...(scope.kind === 'question' ? { questionId: scope.questionId } : {}),
    ...countsOf(rows),
    window: weekRange(sortedWeeks(rows)),
    doneAt: doneAt.toISOString(),
  };
}

/** The weeks after `doneAt`: only runs that started after it, newest 4, null under 2 weeks. */
export function afterOf(
  observations: readonly ImpactObservation[],
  doneAt: Date,
  scope: ImpactScope,
): ActionImpactView['after'] {
  const later = observations.filter(
    (row) => row.runStartedAt.getTime() > doneAt.getTime() && inScope(row, scope),
  );
  const weeks = sortedWeeks(later).slice(-MAX_AFTER_WEEKS);
  if (weeks.length < MIN_AFTER_WEEKS) return null;
  const used = new Set(weeks);
  const rows = later.filter((row) => used.has(row.periodKey));
  return { ...countsOf(rows), window: weekRange(weeks), weeks: weeks.length };
}

export function impactOf(
  baseline: StoredBaseline,
  observations: readonly ImpactObservation[],
  doneAt: Date,
): ActionImpactView {
  const scope: ImpactScope =
    baseline.scope === 'question' && baseline.questionId !== undefined
      ? { kind: 'question', questionId: baseline.questionId }
      : { kind: 'headline' };
  return {
    baseline: { share: baseline.share, answered: baseline.answered, window: baseline.window },
    after: afterOf(observations, doneAt, scope),
    scope: scope.kind,
  };
}

function isWeekRange(value: unknown): value is WeekRange {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as WeekRange).fromWeek === 'string' &&
    typeof (value as WeekRange).toWeek === 'string'
  );
}

/** A stored baseline, or null for a value this code did not write. */
export function readBaseline(raw: unknown): StoredBaseline | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  if (value.version !== 1 || (value.scope !== 'headline' && value.scope !== 'question'))
    return null;
  if (typeof value.answered !== 'number' || typeof value.doneAt !== 'string') return null;
  if (value.share !== null && typeof value.share !== 'number') return null;
  if (value.window !== null && !isWeekRange(value.window)) return null;
  return {
    version: 1,
    scope: value.scope,
    ...(typeof value.questionId === 'string' ? { questionId: value.questionId } : {}),
    share: value.share as number | null,
    answered: value.answered,
    window: value.window as WeekRange | null,
    doneAt: value.doneAt,
  };
}
