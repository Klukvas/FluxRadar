import { describe, expect, it } from 'vitest';
import { UnpricedRequestError, type AiRequest, type NormalizedAiResponse } from '@fluxradar/ai';

import { monitoringPrices, monitoringTiers } from '../config.ts';
import { createPriceTable } from './pricing.ts';
import { boundInputTokens, createSpendEstimator, requestBoundMicroUsd } from './request-bound.ts';

function request(overrides: Partial<AiRequest>): AiRequest {
  return {
    scanId: 'mon:run',
    provider: 'openai',
    promptVersion: 'test',
    sequence: 1,
    question: 'q',
    brandFacts: [],
    pageTitles: [],
    systemInstructions: '',
    ...overrides,
  };
}

const prices = createPriceTable(monitoringPrices().models);
const price = (model: string) => {
  const found = prices.priceFor(model);
  if (found === null) throw new Error(`no price for ${model}`);
  return found;
};

describe('per-answer bounds (COSTS.md section 3)', () => {
  it('ChatGPT: one search, two steps', () => {
    const chatgpt = request({
      webSearch: true,
      caps: {
        maxInputTokens: 1500,
        maxOutputTokens: 2000,
        maxReasoningUnits: 0,
        maxSearchUnits: 1,
      },
    });
    expect(boundInputTokens(chatgpt)).toBe(2 * (1500 + 1000) + 16000);
    expect(requestBoundMicroUsd(chatgpt, price('gpt-6-luna'))).toBe(13_100);
  });

  it('Perplexity: two invocations, three steps, 4k context', () => {
    const perplexity = request({
      provider: 'perplexity',
      webSearch: true,
      caps: {
        maxInputTokens: 1500,
        maxOutputTokens: 1000,
        maxReasoningUnits: 0,
        maxSearchUnits: 2,
        maxSearchContentTokens: 4000,
      },
    });
    expect(boundInputTokens(perplexity)).toBe(2500 + 6500 + 10_500);
    expect(requestBoundMicroUsd(perplexity, price('perplexity/sonar'))).toBe(9_375);
  });

  it('Gemini: no search, billed output bounded by maxOutputTokens', () => {
    const gemini = request({
      provider: 'google',
      caps: {
        maxInputTokens: 1500,
        maxOutputTokens: 1000,
        maxReasoningUnits: 0,
        maxSearchUnits: 0,
      },
    });
    expect(requestBoundMicroUsd(gemini, price('gemini-3.8-flash'))).toBe(11_250);
  });

  it('Claude: one search, 16k search content', () => {
    const claude = request({
      provider: 'anthropic',
      webSearch: true,
      caps: {
        maxInputTokens: 1500,
        maxOutputTokens: 1000,
        maxReasoningUnits: 0,
        maxSearchUnits: 1,
      },
    });
    expect(requestBoundMicroUsd(claude, price('claude-sonnet-5'))).toBe(62_000);
  });

  it('extraction: 3,000 in, 500 out', () => {
    const extraction = request({
      caps: { maxInputTokens: 3000, maxOutputTokens: 500, maxReasoningUnits: 0, maxSearchUnits: 0 },
    });
    expect(requestBoundMicroUsd(extraction, price('gpt-6-luna'))).toBe(650);
  });

  it('a request without webSearch pays no search steps or fees', () => {
    const plain = request({ caps: { maxSearchUnits: 8 } });
    expect(boundInputTokens(plain)).toBe(8000 + 1000);
    expect(requestBoundMicroUsd(plain, price('gpt-6-luna'))).toBe(
      Math.ceil((9000 * 100_000) / 1e6) + Math.ceil(((2000 + 4000) * 500_000) / 1e6),
    );
  });
});

describe('the per-step overhead (D-C21)', () => {
  it('is 1,000 tokens per model step, read from the tier config', () => {
    expect(monitoringTiers().reserveStepOverheadTokens).toBe(1000);
    const noSearch = request({ caps: { maxInputTokens: 1500, maxSearchUnits: 3 } });
    expect(boundInputTokens(noSearch)).toBe(1500 + 1000);
    const twoSearches = request({
      webSearch: true,
      caps: { maxInputTokens: 1500, maxSearchUnits: 2, maxSearchContentTokens: 4000 },
    });
    // Three steps, each with the overhead.
    expect(boundInputTokens(twoSearches)).toBe(3 * (1500 + 1000) + 4000 + 8000);
  });
});

describe('weekly and monthly run budgets cover their count-cap worst case (D-C19)', () => {
  const bounds = {
    chatgpt: requestBoundMicroUsd(
      request({
        webSearch: true,
        caps: {
          maxInputTokens: 1500,
          maxOutputTokens: 2000,
          maxReasoningUnits: 0,
          maxSearchUnits: 1,
        },
      }),
      price('gpt-6-luna'),
    ),
    perplexity: requestBoundMicroUsd(
      request({
        provider: 'perplexity',
        webSearch: true,
        caps: {
          maxInputTokens: 1500,
          maxOutputTokens: 1000,
          maxReasoningUnits: 0,
          maxSearchUnits: 2,
          maxSearchContentTokens: 4000,
        },
      }),
      price('perplexity/sonar'),
    ),
    gemini: requestBoundMicroUsd(
      request({
        provider: 'google',
        caps: {
          maxInputTokens: 1500,
          maxOutputTokens: 1000,
          maxReasoningUnits: 0,
          maxSearchUnits: 0,
        },
      }),
      price('gemini-3.8-flash'),
    ),
    claude: requestBoundMicroUsd(
      request({
        provider: 'anthropic',
        webSearch: true,
        caps: {
          maxInputTokens: 1500,
          maxOutputTokens: 1000,
          maxReasoningUnits: 0,
          maxSearchUnits: 1,
        },
      }),
      price('claude-sonnet-5'),
    ),
    extraction: requestBoundMicroUsd(
      request({
        caps: {
          maxInputTokens: 3000,
          maxOutputTokens: 500,
          maxReasoningUnits: 0,
          maxSearchUnits: 0,
        },
      }),
      price('gpt-6-luna'),
    ),
  };
  const weeklyQuestion = bounds.chatgpt + bounds.perplexity + bounds.gemini + 3 * bounds.extraction;
  const claudeQuestion = bounds.claude + bounds.extraction;
  const CENT = 10_000;

  it('prices a weekly question at $0.03568 and a Claude question at $0.06265', () => {
    expect(weeklyQuestion).toBe(35_675);
    expect(claudeQuestion).toBe(62_650);
  });

  it.each(['Monitor', 'Pro', 'Agency'] as const)(
    '%s: each budget is the worst case rounded to the cent',
    (tierName) => {
      const { tiers, pools } = monitoringTiers();
      const tier = tiers[tierName];
      const weeklyPool = Math.ceil(pools.weeklyRetryFraction * tier.weeklyQuestions);
      const weeklyWorst = (tier.weeklyQuestions + weeklyPool) * weeklyQuestion;
      expect(tier.weeklyRunBoundMicroUsd).toBeGreaterThanOrEqual(weeklyWorst);
      expect(tier.weeklyRunBoundMicroUsd - weeklyWorst).toBeLessThanOrEqual(CENT);

      const rotationPool = Math.ceil(pools.monthlyRetryFraction * tier.monthlyRotationQuestions);
      const claudePool = Math.ceil(pools.monthlyRetryFraction * tier.claudeQuestions);
      const monthlyWorst =
        (tier.monthlyRotationQuestions + rotationPool) * weeklyQuestion +
        (tier.claudeQuestions + claudePool) * claudeQuestion;
      expect(tier.monthlyRunBoundMicroUsd).toBeGreaterThanOrEqual(monthlyWorst);
      expect(tier.monthlyRunBoundMicroUsd - monthlyWorst).toBeLessThanOrEqual(CENT);
    },
  );

  it.each(['Monitor', 'Pro', 'Agency'] as const)(
    '%s: the answer counts follow the per-engine pools',
    (tierName) => {
      const { tiers, pools } = monitoringTiers();
      const tier = tiers[tierName];
      const perEngine = Math.ceil(pools.weeklyRetryFraction * tier.weeklyQuestions);
      expect(tier.plannedWeeklyAnswers).toBe(3 * tier.weeklyQuestions);
      expect(tier.weeklyRetryPoolAnswers).toBe(3 * perEngine);
      expect(tier.plannedMonthlyAnswers).toBe(
        3 * tier.monthlyRotationQuestions + tier.claudeQuestions,
      );
      expect(tier.monthlyRetryPoolAnswers).toBe(
        3 * Math.ceil(pools.monthlyRetryFraction * tier.monthlyRotationQuestions) +
          Math.ceil(pools.monthlyRetryFraction * tier.claudeQuestions),
      );
    },
  );
});

describe('createSpendEstimator', () => {
  const estimator = createSpendEstimator(prices);
  const usage = (overrides: Partial<NormalizedAiResponse['usage']> = {}) => ({
    inputTokens: 1000,
    outputTokens: 500,
    ...overrides,
  });
  const response = (modelId: string, usageOverrides = {}): NormalizedAiResponse =>
    ({ modelId, usage: usage(usageOverrides) }) as unknown as NormalizedAiResponse;

  it('refuses a model it has no price for instead of guessing', () => {
    expect(() => estimator.boundMicroUsd(request({}), 'unknown-model')).toThrow(
      UnpricedRequestError,
    );
    expect(() => estimator.actualMicroUsd(request({}), response('unknown-model'))).toThrow(
      UnpricedRequestError,
    );
  });

  it('prices a dated model id by its alias', () => {
    expect(estimator.actualMicroUsd(request({}), response('gpt-6-luna-2026-11-02'))).toBe(
      estimator.actualMicroUsd(request({}), response('gpt-6-luna')),
    );
  });

  it('counts search units at the per-call price', () => {
    const withSearch = estimator.actualMicroUsd(
      request({}),
      response('gpt-6-luna', { searchUnits: 2 }),
    );
    const without = estimator.actualMicroUsd(request({}), response('gpt-6-luna'));
    expect(withSearch - without).toBe(2 * 10_000);
  });

  it('adds Gemini thinking tokens to billed output, but not OpenAI reasoning', () => {
    const gemini = estimator.actualMicroUsd(
      request({}),
      response('gemini-3.8-flash', { outputTokens: 1000, reasoningUnits: 1000 }),
    );
    expect(gemini).toBe(Math.ceil((1000 * 1_500_000) / 1e6) + Math.ceil((2000 * 7_500_000) / 1e6));
    const openai = estimator.actualMicroUsd(
      request({}),
      response('gpt-6-luna', { outputTokens: 1000, reasoningUnits: 1000 }),
    );
    expect(openai).toBe(Math.ceil((1000 * 100_000) / 1e6) + Math.ceil((1000 * 500_000) / 1e6));
  });
});
