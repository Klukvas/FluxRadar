// The control flow of the paid capture script, apart from its network: which
// call runs next, when the script stops, and what it still writes afterwards.
// It lives here, not in the script, so a test can drive it with stubs; the
// script supplies the providers, the ledger and the files.

import { SpendLimitReachedError } from '@fluxradar/ai';
import type { MonitoringEngine } from '@fluxradar/contracts';

export interface CaptureLoopSteps<TAnswer, TExtraction> {
  /**
   * One engine, one question. Null when there is nothing worth keeping (a failed
   * call, an answer outside the contract). Throws SpendLimitReachedError when the
   * ledger refuses the call.
   */
  ask(engine: MonitoringEngine, questionIndex: number): Promise<TAnswer | null>;
  /** True once the settled spend has reached the cap. */
  isBudgetSpent(): boolean;
  /** The text of a keeper that is worth an extraction call, or null to keep it without one. */
  extractionText(answer: TAnswer): string | null;
  /** Throws SpendLimitReachedError when the ledger refuses the call. */
  extract(text: string): Promise<TExtraction | null>;
  keep(
    answer: TAnswer,
    extraction: TExtraction | null,
    engine: MonitoringEngine,
    questionIndex: number,
  ): void;
  /** A one-line reason the loop stopped early. */
  onStop(reason: string): void;
}

export interface CaptureLoopOutcome {
  readonly stoppedEarly: boolean;
}

/**
 * Asks every question of every engine and stops at the first spend refusal or
 * when the budget is spent. A refusal during an extraction stops the loop too,
 * but the answer that was already paid for is still kept, without extraction:
 * the caller always gets to print its table and write what passed.
 */
export async function runCaptureLoop<TAnswer, TExtraction>(
  questionCount: number,
  engines: readonly MonitoringEngine[],
  steps: CaptureLoopSteps<TAnswer, TExtraction>,
): Promise<CaptureLoopOutcome> {
  let stopped = false;
  for (let questionIndex = 0; questionIndex < questionCount && !stopped; questionIndex += 1) {
    for (const engine of engines) {
      if (stopped) break;
      let answer: TAnswer | null;
      try {
        answer = await steps.ask(engine, questionIndex);
      } catch (error) {
        if (!(error instanceof SpendLimitReachedError)) throw error;
        steps.onStop(error.message);
        stopped = true;
        break;
      }
      if (steps.isBudgetSpent()) stopped = true;
      if (answer === null) continue;
      let extraction: TExtraction | null = null;
      const text = steps.extractionText(answer);
      if (!stopped && text !== null) {
        try {
          extraction = await steps.extract(text);
        } catch (error) {
          if (!(error instanceof SpendLimitReachedError)) throw error;
          steps.onStop(error.message);
          stopped = true;
        }
        if (steps.isBudgetSpent()) stopped = true;
      }
      steps.keep(answer, extraction, engine, questionIndex);
    }
  }
  return { stoppedEarly: stopped };
}

/**
 * The cost in USD a provider reported for one response, or null when the body
 * carries none. Perplexity reports `usage.cost.total_cost`; a bare number under
 * `usage.cost` is read too. Printed beside the computed cost, never used for
 * booking: the ledger settles on the computed figure.
 */
export function readReportedCostUsd(body: unknown): number | null {
  if (typeof body !== 'object' || body === null) return null;
  const usage = (body as { usage?: unknown }).usage;
  if (typeof usage !== 'object' || usage === null) return null;
  const cost = (usage as { cost?: unknown }).cost;
  const value =
    typeof cost === 'object' && cost !== null
      ? (cost as { total_cost?: unknown }).total_cost
      : cost;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** A fetch that tells `onCost` what each JSON response reported, and returns it untouched. */
export function costReportingFetcher(
  onCost: (usd: number) => void,
  inner: typeof fetch = fetch,
): typeof fetch {
  return async (input, init) => {
    const response = await inner(input, init);
    try {
      const reported = readReportedCostUsd(await response.clone().json());
      if (reported !== null) onCost(reported);
    } catch {
      // The adapter reads the same body next and reports its own failure; an
      // unreadable body here only means there is no cost to print.
    }
    return response;
  };
}
