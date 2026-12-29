// The engines a visibility run asks, and the one road every paid call takes.
//
//   Gemini no-search check -> rate limiter -> SpendGuard -> DB ledger -> provider
//
// The order is the rule. The no-search check is outermost so a request Google's
// terms forbid never reaches a reservation (D-C54); the limiter is next so a
// burst waits before it reserves money rather than holding a reservation while
// it waits; the guard reserves the worst case before anything is sent and
// settles to what the call cost. Nothing in runs/ talks to a provider any other
// way, in fake mode or real.
//
// `ask` and `extract` never throw for a provider or contract failure: that is a
// `failed` answer with its cost and its billing class, so the run can decide.
// A spend limit, a cancellation before anything was reserved and an infrastructure
// fault do throw, unchanged. A cancellation after the reservation throws
// CancelledAfterReservationError, which carries what the guard committed.

import type { PrismaClient } from '@prisma/client';
import {
  AiModuleError,
  AiRequestCancelledError,
  ConsentMissingError,
  MONITORING_CONSENT_POLICY,
  RedactionBlockedError,
  SpendLimitReachedError,
  UnavailableError,
  buildPrompt,
  enforceInputCap,
  ensureConsent,
  isProviderRejection,
  capsFor,
  redact,
  validateNormalizedResponse,
  withSpendGuard,
  type AiConsent,
  type AiProvider,
  type AiProviderConfig,
  type AiProviderName,
  type AiRequest,
  type NormalizedAiResponse,
  type SpendEstimator,
  type SpendGuardEvent,
  type SpendLedger,
  type SpendReservation,
} from '@fluxradar/ai';
import type { MonitoringEngine, VisibilityRunCadence } from '@fluxradar/contracts';

import type { MonitoringSpendScope } from '../costs/budget.ts';
import { consentForRun } from '../consent.ts';
import { RateLimitedProvider, type ProviderRateLimiter } from '../queue/provider-limiter.ts';
import {
  ENGINE_PROVIDER,
  buildEngineRequest,
  buildExtractionRequest,
  inputAllowanceFor,
} from './engine-requests.ts';
import { describeError, stdoutLogger, type ApiLogger } from '../../http/logger.ts';
import { answerHash } from './answer-json.ts';
import {
  fallbackResult,
  parseExtractionText,
  readExtractionCache,
  writeExtractionCacheSafely,
} from './extraction.ts';

// ---------------------------------------------------------------------------
// Interface C
// ---------------------------------------------------------------------------

export interface EngineAskInput {
  readonly runId: string;
  readonly cadence: VisibilityRunCadence;
  readonly periodKey: string;
  readonly questionId: string;
  readonly text: string;
  readonly language: string;
  readonly attempt: number;
  readonly sequence: number;
  readonly consent: AiConsent;
  readonly signal: AbortSignal;
  /** The budget to draw on in place of the cadence's run budget (a free snapshot). */
  readonly scope?: MonitoringSpendScope;
  readonly cache?: false;
  /** The business asked about, for a caller that has no VisibilityRun row to read it from. */
  readonly subject?: { readonly name: string; readonly domain: string };
}

export interface EngineAnswer {
  readonly engine: MonitoringEngine;
  readonly provider: AiProviderName;
  readonly modelId: string;
  readonly webSearch: boolean;
  readonly status: 'ok' | 'failed' | 'refused';
  readonly text: string | null;
  readonly citations: readonly { readonly url: string; readonly title: string | null }[];
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly searchUnits: number;
  readonly costMicroUsd: number;
  readonly failureClass: 'pre-billing' | 'maybe-billed' | null;
  /**
   * The provider rejected the request itself (a 4xx other than 429, before any
   * billing). The same request is rejected again, so a caller never retries it (D-C52).
   */
  readonly rejectedByProvider?: boolean;
}

export interface ExtractionResult {
  readonly businesses: readonly { readonly name: string; readonly domain: string | null }[];
  readonly sourceDomains: readonly string[];
  readonly fallback: boolean;
  readonly costMicroUsd: number;
}

export interface ExtractionInput {
  readonly accountId: string;
  readonly runId: string;
  readonly answerHash: string;
  readonly text: string;
  readonly signal: AbortSignal;
  /** The budget to draw on; the call then rests on `consent`, not on a run row. */
  readonly scope?: MonitoringSpendScope;
  /** Neither read nor write the extraction cache. */
  readonly cache?: false;
  readonly subject?: { readonly name: string; readonly domain: string };
  /** Read only together with `scope`; without it nothing is spent. */
  readonly consent?: AiConsent;
}

export interface VisibilityEngines {
  /** Throws SpendLimitReachedError unchanged; provider and contract failures return status 'failed'. */
  ask(engine: MonitoringEngine, input: EngineAskInput): Promise<EngineAnswer>;
  /** Brand-independent; drawn on the run's scope; cached by accountId + answerHash + EXTRACTOR_VERSION. */
  extract(input: ExtractionInput): Promise<ExtractionResult>;
}

// ---------------------------------------------------------------------------
// The no-search wrapper (D-C54)
// ---------------------------------------------------------------------------

/** A request asked Google to search. A bug in the caller, not a provider failure. */
export class GeminiSearchRefusedError extends AiModuleError {
  constructor() {
    super(
      'ai: web search is never sent to Google in monitoring (its terms forbid storing grounded results)',
    );
  }
}

/**
 * Refuses a `google` request that carries web search before anything else sees
 * it. Applied outermost by the engine factory in both modes, so what fake-mode
 * QA exercises is the very path production uses.
 */
export class GeminiNoSearchProvider implements AiProvider {
  private readonly inner: AiProvider;

  constructor(inner: AiProvider) {
    this.inner = inner;
  }

  get config(): AiProviderConfig {
    return this.inner.config;
  }

  configFor(provider: AiProviderName): AiProviderConfig | null {
    const resolver = this.inner as AiProvider & {
      configFor?: (name: AiProviderName) => AiProviderConfig | null;
    };
    return resolver.configFor?.(provider) ?? null;
  }

  send(
    request: AiRequest,
    promptText: string,
    signal?: AbortSignal,
  ): Promise<NormalizedAiResponse> {
    if (request.provider === 'google' && request.webSearch !== undefined) {
      return Promise.reject(new GeminiSearchRefusedError());
    }
    return this.inner.send(request, promptText, signal);
  }
}

// ---------------------------------------------------------------------------
// What each call cost, read from the guard's own events
// ---------------------------------------------------------------------------

/**
 * Follows one call through the spend guard. The guard decides whether a failure
 * released its reservation or settled it at the bound; reading its events means
 * the cost recorded on the answer is exactly what the ledger booked.
 */
class SpendTrace {
  private reservation: SpendReservation | null = null;
  private released = false;
  private settledAmount: number | null = null;

  observe(event: SpendGuardEvent): void {
    if (event.type === 'reserved') this.reservation = event.reservation;
    else if (event.type === 'released') this.released = true;
    else if (event.type === 'settled') this.settledAmount = event.actualMicroUsd;
  }

  get wasReserved(): boolean {
    return this.reservation !== null;
  }

  /** The most this call was allowed to cost; null when nothing was reserved. */
  get reservedMicroUsd(): number | null {
    return this.reservation?.amountMicroUsd ?? null;
  }

  /** The call settled above what was reserved for it: a bound violation. */
  get settledAboveReservation(): boolean {
    return (
      this.reservation !== null &&
      !this.released &&
      this.settledAmount !== null &&
      this.settledAmount > this.reservation.amountMicroUsd
    );
  }

  /** Released: nothing billed. Settled: the actual. Settlement lost: the bound stays committed. */
  get costMicroUsd(): number {
    if (this.reservation === null || this.released) return 0;
    return this.settledAmount ?? this.reservation.amountMicroUsd;
  }

  get failureClass(): 'pre-billing' | 'maybe-billed' {
    return this.reservation === null || this.released ? 'pre-billing' : 'maybe-billed';
  }
}

// ---------------------------------------------------------------------------
// The shared road
// ---------------------------------------------------------------------------

export interface EngineProviderSource {
  /** The provider behind the guard for one answer. Fake mode builds one per ask. */
  forAnswer(engine: MonitoringEngine, input: EngineAskInput): Promise<AiProvider>;
  forExtraction(input: ExtractionInput): Promise<AiProvider>;
}

export interface EnginesDeps {
  readonly prisma: PrismaClient;
  readonly limiter: ProviderRateLimiter;
  readonly ledger: SpendLedger;
  readonly estimator: SpendEstimator;
  readonly providers: EngineProviderSource;
  readonly onSpendEvent?: (event: SpendGuardEvent) => void;
  /** Where a failed cache write is reported; the paid extraction is returned regardless. */
  readonly logger?: ApiLogger;
  /**
   * Replaces the request builder. For tests that prove the guards hold when the
   * builder is wrong (a Gemini request that asks to search); never set in production.
   */
  readonly requestFor?: (engine: MonitoringEngine, input: EngineAskInput) => AiRequest;
}

export type Road =
  | {
      readonly kind: 'response';
      readonly response: NormalizedAiResponse;
      readonly costMicroUsd: number;
    }
  | {
      readonly kind: 'contract';
      readonly response: NormalizedAiResponse;
      readonly violations: readonly string[];
      readonly costMicroUsd: number;
    }
  | {
      readonly kind: 'failed';
      readonly failureClass: 'pre-billing' | 'maybe-billed';
      readonly costMicroUsd: number;
      readonly rejectedByProvider?: boolean;
    };

function isRejectedByProvider(
  error: unknown,
  failureClass: 'pre-billing' | 'maybe-billed',
): boolean {
  return (
    failureClass === 'pre-billing' &&
    error instanceof UnavailableError &&
    isProviderRejection(error.reason)
  );
}

/**
 * A call was cancelled after its money was reserved: the request may have reached the
 * provider, so the guard settled it at the reserved bound. Thrown in place of the
 * cancellation itself (kept as `cause`) so the caller can record what was committed
 * and retry the item through the pool. A cancellation before any reservation is
 * thrown unchanged: nothing was sent and nothing is owed.
 */
export class CancelledAfterReservationError extends AiRequestCancelledError {
  readonly modelId: string;
  readonly webSearch: boolean;
  readonly costMicroUsd: number;

  constructor(
    cancellation: unknown,
    committed: {
      readonly modelId: string;
      readonly webSearch: boolean;
      readonly costMicroUsd: number;
    },
  ) {
    super(
      { cause: cancellation },
      cancellation instanceof Error ? cancellation.message : undefined,
    );
    this.modelId = committed.modelId;
    this.webSearch = committed.webSearch;
    this.costMicroUsd = committed.costMicroUsd;
  }
}

function isCancellation(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || error instanceof AiRequestCancelledError;
}

/** What the road needs: the money side only. The capture script uses it without a database. */
export type RoadDeps = Pick<EnginesDeps, 'ledger' | 'estimator' | 'limiter' | 'onSpendEvent'>;

export async function sendThroughRoad(
  deps: RoadDeps,
  request: AiRequest,
  inner: AiProvider,
  call: {
    readonly cadence: VisibilityRunCadence;
    readonly runId: string;
    readonly consent: AiConsent | null;
    readonly signal: AbortSignal;
    readonly scope?: MonitoringSpendScope;
  },
): Promise<Road> {
  if (call.signal.aborted) throw call.signal.reason ?? new AiRequestCancelledError();
  const consent = call.consent?.scanId === request.scanId ? call.consent : null;
  try {
    ensureConsent(consent, request.provider, MONITORING_CONSENT_POLICY);
  } catch (error) {
    if (error instanceof ConsentMissingError) {
      return { kind: 'failed', failureClass: 'pre-billing', costMicroUsd: 0 };
    }
    throw error;
  }
  let promptText: string;
  try {
    const redacted = redact(buildPrompt(request).promptText);
    promptText = enforceInputCap(redacted.text, capsFor(request)).text;
  } catch (error) {
    if (error instanceof RedactionBlockedError) {
      return { kind: 'failed', failureClass: 'pre-billing', costMicroUsd: 0 };
    }
    throw error;
  }

  const trace = new SpendTrace();
  const scope: MonitoringSpendScope = call.scope ?? {
    kind: call.cadence === 'weekly' ? 'weekly-runs' : 'monthly-runs',
    runId: call.runId,
  };
  const guarded = withSpendGuard({
    inner,
    ledger: deps.ledger,
    estimator: deps.estimator,
    scope,
    onEvent: (event) => {
      trace.observe(event);
      deps.onSpendEvent?.(event);
    },
  });
  const road = new GeminiNoSearchProvider(new RateLimitedProvider(guarded, deps.limiter));

  let response: NormalizedAiResponse;
  try {
    response = await road.send(request, promptText, call.signal);
  } catch (error) {
    if (error instanceof SpendLimitReachedError || error instanceof GeminiSearchRefusedError) {
      throw error;
    }
    if (isCancellation(error, call.signal)) {
      // Nothing was sent or the reservation was already released (a 429 whose
      // release the lease loss interrupted): nothing is owed, so the caller gets
      // the raw cancellation and gives the slot back.
      if (!trace.wasReserved || trace.failureClass === 'pre-billing') throw error;
      throw new CancelledAfterReservationError(error, {
        modelId: inner.config.modelId,
        webSearch: request.webSearch === true,
        costMicroUsd: trace.costMicroUsd,
      });
    }
    // A fault before any reservation that is not a provider's own refusal (the
    // ledger's database, a bug) must fail the job, not read as a failed answer.
    if (!trace.wasReserved && !(error instanceof UnavailableError)) throw error;
    return {
      kind: 'failed',
      failureClass: trace.failureClass,
      costMicroUsd: trace.costMicroUsd,
      ...(isRejectedByProvider(error, trace.failureClass) ? { rejectedByProvider: true } : {}),
    };
  }

  // The call happened and was paid for. An answer outside the contract is still
  // paid for, so it is a failed answer with its settled cost, never a free one.
  const violations = [
    ...validateNormalizedResponse(response, capsFor(request), {
      inputAllowanceTokens: inputAllowanceFor(request),
    }),
  ];
  // The shared contract does not hold reasoning units to the request's cap (a
  // one-time scan never needed it), so a thinking model that ignored "off" can
  // pass it and still settle above its reservation. Cost above the reservation
  // is a contract failure here: an ok answer never costs more than reserved.
  if (trace.settledAboveReservation) {
    violations.push(
      `settled cost ${String(trace.costMicroUsd)} exceeds the reservation ${String(trace.reservedMicroUsd)}`,
    );
  }
  if (violations.length > 0) {
    return { kind: 'contract', response, violations, costMicroUsd: trace.costMicroUsd };
  }
  return { kind: 'response', response, costMicroUsd: trace.costMicroUsd };
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

function failedAnswer(
  engine: MonitoringEngine,
  request: AiRequest,
  modelId: string,
  fields: {
    readonly failureClass: 'pre-billing' | 'maybe-billed';
    readonly costMicroUsd: number;
    readonly response?: NormalizedAiResponse;
    readonly rejectedByProvider?: boolean;
  },
): EngineAnswer {
  const usage = fields.response?.usage;
  return {
    engine,
    provider: ENGINE_PROVIDER[engine],
    modelId: fields.response?.modelId ?? modelId,
    webSearch: request.webSearch === true,
    status: 'failed',
    text: null,
    citations: [],
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: usage?.outputTokens ?? 0,
    reasoningTokens: usage?.reasoningUnits ?? 0,
    searchUnits: usage?.searchUnits ?? 0,
    costMicroUsd: fields.costMicroUsd,
    failureClass: fields.failureClass,
    ...(fields.rejectedByProvider === true ? { rejectedByProvider: true } : {}),
  };
}

function answerFrom(
  engine: MonitoringEngine,
  request: AiRequest,
  response: NormalizedAiResponse,
  costMicroUsd: number,
): EngineAnswer {
  const refused = response.finishReason === 'safety';
  const text = response.rawText.trim() === '' ? null : response.rawText;
  // An answer with no text that was not a refusal has nothing to read: it cost
  // money and counts as a failed call.
  if (!refused && text === null) {
    return failedAnswer(engine, request, response.modelId, {
      failureClass: 'maybe-billed',
      costMicroUsd,
      response,
    });
  }
  return {
    engine,
    provider: response.provider,
    modelId: response.modelId,
    webSearch: request.webSearch === true,
    status: refused ? 'refused' : 'ok',
    text,
    citations: response.citations.map((url) => ({ url, title: null })),
    inputTokens: response.usage.inputTokens,
    outputTokens: response.usage.outputTokens,
    reasoningTokens: response.usage.reasoningUnits ?? 0,
    searchUnits: response.usage.searchUnits ?? 0,
    costMicroUsd,
    failureClass: null,
  };
}

// ---------------------------------------------------------------------------

export function createEngines(deps: EnginesDeps): VisibilityEngines {
  const logger = deps.logger ?? stdoutLogger;
  async function ask(engine: MonitoringEngine, input: EngineAskInput): Promise<EngineAnswer> {
    const request = (deps.requestFor ?? buildEngineRequest)(engine, input);
    const inner = await deps.providers.forAnswer(engine, input);
    const road = await sendThroughRoad(deps, request, inner, {
      cadence: input.cadence,
      runId: input.runId,
      consent: input.consent,
      signal: input.signal,
      ...(input.scope === undefined ? {} : { scope: input.scope }),
    });
    const configuredModel = inner.config.modelId;
    if (road.kind === 'failed') return failedAnswer(engine, request, configuredModel, road);
    if (road.kind === 'contract') {
      return failedAnswer(engine, request, configuredModel, {
        failureClass: 'maybe-billed',
        costMicroUsd: road.costMicroUsd,
        response: road.response,
      });
    }
    return answerFrom(engine, request, road.response, road.costMicroUsd);
  }

  /** Whose consent an extraction rests on and which run budget pays; null spends nothing. */
  async function extractionRight(
    input: ExtractionInput,
  ): Promise<{ readonly consent: AiConsent; readonly cadence: VisibilityRunCadence } | null> {
    // A caller that names the budget has no run row: it brings its own consent.
    if (input.scope !== undefined) {
      return input.consent === undefined ? null : { consent: input.consent, cadence: 'weekly' };
    }
    // The run decides whose money and whose consent this is; a run that is not
    // the account's spends nothing.
    const run = await deps.prisma.visibilityRun.findUnique({
      where: { id: input.runId },
      select: { accountId: true, cadence: true },
    });
    if (run === null || run.accountId !== input.accountId) return null;
    const consent = await consentForRun(deps.prisma, input.accountId, input.runId);
    if (consent === null) return null;
    return { consent, cadence: run.cadence === 'monthly' ? 'monthly' : 'weekly' };
  }

  async function extract(input: ExtractionInput): Promise<ExtractionResult> {
    // A key that is not the hash of the text would serve one answer's lists for
    // another's, so such a call neither reads nor writes the cache.
    const isHashOfText = answerHash(input.text) === input.answerHash;
    if (!isHashOfText) {
      logger.warn('monitoring.extraction-cache-key-mismatch', { runId: input.runId });
    }
    const isKeyTrusted = isHashOfText && input.cache !== false;
    const cached = isKeyTrusted ? await readExtractionCache(deps.prisma, input) : null;
    if (cached !== null) return { ...cached, fallback: false, costMicroUsd: 0 };

    const right = await extractionRight(input);
    if (right === null || !right.consent.providers.includes('openai')) return fallbackResult(0);

    const request = buildExtractionRequest(input);
    const inner = await deps.providers.forExtraction(input);
    const road = await sendThroughRoad(deps, request, inner, {
      cadence: right.cadence,
      runId: input.runId,
      consent: right.consent,
      signal: input.signal,
      ...(input.scope === undefined ? {} : { scope: input.scope }),
    });
    if (road.kind === 'failed') return fallbackResult(road.costMicroUsd);
    if (road.kind === 'contract') return fallbackResult(road.costMicroUsd);
    const { response, costMicroUsd } = road;
    if (response.finishReason !== 'stop') return fallbackResult(costMicroUsd);
    const lists = parseExtractionText(response.rawText);
    if (lists === null) return fallbackResult(costMicroUsd);
    if (isKeyTrusted) {
      await writeExtractionCacheSafely(
        deps.prisma,
        input,
        { lists, modelId: response.modelId, costMicroUsd },
        (error) =>
          logger.warn('monitoring.extraction-cache-write-failed', {
            runId: input.runId,
            error: describeError(error),
          }),
      );
    }
    return { ...lists, fallback: false, costMicroUsd };
  }

  return { ask, extract };
}

export { EXTRACTOR_VERSION, parseExtractionText } from './extraction.ts';
