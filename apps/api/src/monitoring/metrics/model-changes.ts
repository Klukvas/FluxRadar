// Model-change marks: the moment an engine starts answering with a different model.
//
// A provider can swap a model behind an unchanged name, and our own configuration
// changes too. Either way a jump in a share on that week may be the model and not
// the brand, so the chart marks it. The model of every run is stored on the run
// when its plan is written, which makes this a comparison of consecutive runs.

import type { ModelChangeView, MonitoringEngine, VisibilityRunCadence } from '@fluxradar/contracts';

export interface RunModels {
  readonly cadence: VisibilityRunCadence;
  readonly periodKey: string;
  readonly scheduledFor: Date;
  readonly modelIds: Partial<Record<MonitoringEngine, string>>;
}

const ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'perplexity', 'gemini', 'claude'];

/**
 * One mark per engine and per run whose model differs from the engine's model in
 * the previous run of the same cadence that used it, oldest first. The first run
 * of an engine is never a change.
 *
 * Weekly and monthly runs are compared apart: the weekly chart is read against the
 * weekly runs only, so a monthly run in between must not move the weekly baseline
 * (weekly X, monthly Y, weekly Y would otherwise mark the monthly key and leave the
 * weekly jump unmarked).
 */
export function detectModelChanges(runs: readonly RunModels[]): ModelChangeView[] {
  const ordered = [...runs].sort(
    (a, b) =>
      a.scheduledFor.getTime() - b.scheduledFor.getTime() || a.periodKey.localeCompare(b.periodKey),
  );
  const changes: ModelChangeView[] = [];
  const previous = new Map<string, string>();
  for (const run of ordered) {
    for (const engine of ENGINES) {
      const modelId = run.modelIds[engine];
      if (modelId === undefined) continue;
      const baselineKey = `${run.cadence}:${engine}`;
      const before = previous.get(baselineKey);
      if (before !== undefined && before !== modelId) {
        changes.push({
          engine,
          periodKey: run.periodKey,
          fromModelId: before,
          toModelId: modelId,
        });
      }
      previous.set(baselineKey, modelId);
    }
  }
  return changes;
}
