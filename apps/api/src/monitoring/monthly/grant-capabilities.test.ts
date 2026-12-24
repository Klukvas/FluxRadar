import type { AiRequest } from '@fluxradar/ai';
import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import { TARIFFS } from '@fluxradar/contracts';
import { describe, expect, it } from 'vitest';

import { monitoringPrices, monitoringTiers } from '../config.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { requestBoundMicroUsd } from '../costs/request-bound.ts';
import {
  GRANT_BUDGET_STOP_REASON,
  GRANT_PAUSED_REASON,
  GRANT_SAFEGUARD_REASON,
  GRANT_SCAN_REQUEST_BOUND_MICRO_USD,
  GrantScanCapsProvider,
  assertGrantScanPlan,
  checkGrantScanBounds,
  clampGrantScanRequest,
  grantRequestLimit,
  grantScanRequestShapes,
  grantScanAiLanguage,
  grantScanConsentFor,
  grantScanPlanFor,
  grantStopOfGeoStage,
  grantStopOfUxReview,
  grantStopReason,
  grantWhiteLabelFor,
  readGrantStop,
  smallestGrantBudgetMicroUsd,
  worstGrantStop,
  writeGrantStop,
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

  it('also takes the operator limit when one is set, and never raises the others', () => {
    expect(grantRequestLimit(50, 100, 7)).toBe(7);
    expect(grantRequestLimit(50, 20, 30)).toBe(20);
    expect(grantRequestLimit(50, 100, null)).toBe(50);
    expect(grantRequestLimit(50, 100, 1000)).toBe(50);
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

  it('prices the evaluator and the UX review as well as the search answer', () => {
    expect(grantScanRequestShapes().map((shape) => shape.label)).toEqual([
      'search answer',
      'evaluation',
      'evaluation in Ukrainian or Russian',
      'UX/Conversion review',
    ]);
  });

  it('prices the evaluation shapes by default, not only the search answer (no shapes passed)', () => {
    // Claude is priced by output alone: the search answer (2,000 output tokens) stays under
    // 98,000, the Ukrainian or Russian evaluation (4,000) does not. A default that fell back
    // to the search answer alone would pass this table.
    const base = monitoringPrices().models[CLAUDE_MODEL]!;
    const outputOnly = createPriceTable({
      ...monitoringPrices().models,
      [CLAUDE_MODEL]: {
        ...base,
        inputMicroUsdPerMillionTokens: 0,
        searchMicroUsdPerCall: 0,
        outputMicroUsdPerMillionTokens: 30_000_000,
      },
    });
    const options = {
      models: { anthropic: CLAUDE_MODEL, openai: OPENAI_MODEL },
      prices: outputOnly,
      tiers,
    };

    expect(
      checkGrantScanBounds({ ...options, shapes: [{ label: 'search answer', webSearch: true }] }),
    ).toMatchObject({ ok: true });
    const byDefault = checkGrantScanBounds(options);
    expect(byDefault).toMatchObject({ ok: false });
    expect(byDefault.ok ? '' : byDefault.reason).toContain('evaluation in Ukrainian or Russian');
  });

  it('turns grant scans off when an evaluator or UX cap grows past an eighth of the smallest budget', () => {
    const smallest = smallestGrantBudgetMicroUsd(tiers);
    const options = { models: { anthropic: CLAUDE_MODEL, openai: OPENAI_MODEL }, prices, tiers };
    // Enough input to cost more than budget / 8 on Claude, with no search at all.
    const inputTokens = Math.ceil(((smallest / 8) * 1_000_000) / 2_000_000) + 10_000;
    for (const label of ['evaluation', 'UX/Conversion review']) {
      const shapes = grantScanRequestShapes().map((shape) =>
        shape.label === label ? { ...shape, caps: { maxInputTokens: inputTokens } } : shape,
      );
      const check = checkGrantScanBounds({ ...options, shapes });
      expect(check, label).toMatchObject({ ok: false });
      expect(check.ok ? '' : check.reason).toContain(label);
      expect(check.ok ? '' : check.reason).toContain('an eighth');
    }
  });

  it('turns grant scans off when an evaluator cap passes what a grant keeps back, under an eighth', () => {
    const check = checkGrantScanBounds({
      models: { anthropic: CLAUDE_MODEL, openai: OPENAI_MODEL },
      prices,
      tiers,
      shapes: [
        ...grantScanRequestShapes(),
        { label: 'evaluation, bigger', webSearch: false, caps: { maxOutputTokens: 9_500 } },
      ],
    });
    expect(check).toMatchObject({ ok: false });
    expect(check.ok ? '' : check.reason).toContain('98000');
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
  const geoStage = (details: readonly string[], verdictDetails: readonly (string | null)[] = []) =>
    ({
      outcomes: details.map(unavailable),
      evaluationOutcomes: [],
      answerEvaluations: new Map(
        verdictDetails.map((detail, index) => [`answer-${index}`, { detail }]),
      ),
    }) as unknown as Parameters<typeof grantStopOfGeoStage>[0];
  const refused = (limit: string) =>
    `ai: provider unavailable — monthly cost limit reached (${limit}): the scan grant's own budget is spent`;
  const stopOf = (details: readonly string[]) =>
    grantStopReason(grantStopOfGeoStage(geoStage(details), null));

  it('says "monthly cost limit reached" for a budget refusal only', () => {
    expect(stopOf([refused('budget')])).toBe(GRANT_BUDGET_STOP_REASON);
    expect(GRANT_BUDGET_STOP_REASON).toBe('monthly cost limit reached');
  });

  it('says "paused, retry later" for the service cap and for an unreachable ledger', () => {
    expect(stopOf([refused('service-cap')])).toBe(GRANT_PAUSED_REASON);
    expect(stopOf([refused('ledger-unavailable')])).toBe(GRANT_PAUSED_REASON);
  });

  it('lets a budget refusal win over a pause in the same scan', () => {
    expect(stopOf([refused('service-cap'), refused('budget')])).toBe(GRANT_BUDGET_STOP_REASON);
  });

  it('does not blame the budget for another failure', () => {
    expect(stopOf(['ai: provider unavailable — HTTP 503'])).toBeNull();
    expect(stopOf([refused('blocked')])).toBeNull();
  });

  it('words a budget shut by a bound violation as our cost safeguard, and no other blocked cause', () => {
    const blocked = (detail: string) =>
      `ai: provider unavailable — monthly cost limit reached (blocked): ${detail}`;
    expect(stopOf([blocked('the grant-scans budget is blocked after a bound violation')])).toBe(
      GRANT_SAFEGUARD_REASON,
    );
    expect(GRANT_SAFEGUARD_REASON).toBe('paused by our cost safeguard while we review it');
    // No promise of a retry and no claim about charges.
    expect(GRANT_SAFEGUARD_REASON).not.toMatch(/retry|charged/i);
    expect(stopOf([blocked('the grant is void')])).toBeNull();
    expect(stopOf([blocked('the account has no monitoring access')])).toBeNull();
    expect(stopOf([blocked('the scope is invalid')])).toBeNull();
    expect(stopOf([refused('blocked')])).toBeNull();
  });

  it('lets a budget refusal win over the safeguard, and the safeguard over a pause', () => {
    const violation =
      'monthly cost limit reached (blocked): the grant-scans budget is blocked after a bound violation';
    expect(stopOf([violation, refused('budget')])).toBe(GRANT_BUDGET_STOP_REASON);
    expect(stopOf([refused('service-cap'), violation])).toBe(GRANT_SAFEGUARD_REASON);
    expect(stopOf([violation, refused('ledger-unavailable')])).toBe(GRANT_SAFEGUARD_REASON);
  });

  it('reads the question generator, the evaluators and the UX review as well as the answers', () => {
    const none = geoStage([]);
    expect(grantStopOfGeoStage(none, unavailable(refused('budget')) as never)).toBe('budget');
    expect(grantStopOfGeoStage(geoStage([], [null, refused('service-cap')]), null)).toBe('paused');
    expect(
      grantStopOfGeoStage(
        { ...none, evaluationOutcomes: [unavailable(refused('budget'))] } as never,
        null,
      ),
    ).toBe('budget');
    expect(grantStopOfUxReview(unavailable(refused('budget')) as never)).toBe('budget');
    expect(grantStopOfUxReview(unavailable(refused('ledger-unavailable')) as never)).toBe('paused');
    expect(grantStopOfUxReview(null)).toBeNull();
  });

  it('keeps the worse stop of two stages', () => {
    expect(worstGrantStop('paused', 'budget')).toBe('budget');
    expect(worstGrantStop('budget', null)).toBe('budget');
    expect(worstGrantStop(null, 'paused')).toBe('paused');
    expect(worstGrantStop(null, null)).toBeNull();
  });

  it('ranks budget over safeguard over paused, whichever order they come in', () => {
    expect(worstGrantStop('safeguard', 'paused')).toBe('safeguard');
    expect(worstGrantStop('paused', 'safeguard')).toBe('safeguard');
    expect(worstGrantStop('safeguard', 'budget')).toBe('budget');
    expect(worstGrantStop('budget', 'safeguard')).toBe('budget');
    expect(worstGrantStop('safeguard', 'safeguard')).toBe('safeguard');
  });
});

describe('writing a stop on a module row', () => {
  const row = (runtimeStatus: string) => ({
    runtimeStatus,
    statusReason: runtimeStatus === 'Completed' ? null : 'ProviderUnavailable',
    metadataJson: JSON.stringify({ keep: 1 }),
  });

  it('rewrites the reason of an unfinished row and records the marker beside what was there', () => {
    const written = writeGrantStop(row('Partial'), { reason: 'budget', marker: 'budget' });
    expect(written.statusReason).toBe(GRANT_BUDGET_STOP_REASON);
    expect(JSON.parse(written.metadataJson)).toEqual({ keep: 1, grantStop: 'budget' });
  });

  it("keeps a finished row's reason but still records the marker", () => {
    const written = writeGrantStop(row('Completed'), { reason: 'budget', marker: 'budget' });
    expect(written.statusReason).toBeNull();
    expect(JSON.parse(written.metadataJson).grantStop).toBe('budget');
  });

  it("words a row by its own stop and marks it with the scan's", () => {
    const written = writeGrantStop(row('Partial'), { reason: null, marker: 'paused' });
    expect(written.statusReason).toBe('ProviderUnavailable');
    expect(JSON.parse(written.metadataJson).grantStop).toBe('paused');
  });

  it('changes nothing for no stop', () => {
    const original = row('Partial');
    expect(writeGrantStop(original, { reason: null, marker: null })).toEqual(original);
  });

  it('reads the worst marker across the rows of a scan', () => {
    const marked = (stop: string) => JSON.stringify({ grantStop: stop });
    expect(readGrantStop([marked('paused'), marked('budget')])).toBe('budget');
    expect(readGrantStop([marked('safeguard'), marked('budget')])).toBe('budget');
    expect(readGrantStop(['{}', 'not json', marked('nonsense')])).toBeNull();
  });

  it('reads a pause or the safeguard as no reason for the report (interface H is budget or null)', () => {
    const marked = (stop: string) => JSON.stringify({ grantStop: stop });
    expect(readGrantStop(['{}', marked('paused')])).toBeNull();
    expect(readGrantStop([marked('safeguard')])).toBeNull();
    expect(readGrantStop([marked('paused'), marked('safeguard')])).toBeNull();
  });
});
