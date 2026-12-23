// Run rows, the weekly window they span and the one-line summary of a run: the
// parts of the site dashboard that read runs but never touch the database.

import type {
  MonitoringEngine,
  RunSummaryView,
  SiteDashboardResponse,
  VisibilityAnswerStatus,
  VisibilityConfirmation,
  VisibilityRunCadence,
  VisibilityRunStatus,
} from '@fluxradar/contracts';

import { readModelIds } from '../runs/answer-json.ts';
import { ROLLING_WEEKS, rollingWeekKeys, shiftWeek } from '../metrics/visibility-metrics.ts';
import { trendSpan } from '../metrics/trend.ts';
import { latestWeeklySlot } from '../scheduler/periods.ts';

export const FINISHED_RUN_STATUSES: readonly VisibilityRunStatus[] = [
  'completed',
  'partial',
  'budget-stopped',
  'failed',
];
const OPEN_RUN_STATUSES: readonly VisibilityRunStatus[] = ['pending', 'running', 'deferred'];
/** Runs that give a result row to every item they planned (Interface B), so their rows are the plan. */
const FULLY_ROWED_STATUSES: readonly VisibilityRunStatus[] = [
  'completed',
  'partial',
  'budget-stopped',
];

export interface RunRow {
  readonly id: string;
  readonly cadence: VisibilityRunCadence;
  readonly periodKey: string;
  readonly status: VisibilityRunStatus;
  readonly scheduledFor: Date;
  readonly finishedAt: Date | null;
  readonly modelIdsJson: string;
  readonly plannedAnswers: number;
}

/** A result row with the status of the answer that settled it, as the light query returns it. */
export interface ResultRow {
  readonly runId: string;
  readonly questionId: string;
  readonly engine: MonitoringEngine;
  readonly cadence: VisibilityRunCadence;
  readonly periodKey: string;
  readonly mentioned: boolean | null;
  readonly position: number | null;
  readonly confirmation: VisibilityConfirmation;
  readonly answerStatus: VisibilityAnswerStatus | null;
  readonly scheduledFor: Date;
}

export function isFinished(status: string): boolean {
  return (FINISHED_RUN_STATUSES as readonly string[]).includes(status);
}

// ---------------------------------------------------------------------------
// Run summaries
// ---------------------------------------------------------------------------

/**
 * The questions a run planned. A run that finished its plan has a row for every
 * planned item, so its questions with rows are the plan. A weekly run that did
 * not (failed, or still open) planned one item per question and engine, and every
 * weekly question is asked on every planned engine: the plan's item count over
 * the engines named in the run's model ids is its questions, however few rows it
 * wrote. A monthly run rotates its questions across engines, so it has no such
 * split and, like a weekly run with no stored plan, falls back to its rows.
 */
function plannedQuestionCount(run: RunRow, questionsWithRows: number): number {
  if (FULLY_ROWED_STATUSES.includes(run.status)) return questionsWithRows;
  if (run.cadence !== 'weekly' || run.plannedAnswers <= 0) return questionsWithRows;
  const plannedEngines = Object.keys(readModelIds(run.modelIdsJson)).length;
  if (plannedEngines === 0 || run.plannedAnswers % plannedEngines !== 0) return questionsWithRows;
  return Math.max(questionsWithRows, run.plannedAnswers / plannedEngines);
}

/** "N of M questions were asked" (D-C48): M = planned questions, N = those answered with no budget-skipped item. */
export function summariseRun(run: RunRow, rows: readonly ResultRow[]): RunSummaryView {
  const withRows = new Set<string>();
  const skipped = new Set<string>();
  for (const row of rows) {
    if (row.runId !== run.id) continue;
    withRows.add(row.questionId);
    if (row.answerStatus === 'budget-skipped') skipped.add(row.questionId);
  }
  return {
    cadence: run.cadence,
    periodKey: run.periodKey,
    status: run.status,
    plannedQuestions: plannedQuestionCount(run, withRows.size),
    askedQuestions: withRows.size - skipped.size,
    finishedAt: run.finishedAt === null ? null : run.finishedAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// The weekly window
// ---------------------------------------------------------------------------

export interface DashboardWindow {
  readonly weeks: readonly string[];
  readonly span: readonly string[];
  readonly finishedWeeks: ReadonlySet<string>;
}

export function windowOf(
  runs: readonly RunRow[],
  siteId: string,
  now: Date,
  isBeingRun: boolean,
): DashboardWindow {
  const weekly = runs.filter((run) => run.cadence === 'weekly');
  const finishedWeeks = new Set(
    weekly.filter((run) => isFinished(run.status)).map((run) => run.periodKey),
  );
  const openWeeks = new Set(
    weekly.filter((run) => OPEN_RUN_STATUSES.includes(run.status)).map((run) => run.periodKey),
  );
  const span = trendSpan({
    finishedWeeks,
    openWeeks,
    // A site that is not being run has no due weeks: its trend ends at its last finished week.
    dueWeek: isBeingRun ? latestWeeklySlot(siteId, now).periodKey : null,
  });
  const end = span[span.length - 1];
  return { weeks: end === undefined ? [] : rollingWeekKeys(end), span, finishedWeeks };
}

/** Empty until a run finished, "collecting" until the history covers a whole rolling window. */
export function stateOf(
  window: DashboardWindow,
  hasFinishedRun: boolean,
): SiteDashboardResponse['state'] {
  if (!hasFinishedRun) return 'empty';
  const first = [...window.finishedWeeks].sort()[0];
  const end = window.span[window.span.length - 1];
  const covered =
    first !== undefined && end !== undefined && shiftWeek(first, ROLLING_WEEKS - 1) <= end;
  return covered ? 'ready' : 'collecting';
}
