// Model prices and what a finished request cost.
//
// The prices are data (config/monitoring/ai-prices.json, one row per model at its
// 2027 price). A model the table does not know is never guessed at: the caller
// is refused, because a request that cannot be priced cannot be bounded.

import type { NormalizedAiUsage } from '@fluxradar/ai';

import { monitoringPrices, type MonitoringModelPrice } from '../config.ts';

const TOKENS_PER_MILLION = 1_000_000;

/** `ceil(tokens x price / 1M)` in integer micro-USD; rounding up keeps bounds honest. */
export function tokenCostMicroUsd(tokens: number, microUsdPerMillionTokens: number): number {
  if (tokens <= 0) return 0;
  return Math.ceil((tokens * microUsdPerMillionTokens) / TOKENS_PER_MILLION);
}

export interface PriceTable {
  /** The price of a model: its exact row, else the row whose id is the longest prefix of it. */
  priceFor(modelId: string): MonitoringModelPrice | null;
}

/**
 * Providers answer with a dated model id (`gpt-6-luna-2026-11-02`) for the alias
 * that was asked for, so an exact match is tried first and the longest row id
 * that prefixes the answer second. `perplexity/sonar` is not mistaken for any
 * other row because prefixes are only compared on a `-` or `@` boundary.
 */
export function createPriceTable(
  models: Readonly<Record<string, MonitoringModelPrice>> = monitoringPrices().models,
): PriceTable {
  // A Map, not the record: a model id such as `constructor` or `__proto__` must
  // never resolve to something inherited from Object.prototype.
  const rows = new Map(Object.entries(models));
  const ids = [...rows.keys()].sort((a, b) => b.length - a.length);
  return {
    priceFor(modelId: string): MonitoringModelPrice | null {
      const exact = rows.get(modelId);
      if (exact !== undefined) return exact;
      const prefix = ids.find(
        (id) => modelId.startsWith(id) && /^[-@]/.test(modelId.slice(id.length)),
      );
      return prefix === undefined ? null : (rows.get(prefix) ?? null);
    },
  };
}

/** What the provider billed for one response, in micro-USD. */
export function actualCostMicroUsd(price: MonitoringModelPrice, usage: NormalizedAiUsage): number {
  const billedOutput =
    usage.outputTokens + (price.reasoningBilledSeparately ? (usage.reasoningUnits ?? 0) : 0);
  return (
    tokenCostMicroUsd(usage.inputTokens, price.inputMicroUsdPerMillionTokens) +
    tokenCostMicroUsd(billedOutput, price.outputMicroUsdPerMillionTokens) +
    (usage.searchUnits ?? 0) * price.searchMicroUsdPerCall
  );
}
