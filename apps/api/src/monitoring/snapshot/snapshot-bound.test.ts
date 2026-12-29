// The bound of one snapshot against COSTS.md section 9 ($0.25).

import { describe, expect, it } from 'vitest';

import { DEFAULT_MONITORING_MODELS, monitoringPrices } from '../config.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { requestBoundMicroUsd } from '../costs/request-bound.ts';
import { buildGenerationRequest } from '../questions/generate.ts';
import { computeEngineBounds } from '../runs/engine-requests.ts';
import { SNAPSHOT_GENERATION_COUNT, snapshotBoundMicroUsd } from './snapshot-bound.ts';

describe('the bound of one snapshot', () => {
  it('is the documented $0.25, within one answer', () => {
    const oneAnswer = computeEngineBounds(
      DEFAULT_MONITORING_MODELS,
      createPriceTable(monitoringPrices().models),
    ).answer.chatgpt;

    const bound = snapshotBoundMicroUsd(DEFAULT_MONITORING_MODELS);

    expect(Math.abs(bound - 250_000)).toBeLessThanOrEqual(oneAnswer);
  });

  it('counts the question generation on top of the answers and extractions', () => {
    const prices = createPriceTable(monitoringPrices().models);
    const bounds = computeEngineBounds(DEFAULT_MONITORING_MODELS, prices);
    const price = prices.priceFor(DEFAULT_MONITORING_MODELS.draft);
    if (price === null) throw new Error('the draft model has no price');
    const facts = {
      industry: null,
      region: null,
      offerings: null,
      targetAudience: null,
      businessDescription: null,
      language: 'uk',
    } as const;
    const generation = requestBoundMicroUsd(
      buildGenerationRequest(facts, SNAPSHOT_GENERATION_COUNT, 'bounds'),
      price,
    );
    const asks = 10 * (bounds.answer.chatgpt + bounds.answer.perplexity + 2 * bounds.extraction);

    expect(generation).toBeGreaterThan(0);
    expect(snapshotBoundMicroUsd(DEFAULT_MONITORING_MODELS)).toBe(asks + generation);
  });

  it('rises with a pricier answer model', () => {
    const pricier = { ...DEFAULT_MONITORING_MODELS, openai: 'gpt-5.6-luna' };

    expect(snapshotBoundMicroUsd(pricier)).toBeGreaterThan(
      snapshotBoundMicroUsd(DEFAULT_MONITORING_MODELS),
    );
  });
});
