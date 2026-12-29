// The most one request can cost, computed from its own caps.
//
// Every model step of a search request re-reads the prompt and the search
// results gathered so far, so a request with `n` searches is `n + 1` steps and
// step `k` reads the prompt plus `min(k - 1, n)` search results, plus a fixed
// overhead per step from config (D-C21). Output is billed once. This is the
// arithmetic of COSTS.md section 3, written down once.

import {
  UnpricedRequestError,
  type AiRequest,
  type NormalizedAiResponse,
  type SpendEstimator,
} from '@fluxradar/ai';
import { AI_REQUEST_CAPS, type AiRequestCapsShape } from '@fluxradar/contracts';

import {
  createPriceTable,
  actualCostMicroUsd,
  tokenCostMicroUsd,
  type PriceTable,
} from './pricing.ts';
import { monitoringTiers, type MonitoringModelPrice } from '../config.ts';

/** The caps a request runs under: the shared module caps with its own overrides applied. */
export function effectiveCaps(request: AiRequest): AiRequestCapsShape {
  return { ...AI_REQUEST_CAPS, ...request.caps };
}

/** Input tokens billed across every model step of the request. */
export function boundInputTokens(request: AiRequest): number {
  const caps = effectiveCaps(request);
  const searches = request.webSearch === true ? caps.maxSearchUnits : 0;
  const stepOverhead = monitoringTiers().reserveStepOverheadTokens;
  let total = 0;
  for (let step = 1; step <= searches + 1; step += 1) {
    total +=
      caps.maxInputTokens +
      stepOverhead +
      Math.min(step - 1, searches) * caps.maxSearchContentTokens;
  }
  return total;
}

export function requestBoundMicroUsd(request: AiRequest, price: MonitoringModelPrice): number {
  const caps = effectiveCaps(request);
  const searches = request.webSearch === true ? caps.maxSearchUnits : 0;
  return (
    tokenCostMicroUsd(boundInputTokens(request), price.inputMicroUsdPerMillionTokens) +
    tokenCostMicroUsd(
      caps.maxOutputTokens + caps.maxReasoningUnits,
      price.outputMicroUsdPerMillionTokens,
    ) +
    searches * price.searchMicroUsdPerCall
  );
}

export function createSpendEstimator(prices: PriceTable = createPriceTable()): SpendEstimator {
  return {
    boundMicroUsd(request: AiRequest, modelId: string): number {
      const price = prices.priceFor(modelId);
      if (price === null) throw new UnpricedRequestError(`no price for model "${modelId}"`);
      return requestBoundMicroUsd(request, price);
    },
    actualMicroUsd(_request: AiRequest, response: NormalizedAiResponse): number {
      const price = prices.priceFor(response.modelId);
      if (price === null)
        throw new UnpricedRequestError(`no price for model "${response.modelId}"`);
      return actualCostMicroUsd(price, response.usage);
    },
  };
}
