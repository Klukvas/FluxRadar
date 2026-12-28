// What a monthly grant scan may do, decided from facts and nothing else: its plan, white
// label, request limit, consent, egress, and what one request of it can cost. Nothing here
// reads a database or the clock.
//
// The clamp lives here too, beside the constant that prices it. The two are one fact:
// a grant scan's request carries one search and no reasoning, so the most a Claude request
// can cost is 98,000 micro-USD (COSTS.md section 3), and that number is what a grant must
// still have left before any more work starts (grants/grant-access.ts).

import {
  GEO_EVALUATION_CAPS,
  geoEvaluationCapsFor,
  grantScanAiConsent,
  type AiConsent,
  type AiProvider,
  type AiProviderConfig,
  type AiProviderName,
  type AiRequest,
  type AiRequestOutcome,
  type GeoModuleResult,
  type NormalizedAiResponse,
  type StoredMonitoringConsent,
} from '@fluxradar/ai';
import {
  MONITORING_GRANT_SCAN_PLANS,
  type AiRequestCapsShape,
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
  private readonly inner: AiProvider;

  constructor(inner: AiProvider) {
    this.inner = inner;
  }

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

/**
 * The request count of a grant scan: the plan's limit, reduced by the grant's own (D-C67)
 * and by the operator's `MONITORING_SCAN_AI_REQUEST_LIMIT` when one is set. It only ever
 * lowers: no setting can lift a scan above what its plan allows.
 */
export function grantRequestLimit(
  planAiRequestLimit: number,
  grantAiRequestLimit: number,
  operatorAiRequestLimit: number | null = null,
): number {
  return Math.min(
    planAiRequestLimit,
    grantAiRequestLimit,
    operatorAiRequestLimit ?? Number.POSITIVE_INFINITY,
  );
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

/** One kind of request a grant scan sends, as far as its price is concerned. */
export interface GrantScanRequestShape {
  readonly label: string;
  readonly webSearch: boolean;
  /** The caps the request builder sets itself; the shared module caps fill the rest. */
  readonly caps?: Partial<AiRequestCapsShape>;
}

/**
 * Every request a grant scan sends: the search answer (shared caps), the evaluator that
 * judges an answer against the site (its own, larger input cap, and a larger output cap
 * for Ukrainian and Russian), and the UX/Conversion review (shared caps, no search). A
 * change to any of those caps reaches the bound check here, not only the answer's.
 */
export function grantScanRequestShapes(): readonly GrantScanRequestShape[] {
  return [
    { label: 'search answer', webSearch: true },
    { label: 'evaluation', webSearch: false, caps: GEO_EVALUATION_CAPS },
    {
      label: 'evaluation in Ukrainian or Russian',
      webSearch: false,
      caps: geoEvaluationCapsFor(GEO_EVALUATION_CAPS, 'uk'),
    },
    { label: 'UX/Conversion review', webSearch: false },
  ];
}

/** The most one request of this shape can cost under the clamp: caps in, searches at most one. */
function worstClampedRequest(provider: AiProviderName, shape: GrantScanRequestShape): AiRequest {
  return clampGrantScanRequest({
    scanId: 'bound-check',
    provider,
    promptVersion: 'bound-check',
    sequence: 1,
    question: '',
    brandFacts: [],
    pageTitles: [],
    systemInstructions: '',
    ...(shape.webSearch ? { webSearch: true as const } : {}),
    ...(shape.caps === undefined ? {} : { caps: shape.caps }),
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
 * reserved), when any request kind's bound exceeds an eighth of the smallest grant budget
 * (a scan would be a handful of requests), or when it exceeds the 98,000 that the retry
 * rule keeps back (a grant could then be "not spent" and still too poor for one more
 * request). The answer, the evaluator and the UX review are all checked.
 */
export function checkGrantScanBounds(options: {
  readonly models: GrantScanModels;
  readonly prices: PriceTable;
  readonly tiers: MonitoringTiersConfig;
  /** The request kinds to price; every kind a grant scan sends when omitted. */
  readonly shapes?: readonly GrantScanRequestShape[];
}): GrantScanBoundCheck {
  const { models, prices, tiers } = options;
  const shapes = options.shapes ?? grantScanRequestShapes();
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
    for (const shape of shapes) {
      const bound = requestBoundMicroUsd(worstClampedRequest(provider, shape), price);
      const what = `one ${provider} ${shape.label} request can cost ${bound} micro-USD`;
      if (bound > eighth) {
        return {
          ok: false,
          reason: `${what}, above ${eighth}, an eighth of the smallest grant budget`,
        };
      }
      if (bound > GRANT_SCAN_REQUEST_BOUND_MICRO_USD) {
        return {
          ok: false,
          reason: `${what}, above the ${GRANT_SCAN_REQUEST_BOUND_MICRO_USD} a grant must keep back`,
        };
      }
      worst = Math.max(worst, bound);
    }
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
/**
 * What they read when our cost safeguard holds the account's budget after a bound violation.
 * It promises no retry (the owner decides when) and says nothing of charges.
 */
export const GRANT_SAFEGUARD_REASON = 'paused by our cost safeguard while we review it';

/**
 * Why a grant scan's paid calls stopped, worst first: the grant's or the account's money
 * (`budget`), our cost safeguard holding the account's budget (`safeguard`), or the service
 * pausing the call (`paused`: the daily cap or an unreachable ledger).
 */
export type GrantStop = 'budget' | 'safeguard' | 'paused';

const GRANT_STOP_RANK: Readonly<Record<GrantStop, number>> = { budget: 3, safeguard: 2, paused: 1 };

function isGrantStop(value: unknown): value is GrantStop {
  return value === 'budget' || value === 'safeguard' || value === 'paused';
}

/**
 * The ledger's refusal as the provider guard words it: `monthly cost limit reached (<limit>): <detail>`.
 * `blocked` is also what an access or scope refusal says, so only the one whose detail names a
 * bound violation (costs/budget.ts `refuseBlocked('bound-violation', ...)`) is about money.
 */
const SPEND_LIMIT_IN_DETAIL =
  /monthly cost limit reached \((budget|service-cap|ledger-unavailable|blocked)\)(?:: (.*))?/s;
const BOUND_VIOLATION_IN_DETAIL = /blocked after a bound violation/;

/** The key a stop is stored under in a scan module row's `metadataJson`, for the report. */
export const GRANT_STOP_METADATA_KEY = 'grantStop';

/** What one unavailable answer's detail says about money; null when it is about anything else. */
function stopOfDetail(detail: string | null | undefined): GrantStop | null {
  if (detail === null || detail === undefined) return null;
  const match = SPEND_LIMIT_IN_DETAIL.exec(detail);
  const limit = match?.[1];
  if (limit === undefined) return null;
  if (limit === 'budget') return 'budget';
  // A bound violation shuts the account's budget until the owner looks at it: the safeguard
  // holds it, and a retry waits for that review. Other `blocked` causes (a void grant, no
  // access, an invalid scope) say nothing about money.
  if (limit === 'blocked') {
    return BOUND_VIOLATION_IN_DETAIL.test(match?.[2] ?? '') ? 'safeguard' : null;
  }
  return 'paused';
}

/** Money outranks the safeguard, which outranks a pause: the worst of the two wins. */
export function worstGrantStop(
  first: GrantStop | null,
  second: GrantStop | null,
): GrantStop | null {
  if (first === null) return second;
  if (second === null) return first;
  return GRANT_STOP_RANK[second] > GRANT_STOP_RANK[first] ? second : first;
}

/** True when `stop` is a worse stop than `than` (a null `than` is no stop at all). */
export function isWorseGrantStop(stop: GrantStop, than: GrantStop | null): boolean {
  return than === null || GRANT_STOP_RANK[stop] > GRANT_STOP_RANK[than];
}

/** The stop in a set of unavailable details; null when none of them is about money. */
export function grantStopOfDetails(details: Iterable<string | null | undefined>): GrantStop | null {
  let stop: GrantStop | null = null;
  for (const detail of details) stop = worstGrantStop(stop, stopOfDetail(detail));
  return stop;
}

function unavailableDetails(outcomes: Iterable<AiRequestOutcome | null | undefined>): string[] {
  const details: string[] = [];
  for (const outcome of outcomes) {
    if (outcome?.kind === 'unavailable') details.push(outcome.detail);
  }
  return details;
}

/**
 * The stop of the GEO stage, from everything that stage asks: the question generator, the
 * answers, and the evaluators that judge them. A refusal in any of the three is the same
 * grant running out of money.
 */
export function grantStopOfGeoStage(
  geo: Pick<GeoModuleResult, 'outcomes' | 'evaluationOutcomes' | 'answerEvaluations'>,
  generationOutcome: AiRequestOutcome | null,
): GrantStop | null {
  const verdictDetails = [...geo.answerEvaluations.values()].map((verdict) => verdict.detail);
  return grantStopOfDetails([
    ...unavailableDetails([generationOutcome, ...geo.outcomes, ...geo.evaluationOutcomes]),
    ...verdictDetails,
  ]);
}

/** The stop of the UX/Conversion review's one request. */
export function grantStopOfUxReview(outcome: AiRequestOutcome | null): GrantStop | null {
  return grantStopOfDetails(unavailableDetails([outcome]));
}

const GRANT_STOP_REASONS: Readonly<Record<GrantStop, string>> = {
  budget: GRANT_BUDGET_STOP_REASON,
  safeguard: GRANT_SAFEGUARD_REASON,
  paused: GRANT_PAUSED_REASON,
};

/** The words the customer reads for a stop; null for none. */
export function grantStopReason(stop: GrantStop | null): string | null {
  return stop === null ? null : GRANT_STOP_REASONS[stop];
}

/** A module row's `metadataJson` with the stop recorded; unchanged for no stop. */
export function withGrantStopMarker(metadataJson: string, stop: GrantStop | null): string {
  if (stop === null) return metadataJson;
  let parsed: unknown;
  try {
    parsed = JSON.parse(metadataJson);
  } catch {
    parsed = {};
  }
  const base =
    typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : {};
  return JSON.stringify({ ...base, [GRANT_STOP_METADATA_KEY]: stop });
}

/** The stop a module row's `metadataJson` carries; null for none, or a row that is not JSON. */
export function grantStopOfMetadata(metadataJson: string): GrantStop | null {
  try {
    const value = (JSON.parse(metadataJson) as Record<string, unknown> | null)?.[
      GRANT_STOP_METADATA_KEY
    ];
    return isGrantStop(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * What package 8b's report may say about a finished grant scan: `budget` when the grant's or
 * the account's money ran out, null otherwise. A pause or the safeguard's hold is read as
 * null on purpose: the report's copy for a Partial with no reason never promises a retry,
 * which is the only honest thing to say when the stop is not the customer's money.
 */
export function readGrantStop(metadataJsons: Iterable<string>): 'budget' | null {
  let stop: GrantStop | null = null;
  for (const json of metadataJsons) stop = worstGrantStop(stop, grantStopOfMetadata(json));
  return stop === 'budget' ? 'budget' : null;
}

/** What goes on a module row: the words the customer reads, and the marker the report reads. */
export interface GrantStopWrite {
  /** The stop this row's own failure is worded by; the row's reason is left alone for null. */
  readonly reason: GrantStop | null;
  /** The stop recorded in the row's metadata: this stage's, or the scan's so far. */
  readonly marker: GrantStop | null;
}

/**
 * The row with a grant scan's stop written on it. The reason replaces the row's own only
 * when the row did not complete, so a finished module never reads as a cost limit; the
 * marker goes on whatever the status, because a scan whose judges were refused still
 * finished short of its full number of checks.
 */
export function writeGrantStop<
  Row extends {
    readonly runtimeStatus: string;
    readonly statusReason?: string | null | undefined;
    readonly metadataJson?: string | undefined;
  },
>(row: Row, write: GrantStopWrite): Row {
  const reason = grantStopReason(write.reason);
  return {
    ...row,
    statusReason: row.runtimeStatus !== 'Completed' && reason !== null ? reason : row.statusReason,
    metadataJson:
      write.marker === null
        ? row.metadataJson
        : withGrantStopMarker(row.metadataJson ?? '{}', write.marker),
  };
}
