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
  /** The plan's distinct questions as the run stored them; null for a run written before that was stored. */
  readonly plannedQuestions: number | null;
  readonly statusReason: string | null;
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

/** What the answer rows of one run say about one item, a question put to one engine. */
export interface ItemReach {
  readonly runId: string;
  readonly questionId: string;
  readonly engine: MonitoringEngine;
  /** An ok, failed or refused answer is stored: the question was put to the engine. */
  readonly hasStoredAnswer: boolean;
  /** A budget-skipped row stands in for an answer that was never asked. */
  readonly hasSkippedAnswer: boolean;
}

interface QuestionReach {
  /** Some item of the question has a stored answer. */
  isReached: boolean;
  /** An item of the question ended with a skipped row and no stored answer (D-C48). */
  hasSkippedItem: boolean;
}

function reachByQuestion(run: RunRow, items: readonly ItemReach[]): Map<string, QuestionReach> {
  const questions = new Map<string, QuestionReach>();
  for (const item of items) {
    if (item.runId !== run.id) continue;
    const question = questions.get(item.questionId) ?? { isReached: false, hasSkippedItem: false };
    question.isReached ||= item.hasStoredAnswer;
    // A skipped re-ask beside an item's first answer is no reason to call the question unasked.
    question.hasSkippedItem ||= !item.hasStoredAnswer && item.hasSkippedAnswer;
    questions.set(item.questionId, question);
  }
  return questions;
}

/**
 * How many engines a weekly plan was split over, best guess first. The model ids are
 * written when a run finishes, so an open or job-failed run has none. Its answers name
 * the engines that got through, which can miss one that has not answered yet. A run
 * that has ended asked the engines it had, so the engines that answered come first and
 * the consent of today is only a fallback; a run still open may have engines left to
 * ask, so the larger of the answered engines and today's consent is tried first.
 */
function plannedEngineCounts(
  run: RunRow,
  items: readonly ItemReach[],
  consentedEngines: number,
): readonly number[] {
  const named = Object.keys(readModelIds(run.modelIdsJson)).length;
  if (named > 0) return [named];
  const answered = new Set(items.filter((item) => item.runId === run.id).map((item) => item.engine))
    .size;
  if (OPEN_RUN_STATUSES.includes(run.status)) {
    return [Math.max(answered, consentedEngines), answered];
  }
  return [answered, consentedEngines];
}

/**
 * The questions a run planned. A run stores its plan's question count when it writes
 * the plan, so that count is the answer for every run that has it, whatever its
 * cadence or status; the rows can only raise it (an item answered outside the plan).
 * A run written before the count was stored has to be derived. One that finished its
 * plan has a row for every planned item, so its questions with rows are the plan. A
 * weekly run that did not (failed, or still open) planned one item per question and
 * engine, and every weekly question is asked on every planned engine: the plan's item
 * count over its engines is its questions, however few rows it wrote. A monthly run
 * rotates its questions across engines, so it has no such split and, like a weekly run
 * with no stored plan, falls back to its rows.
 */
function plannedQuestionCount(
  run: RunRow,
  questionsWithRows: number,
  engineCounts: () => readonly number[],
): number {
  if (run.plannedQuestions !== null) return Math.max(run.plannedQuestions, questionsWithRows);
  if (FULLY_ROWED_STATUSES.includes(run.status)) return questionsWithRows;
  if (run.cadence !== 'weekly' || run.plannedAnswers <= 0) return questionsWithRows;
  const plannedEngines = engineCounts().find(
    (count) => count > 0 && run.plannedAnswers % count === 0,
  );
  if (plannedEngines === undefined) return questionsWithRows;
  return Math.max(questionsWithRows, run.plannedAnswers / plannedEngines);
}

/**
 * Why a budget-stopped run stopped. The handler stores `bound-violation` only when the
 * ledger refused because a bound was violated; `budget`, `blocked` (an access or scope
 * refusal) and anything else mean the allowance could not take the next call.
 */
function stopReasonOf(run: RunRow): RunSummaryView['stopReason'] {
  if (run.status !== 'budget-stopped') return null;
  return run.statusReason === 'bound-violation' ? 'bound-violation' : 'allowance';
}

/**
 * "N of M questions were asked" (D-C48): M = the plan's questions, N = those with no
 * item that ended budget-skipped. A run that is still open (pending, running,
 * deferred) has not ended any item: its N is the questions reached so far.
 */
export function summariseRun(
  run: RunRow,
  items: readonly ItemReach[],
  consentedEngines = 0,
): RunSummaryView {
  const questions = reachByQuestion(run, items);
  const reach = [...questions.values()];
  const asked = OPEN_RUN_STATUSES.includes(run.status)
    ? reach.filter((question) => question.isReached).length
    : reach.filter((question) => !question.hasSkippedItem).length;
  return {
    cadence: run.cadence,
    periodKey: run.periodKey,
    status: run.status,
    plannedQuestions: plannedQuestionCount(run, questions.size, () =>
      plannedEngineCounts(run, items, consentedEngines),
    ),
    askedQuestions: asked,
    stopReason: stopReasonOf(run),
    finishedAt: run.finishedAt === null ? null : run.finishedAt.toISOString(),
  };
}

/**
 * The run the usage panel speaks about: the newest weekly run, so that a monthly run that
 * is only pending or running does not hide the notice of a weekly run that stopped on
 * its budget. A monthly run newer than that overrides it when it is budget-stopped, or
 * when it is deferred and the weekly run is not budget-stopped: a budget stop outranks a
 * postponement. `newestFirst` is sorted by `scheduledFor`, newest first.
 */
export function pickLatestRun(newestFirst: readonly RunRow[]): RunRow | null {
  const newestWeekly = newestFirst.find((run) => run.cadence === 'weekly');
  const newerMonthly = (status: VisibilityRunStatus) =>
    newestFirst.find(
      (run) =>
        run.cadence === 'monthly' &&
        run.status === status &&
        (newestWeekly === undefined || run.scheduledFor > newestWeekly.scheduledFor),
    );
  const monthlyBudgetStopped = newerMonthly('budget-stopped');
  if (monthlyBudgetStopped !== undefined) return monthlyBudgetStopped;
  if (newestWeekly?.status === 'budget-stopped') return newestWeekly;
  return newerMonthly('deferred') ?? newestWeekly ?? null;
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
