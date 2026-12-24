// What a monthly grant scan may do, decided from facts and nothing else: its plan, white
// label, request limit, consent, egress, and what one request of it can cost. Nothing here
// reads a database or the clock.
//
// The clamp lives here too, beside the constant that prices it. The two are one fact:
// a grant scan's request carries one search and no reasoning, so the most a Claude request
// can cost is 98,000 micro-USD (COSTS.md section 3), and that number is what a grant must
// still have left before any more work starts (grants/grant-access.ts).

import {
  grantScanAiConsent,
  type AiConsent,
  type AiProvider,
  type AiProviderConfig,
  type AiProviderName,
  type AiRequest,
  type GeoModuleResult,
  type NormalizedAiResponse,
  type StoredMonitoringConsent,
} from '@fluxradar/ai';
import {
  MONITORING_GRANT_SCAN_PLANS,
  scanScopeSchema,
  type MonitoringGrantScanPlan,
  type MonitoringMarketLanguage,
  type ScanScopeInput,
  type SubscriptionTier,
  type AiLanguage,
} from '@fluxradar/contracts';

import { scopeWithEgressLocation, type LaunchEgress } from '../../scans/launch-egress.ts';
import type { MonitoringTiersConfig } from '../config.ts';
import { requestBoundMicroUsd } from '../costs/request-bound.ts';
import type { PriceTable } from '../costs/pricing.ts';

// ---------------------------------------------------------------------------
// The clamp (D-C66)
// ---------------------------------------------------------------------------

/** One web search per request, so a request is two model steps and never more. */
export const GRANT_SCAN_MAX_SEARCHES = 1;
/** No reasoning budget: reasoning is billed as output and cannot be bounded by a cap alone. */
export const GRANT_SCAN_MAX_REASONING_UNITS = 0;

/**
 * The most one grant-scan request can cost on the dearest default model (Claude):
 * 2 steps of (8,000 + 1,000) plus 16,000 of search content, at $2 per million, plus 2,000
 * output tokens at $10 per million, plus one search at $0.01. `grant-capabilities.test.ts`
 * recomputes it from the price table, so a price or cap change cannot leave it stale.
 */
export const GRANT_SCAN_REQUEST_BOUND_MICRO_USD = 98_000;

/** Gemini is never asked with a search tool (Google's terms forbid storing grounded results). */
const PROVIDERS_WITHOUT_SEARCH: readonly AiProviderName[] = ['google'];

/** The request a grant scan actually sends: at most one search, no reasoning, no Gemini search. */
export function clampGrantScanRequest(request: AiRequest): AiRequest {
  const { webSearch, ...rest } = request;
  const keepsSearch = webSearch === true && !PROVIDERS_WITHOUT_SEARCH.includes(request.provider);
  return {
    ...rest,
    ...(keepsSearch ? { webSearch: true as const } : {}),
    caps: {
      ...request.caps,
      maxSearchUnits: Math.min(request.caps?.maxSearchUnits ?? GRANT_SCAN_MAX_SEARCHES, 1),
      maxReasoningUnits: GRANT_SCAN_MAX_REASONING_UNITS,
    },
  };
}

interface ModelResolver {
  configFor?: (provider: AiProviderName) => AiProviderConfig | null;
}

/**
 * Clamps every request before it goes on. It must wrap the spend guard from OUTSIDE:
 * the guard prices the request it is handed, so a clamp inside it would reserve the
 * unclamped bound (eight searches) and send a different request than the one it priced.
 */
export class GrantScanCapsProvider implements AiProvider {
  constructor(private readonly inner: AiProvider) {}

  get config(): AiProviderConfig {
    return this.inner.config;
  }

  configFor(provider: AiProviderName): AiProviderConfig | null {
    return (this.inner as AiProvider & ModelResolver).configFor?.(provider) ?? null;
  }

  send(
    request: AiRequest,
    promptText: string,
    signal?: AbortSignal,
  ): Promise<NormalizedAiResponse> {
    return this.inner.send(clampGrantScanRequest(request), promptText, signal);
  }
}

// ---------------------------------------------------------------------------
// Plan, white label, request limit, consent, scope
// ---------------------------------------------------------------------------

/** Basic for Monitor, Complete for Pro and Agency. Never the Free path. */
export function grantScanPlanFor(tier: SubscriptionTier): MonitoringGrantScanPlan {
  return tier === 'Monitor' ? 'Basic' : 'Complete';
}

/** Only an Agency month carries the customer's own brand. */
export function grantWhiteLabelFor(tier: SubscriptionTier): boolean {
  return tier === 'Agency';
}

export function isGrantScanPlan(plan: string): plan is MonitoringGrantScanPlan {
  return (MONITORING_GRANT_SCAN_PLANS as readonly string[]).includes(plan);
}

/** A grant scan is a paid plan with no purchase; anything else would be a free scan by accident. */
export function assertGrantScanPlan(plan: string): MonitoringGrantScanPlan {
  if (!isGrantScanPlan(plan)) {
    throw new Error(`a monthly grant scan runs on Basic or Complete, not "${plan}"`);
  }
  return plan;
}

/** The request count of a grant scan: the plan's limit, reduced by the grant's own (D-C67). */
export function grantRequestLimit(planAiRequestLimit: number, grantAiRequestLimit: number): number {
  return Math.min(planAiRequestLimit, grantAiRequestLimit);
}

/** The default providers only; null means the customer has not consented to a grant scan. */
export function grantScanConsentFor(
  scanId: string,
  stored: StoredMonitoringConsent | null,
): AiConsent | null {
  return stored === null ? null : grantScanAiConsent(scanId, stored);
}

/** GEO answers come in en, uk and ru; a Polish-market site is asked in English. */
export function grantScanAiLanguage(language: MonitoringMarketLanguage): AiLanguage {
  return language === 'pl' ? 'en' : language;
}

/** The plan's default scope from the default egress location (scans/launch-egress.ts). */
export function grantScanScope(egress: LaunchEgress): ScanScopeInput {
  return scopeWithEgressLocation(scanScopeSchema.parse({ includeSubdomains: false }), egress);
}

// ---------------------------------------------------------------------------
// The build-time bound check (M9)
// ---------------------------------------------------------------------------

export interface GrantScanModels {
  readonly anthropic: string;
  readonly openai: string;
}

export type GrantScanBoundCheck =
  | { readonly ok: true; readonly worstRequestMicroUsd: number }
  | { readonly ok: false; readonly reason: string };

/** The request that costs most under the clamp: one search, the module's default input caps. */
function worstClampedRequest(provider: AiProviderName): AiRequest {
  return clampGrantScanRequest({
    scanId: 'bound-check',
    provider,
    promptVersion: 'bound-check',
    sequence: 1,
    question: '',
    brandFacts: [],
    pageTitles: [],
    systemInstructions: '',
    webSearch: true,
  });
}

/** The smallest budget a grant is ever given: the tiers' own and the extra-site one. */
export function smallestGrantBudgetMicroUsd(tiers: MonitoringTiersConfig): number {
  return Math.min(
    tiers.extraSite.grantScanBudgetMicroUsd,
    ...Object.values(tiers.tiers).map((tier) => tier.grantScanBudgetMicroUsd),
  );
}

/**
 * Whether grant scans may run with the scan models this deployment is configured with.
 * They are off when a model has no price (a request that cannot be priced cannot be
 * reserved), when one request's bound exceeds an eighth of the smallest grant budget (a
 * scan would be a handful of requests), or when it exceeds the 98,000 that the retry rule
 * keeps back (a grant could then be "not spent" and still too poor for one more request).
 */
export function checkGrantScanBounds(options: {
  readonly models: GrantScanModels;
  readonly prices: PriceTable;
  readonly tiers: MonitoringTiersConfig;
}): GrantScanBoundCheck {
  const { models, prices, tiers } = options;
  const eighth = smallestGrantBudgetMicroUsd(tiers) / 8;
  let worst = 0;
  const providers: readonly (readonly [AiProviderName, string])[] = [
    ['anthropic', models.anthropic],
    ['openai', models.openai],
  ];
  for (const [provider, modelId] of providers) {
    const price = prices.priceFor(modelId);
    if (price === null) {
      return { ok: false, reason: `the ${provider} scan model "${modelId}" has no price` };
    }
    const bound = requestBoundMicroUsd(worstClampedRequest(provider), price);
    if (bound > eighth) {
      return {
        ok: false,
        reason: `one ${provider} request can cost ${bound} micro-USD, above ${eighth}, an eighth of the smallest grant budget`,
      };
    }
    if (bound > GRANT_SCAN_REQUEST_BOUND_MICRO_USD) {
      return {
        ok: false,
        reason: `one ${provider} request can cost ${bound} micro-USD, above the ${GRANT_SCAN_REQUEST_BOUND_MICRO_USD} a grant must keep back`,
      };
    }
    worst = Math.max(worst, bound);
  }
  return { ok: true, worstRequestMicroUsd: worst };
}

// ---------------------------------------------------------------------------
// Why a scan stopped spending (M3)
// ---------------------------------------------------------------------------

/** What the customer reads when the grant's or the account's money ran out. */
export const GRANT_BUDGET_STOP_REASON = 'monthly cost limit reached';
/** What they read when the service paused the call: nothing is lost, a retry may go on. */
export const GRANT_PAUSED_REASON = 'paused, retry later';

const SPEND_LIMIT_IN_DETAIL =
  /monthly cost limit reached \((budget|service-cap|ledger-unavailable)\)/;

/**
 * The reason a grant scan's GEO module gives for stopping on a spend refusal, or null when
 * its unavailable answers have another cause. A `budget` refusal on the grant or the
 * account row is the only one that reads as money; the service cap and an unreachable
 * ledger say "paused", because retrying later is allowed and costs nothing now.
 */
export function grantStopReason(geo: Pick<GeoModuleResult, 'outcomes'>): string | null {
  let paused = false;
  for (const outcome of geo.outcomes) {
    if (outcome.kind !== 'unavailable') continue;
    const limit = SPEND_LIMIT_IN_DETAIL.exec(outcome.detail)?.[1];
    if (limit === 'budget') return GRANT_BUDGET_STOP_REASON;
    if (limit !== undefined) paused = true;
  }
  return paused ? GRANT_PAUSED_REASON : null;
}

/** The GEO result with the stop reason written where the report reads it; unchanged otherwise. */
export function withGrantStopReason(geo: GeoModuleResult): GeoModuleResult {
  if (geo.status === 'Completed') return geo;
  const reason = grantStopReason(geo);
  return reason === null ? geo : { ...geo, statusReason: reason };
}
