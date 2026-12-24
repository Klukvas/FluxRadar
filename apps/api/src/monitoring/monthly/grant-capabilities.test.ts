import type { AiRequest, GeoModuleResult } from '@fluxradar/ai';
import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import { TARIFFS } from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import { monitoringPrices, monitoringTiers } from '../config.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { requestBoundMicroUsd } from '../costs/request-bound.ts';
import {
  GRANT_BUDGET_STOP_REASON,
  GRANT_PAUSED_REASON,
  GRANT_SCAN_REQUEST_BOUND_MICRO_USD,
  GrantScanCapsProvider,
  assertGrantScanPlan,
  checkGrantScanBounds,
  clampGrantScanRequest,
  grantRequestLimit,
  grantScanAiLanguage,
  grantScanConsentFor,
  grantScanPlanFor,
  grantStopReason,
  grantWhiteLabelFor,
  smallestGrantBudgetMicroUsd,
  withGrantStopReason,
} from './grant-capabilities.ts';

const CLAUDE_MODEL = 'claude-sonnet-5';
const OPENAI_MODEL = 'gpt-5.6-luna';

function request(overrides: Partial<AiRequest> = {}): AiRequest {
  return {
    scanId: 'scan',
    provider: 'anthropic',
    promptVersion: 'p',
    sequence: 1,
    question: 'q',
    brandFacts: [],
    pageTitles: [],
    systemInstructions: '',
    webSearch: true,
    ...overrides,
  };
}

describe('the request clamp', () => {
  it('allows one search and no reasoning, whatever the request asked for', () => {
    const clamped = clampGrantScanRequest(
      request({ caps: { maxSearchUnits: 8, maxReasoningUnits: 4000 } }),
    );
    expect(clamped.caps).toMatchObject({ maxSearchUnits: 1, maxReasoningUnits: 0 });
    expect(clamped.webSearch).toBe(true);
  });

  it('never raises a cap the request already lowered', () => {
    expect(
      clampGrantScanRequest(request({ caps: { maxSearchUnits: 0 } })).caps?.maxSearchUnits,
    ).toBe(0);
  });

  it('keeps the other caps of the request', () => {
    const clamped = clampGrantScanRequest(request({ caps: { maxOutputTokens: 1234 } }));
    expect(clamped.caps?.maxOutputTokens).toBe(1234);
  });

  it('never lets a Gemini request carry a search tool', () => {
    expect(clampGrantScanRequest(request({ provider: 'google' }))).not.toHaveProperty('webSearch');
    expect(clampGrantScanRequest(request({ provider: 'openai' })).webSearch).toBe(true);
  });

  it('does not change the request it was given', () => {
    const original = request({ caps: { maxSearchUnits: 8 } });
    clampGrantScanRequest(original);
    expect(original.caps?.maxSearchUnits).toBe(8);
  });

  it('sends the clamped request through the provider it wraps', async () => {
    const seen: AiRequest[] = [];
    const wrapped = new GrantScanCapsProvider({
      config: { provider: 'anthropic', apiVersion: 'v', modelId: 'm', timeoutMs: 1, maxRetries: 1 },
      async send(sent) {
        seen.push(sent);
        throw new Error('stop here');
      },
    });
    await expect(wrapped.send(request(), 'prompt')).rejects.toThrow('stop here');
    expect(seen[0]?.caps).toMatchObject({ maxSearchUnits: 1, maxReasoningUnits: 0 });
  });
});

describe('the 98,000 bound', () => {
  it('is what a clamped Claude request reserves on the current price table', () => {
    const price = createPriceTable(monitoringPrices().models).priceFor(CLAUDE_MODEL);
    expect(price).not.toBeNull();
    expect(requestBoundMicroUsd(clampGrantScanRequest(request()), price!)).toBe(
      GRANT_SCAN_REQUEST_BOUND_MICRO_USD,
    );
    expect(GRANT_SCAN_REQUEST_BOUND_MICRO_USD).toBe(98_000);
  });

  it('is eight searches dearer without the clamp', () => {
    const price = createPriceTable(monitoringPrices().models).priceFor(CLAUDE_MODEL)!;
    expect(requestBoundMicroUsd(request(), price)).toBeGreaterThan(
      GRANT_SCAN_REQUEST_BOUND_MICRO_USD,
    );
  });
});

describe('plan, white label and request limit', () => {
  it('runs a Monitor month on Basic and Pro and Agency on Complete', () => {
    expect(grantScanPlanFor('Monitor')).toBe('Basic');
    expect(grantScanPlanFor('Pro')).toBe('Complete');
    expect(grantScanPlanFor('Agency')).toBe('Complete');
  });

  it('brands the report of an Agency month only', () => {
    expect(grantWhiteLabelFor('Agency')).toBe(true);
    expect(grantWhiteLabelFor('Pro')).toBe(false);
    expect(grantWhiteLabelFor('Monitor')).toBe(false);
  });

  it('refuses a plan that would make the scan a free one', () => {
    expect(assertGrantScanPlan('Basic')).toBe('Basic');
    expect(assertGrantScanPlan('Complete')).toBe('Complete');
    for (const plan of ['Free', 'free', '', 'Pro']) {
      expect(() => assertGrantScanPlan(plan)).toThrow(/Basic or Complete/);
    }
  });

  it('takes the smaller of the plan limit and the grant limit', () => {
    expect(grantRequestLimit(TARIFFS.Basic.aiRequestLimit, 50)).toBe(50);
    expect(grantRequestLimit(TARIFFS.Complete.aiRequestLimit, 100)).toBe(100);
    expect(grantRequestLimit(50, 100)).toBe(50);
  });

  it('asks a Polish-market site in English', () => {
    expect(grantScanAiLanguage('pl')).toBe('en');
    expect(grantScanAiLanguage('uk')).toBe('uk');
  });
});

describe('the consent of a grant scan', () => {
  const stored = (
    providers: string[],
    noticeVersion = CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  ) => ({
    providers,
    noticeVersion,
  });

  it('keeps the default providers only', () => {
    const consent = grantScanConsentFor(
      'scan',
      stored(['anthropic', 'openai', 'google', 'perplexity']),
    );
    expect([...(consent?.providers ?? [])].sort()).toEqual(['anthropic', 'openai']);
    expect(consent?.scanId).toBe('scan');
  });

  it('is missing without a stored consent, with an old notice or with only opt-in providers', () => {
    expect(grantScanConsentFor('scan', null)).toBeNull();
    expect(grantScanConsentFor('scan', stored(['openai'], 'old-notice'))).toBeNull();
    expect(grantScanConsentFor('scan', stored(['google', 'perplexity']))).toBeNull();
  });
});

describe('the build-time bound check', () => {
  const prices = createPriceTable(monitoringPrices().models);
  const tiers = monitoringTiers();

  it('passes for the default scan models', () => {
    const check = checkGrantScanBounds({
      models: { anthropic: CLAUDE_MODEL, openai: OPENAI_MODEL },
      prices,
      tiers,
    });
    expect(check).toEqual({ ok: true, worstRequestMicroUsd: GRANT_SCAN_REQUEST_BOUND_MICRO_USD });
  });

  it('turns grant scans off for a model the price table does not know', () => {
    const check = checkGrantScanBounds({
      models: { anthropic: 'claude-unpriced-9', openai: OPENAI_MODEL },
      prices,
      tiers,
    });
    expect(check).toMatchObject({ ok: false });
    expect(check.ok ? '' : check.reason).toContain('claude-unpriced-9');
  });

  it('turns grant scans off when one request costs more than an eighth of the smallest budget', () => {
    const smallest = smallestGrantBudgetMicroUsd(tiers);
    const tight = {
      ...tiers,
      extraSite: {
        ...tiers.extraSite,
        grantScanBudgetMicroUsd: 8 * GRANT_SCAN_REQUEST_BOUND_MICRO_USD - 8,
      },
    };
    expect(smallest).toBeGreaterThanOrEqual(8 * GRANT_SCAN_REQUEST_BOUND_MICRO_USD);
    const check = checkGrantScanBounds({
      models: { anthropic: CLAUDE_MODEL, openai: OPENAI_MODEL },
      prices,
      tiers: tight,
    });
    expect(check).toMatchObject({ ok: false });
    expect(check.ok ? '' : check.reason).toContain('an eighth');
  });

  it('turns grant scans off when a model is dearer than the 98,000 a grant keeps back', () => {
    const dear = createPriceTable({
      ...monitoringPrices().models,
      [CLAUDE_MODEL]: {
        ...monitoringPrices().models[CLAUDE_MODEL]!,
        inputMicroUsdPerMillionTokens: 2_500_000,
      },
    });
    const check = checkGrantScanBounds({
      models: { anthropic: CLAUDE_MODEL, openai: OPENAI_MODEL },
      prices: dear,
      tiers,
    });
    expect(check).toMatchObject({ ok: false });
    expect(check.ok ? '' : check.reason).toContain('98000');
  });
});

describe('why a grant scan stopped spending', () => {
  const unavailable = (detail: string) => ({ kind: 'unavailable' as const, detail });
  const geo = (...details: string[]) =>
    ({
      status: 'Partial',
      statusReason: 'ProviderUnavailable',
      outcomes: details.map(unavailable),
    }) as unknown as GeoModuleResult;
  const refused = (limit: string) =>
    `ai: provider unavailable — monthly cost limit reached (${limit}): the scan grant's own budget is spent`;

  it('says "monthly cost limit reached" for a budget refusal only', () => {
    expect(grantStopReason(geo(refused('budget')))).toBe(GRANT_BUDGET_STOP_REASON);
    expect(GRANT_BUDGET_STOP_REASON).toBe('monthly cost limit reached');
  });

  it('says "paused, retry later" for the service cap and for an unreachable ledger', () => {
    expect(grantStopReason(geo(refused('service-cap')))).toBe(GRANT_PAUSED_REASON);
    expect(grantStopReason(geo(refused('ledger-unavailable')))).toBe(GRANT_PAUSED_REASON);
  });

  it('lets a budget refusal win over a pause in the same scan', () => {
    expect(grantStopReason(geo(refused('service-cap'), refused('budget')))).toBe(
      GRANT_BUDGET_STOP_REASON,
    );
  });

  it('does not blame the budget for another failure', () => {
    expect(grantStopReason(geo('ai: provider unavailable — HTTP 503'))).toBeNull();
    expect(grantStopReason(geo(refused('blocked')))).toBeNull();
  });

  it('rewrites the reason of an unfinished GEO result and leaves a finished one alone', () => {
    expect(withGrantStopReason(geo(refused('budget'))).statusReason).toBe(GRANT_BUDGET_STOP_REASON);
    const completed = {
      ...geo(refused('budget')),
      status: 'Completed',
    } as unknown as GeoModuleResult;
    expect(withGrantStopReason(completed)).toBe(completed);
    const other = geo('HTTP 503');
    expect(withGrantStopReason(other)).toBe(other);
  });
});
