import { describe, expect, it } from 'vitest';

import { monitoringPrices, type MonitoringModelPrice } from '../config.ts';
import { actualCostMicroUsd, createPriceTable, tokenCostMicroUsd } from './pricing.ts';

const model = (overrides: Partial<MonitoringModelPrice> = {}): MonitoringModelPrice => ({
  provider: 'openai',
  inputMicroUsdPerMillionTokens: 100_000,
  outputMicroUsdPerMillionTokens: 500_000,
  searchMicroUsdPerCall: 10_000,
  reasoningBilledSeparately: false,
  ...overrides,
});

describe('price table', () => {
  it('pins the verification date and the price of every monitoring model', () => {
    const { verifiedOn, models } = monitoringPrices();
    expect(verifiedOn).toBe('2026-12-23');
    expect(models['gpt-6-luna']).toMatchObject({
      inputMicroUsdPerMillionTokens: 100_000,
      outputMicroUsdPerMillionTokens: 500_000,
      searchMicroUsdPerCall: 10_000,
    });
    expect(models['perplexity/sonar']).toMatchObject({
      inputMicroUsdPerMillionTokens: 250_000,
      outputMicroUsdPerMillionTokens: 2_500_000,
      searchMicroUsdPerCall: 1_000,
    });
    expect(models['gemini-3.8-flash']).toMatchObject({
      inputMicroUsdPerMillionTokens: 1_500_000,
      outputMicroUsdPerMillionTokens: 7_500_000,
      reasoningBilledSeparately: true,
    });
    expect(models['claude-sonnet-5']).toMatchObject({
      inputMicroUsdPerMillionTokens: 2_000_000,
      outputMicroUsdPerMillionTokens: 10_000_000,
    });
  });

  it('prices the default scan models too, so a grant scan is never unpriced', () => {
    const table = createPriceTable();
    expect(table.priceFor('gpt-5.6-luna')).not.toBeNull();
  });

  it('matches an exact id, then the longest alias on a dash or at-sign boundary', () => {
    const table = createPriceTable({ 'a-b': model(), a: model({ provider: 'google' }) });
    expect(table.priceFor('a-b')?.provider).toBe('openai');
    expect(table.priceFor('a-b-2026-01-01')?.provider).toBe('openai');
    expect(table.priceFor('a@v2')?.provider).toBe('google');
  });

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'])(
    'never resolves the inherited property %s as a model',
    (id) => {
      const table = createPriceTable();
      expect(table.priceFor(id)).toBeNull();
      expect(table.priceFor(`${id}-2026-01-01`)).toBeNull();
    },
  );

  it('does not match a model that merely starts with an alias', () => {
    const table = createPriceTable({ gpt: model() });
    expect(table.priceFor('gptx')).toBeNull();
    expect(table.priceFor('other')).toBeNull();
  });
});

describe('token cost', () => {
  it('rounds up to a whole micro-USD and is zero for no tokens', () => {
    expect(tokenCostMicroUsd(1, 100_000)).toBe(1);
    expect(tokenCostMicroUsd(0, 100_000)).toBe(0);
    expect(tokenCostMicroUsd(-5, 100_000)).toBe(0);
    expect(tokenCostMicroUsd(1_000_000, 100_000)).toBe(100_000);
  });

  it('adds input, output and search', () => {
    expect(
      actualCostMicroUsd(model(), {
        inputTokens: 10_000,
        outputTokens: 2_000,
        totalTokens: 12_000,
        searchUnits: 1,
      }),
    ).toBe(1_000 + 1_000 + 10_000);
  });
});
