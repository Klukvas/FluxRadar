// The bound of one snapshot against COSTS.md section 9 ($0.25).

import { describe, expect, it } from 'vitest';

import { DEFAULT_MONITORING_MODELS, monitoringPrices } from '../config.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { computeEngineBounds } from '../runs/engine-requests.ts';
import { snapshotBoundMicroUsd } from './snapshot-bound.ts';

describe('the bound of one snapshot', () => {
  it('is the documented $0.25, within one answer', () => {
    const oneAnswer = computeEngineBounds(
      DEFAULT_MONITORING_MODELS,
      createPriceTable(monitoringPrices().models),
    ).answer.chatgpt;

    const bound = snapshotBoundMicroUsd(DEFAULT_MONITORING_MODELS);

    expect(Math.abs(bound - 250_000)).toBeLessThanOrEqual(oneAnswer);
  });

  it('rises with a pricier answer model', () => {
    const pricier = { ...DEFAULT_MONITORING_MODELS, openai: 'gpt-5.6-luna' };

    expect(snapshotBoundMicroUsd(pricier)).toBeGreaterThan(
      snapshotBoundMicroUsd(DEFAULT_MONITORING_MODELS),
    );
  });
});
