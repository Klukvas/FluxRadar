// The most one free snapshot can cost (COSTS.md section 9): one question generation,
// then every question asked of each engine with one extraction per answer.

import { SNAPSHOT_QUESTION_COUNT } from '@fluxradar/contracts';

import { monitoringPrices, type MonitoringEnv } from '../config.ts';
import { createPriceTable, type PriceTable } from '../costs/pricing.ts';
import { requestBoundMicroUsd } from '../costs/request-bound.ts';
import { buildGenerationRequest } from '../questions/generate.ts';
import { MonitoringBoundsError, computeEngineBounds } from '../runs/engine-requests.ts';

/** A few more than are kept, so a rejected question does not shorten the snapshot. */
export const SNAPSHOT_GENERATION_COUNT = 12;

const NO_FACTS = {
  industry: null,
  region: null,
  offerings: null,
  targetAudience: null,
  businessDescription: null,
  language: 'uk',
} as const;

export function snapshotBoundMicroUsd(
  models: MonitoringEnv['models'],
  prices: PriceTable = createPriceTable(monitoringPrices().models),
): number {
  const bounds = computeEngineBounds(models, prices);
  const price = prices.priceFor(models.draft);
  if (price === null) {
    throw new MonitoringBoundsError([`generation: model "${models.draft}" has no price`], null);
  }
  // The bound comes from the request's caps, so no real facts are needed for it.
  const generation = requestBoundMicroUsd(
    buildGenerationRequest(NO_FACTS, SNAPSHOT_GENERATION_COUNT, 'bounds'),
    price,
  );
  const perQuestion = bounds.answer.chatgpt + bounds.answer.perplexity + 2 * bounds.extraction;
  return SNAPSHOT_QUESTION_COUNT * perQuestion + generation;
}
