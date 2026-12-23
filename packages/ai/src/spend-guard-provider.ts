// A spend limit in front of any AI provider.
//
// `AiQuotaTracker` counts requests, not money. The monitoring subscription is
// bounded in dollars: every call reserves the most it can cost BEFORE it goes
// out, and settles to what it actually cost afterwards, so a budget can be
// overshot by at most the one request that was already in flight.
//
// Release and settle follow one rule (D-C4): a reservation is released only for
// a failure proven to have happened before the provider billed anything — a
// request the provider refused as invalid, a 429, a request that never left.
// A timeout, an abort in flight or a 5xx may have been billed, so it settles at
// the reserved bound. When the actual cost is above its bound it is settled as
// it is, the ledger blocks further reservations, and the event is reported.
//
// The decorator knows nothing about budgets or prices: the ledger decides
// whether a reservation fits, and the estimator turns a request into its bound.

import {
  ConsentMissingError,
  QuotaExceededError,
  RedactionBlockedError,
  UnavailableError,
} from './errors.js';
import { throwIfCancelled } from './provider-support.js';
import type {
  AiProvider,
  AiProviderConfig,
  AiProviderName,
  AiRequest,
  NormalizedAiResponse,
} from './types.js';

export type SpendScopeKind =
  'weekly-runs' | 'monthly-runs' | 'grant-scans' | 'generation' | 'snapshot';

/** Which budget a call draws on. The ledger owns the meaning of every field. */
export interface SpendScope {
  readonly kind: SpendScopeKind;
  readonly accountId?: string;
  readonly subscriptionId?: string;
  /** ISO timestamp of the billing period the spend belongs to. */
  readonly billingPeriodStart?: string;
  readonly grantId?: string;
  readonly runId?: string;
}

export interface SpendReservationRequest {
  readonly amountMicroUsd: number;
  readonly scope: SpendScope;
  /** Free text for logs; never a prompt or an answer. */
  readonly label: string;
}

export interface SpendReservation {
  readonly id: string;
  readonly amountMicroUsd: number;
  readonly scope: SpendScope;
}

export interface SpendSettlement {
  /** True when the actual cost exceeded the reserved bound. */
  readonly boundViolation: boolean;
}

/**
 * Reserve-before-call spend accounting. `reserve` throws
 * {@link SpendLimitReachedError} when the amount does not fit or the budget is
 * blocked; it must never succeed on a ledger it cannot reach.
 */
export interface SpendLedger {
  reserve(request: SpendReservationRequest): Promise<SpendReservation>;
  settle(reservation: SpendReservation, actualMicroUsd: number): Promise<SpendSettlement>;
  release(reservation: SpendReservation): Promise<void>;
}

export type SpendLimitKind = 'budget' | 'service-cap' | 'blocked' | 'ledger-unavailable';

/**
 * The call was not made because the money for it is not there. A subtype of
 * `UnavailableError` on purpose: the pipeline already records that as an
 * unavailable provider with a reason, keeps the run alive and refunds nothing.
 */
export class SpendLimitReachedError extends UnavailableError {
  readonly limit: SpendLimitKind;

  constructor(limit: SpendLimitKind, detail: string, options?: ErrorOptions) {
    super(`monthly cost limit reached (${limit}): ${detail}`, options);
    this.limit = limit;
  }
}

/** A request the price table cannot bound is refused: unbounded spend is not allowed. */
export class UnpricedRequestError extends UnavailableError {
  constructor(detail: string) {
    super(`request cannot be priced: ${detail}`);
  }
}

export interface SpendEstimator {
  /** The most this request can cost, in micro-USD. Throws {@link UnpricedRequestError}. */
  boundMicroUsd(request: AiRequest, modelId: string): number;
  /** What the provider billed for this response, in micro-USD. */
  actualMicroUsd(request: AiRequest, response: NormalizedAiResponse): number;
}

export type SpendGuardEvent =
  | { readonly type: 'reserved'; readonly reservation: SpendReservation }
  | { readonly type: 'released'; readonly reservation: SpendReservation; readonly reason: string }
  | {
      readonly type: 'settled';
      readonly reservation: SpendReservation;
      readonly actualMicroUsd: number;
      readonly atBound: boolean;
      readonly boundViolation: boolean;
    }
  | {
      readonly type: 'settle-failed';
      readonly reservation: SpendReservation;
      readonly error: unknown;
    }
  | {
      readonly type: 'actual-unreadable';
      readonly reservation: SpendReservation;
      readonly error: unknown;
    };

export interface SpendGuardOptions {
  readonly inner: AiProvider;
  readonly ledger: SpendLedger;
  readonly estimator: SpendEstimator;
  readonly scope: SpendScope;
  /** Observer for logs and alerts: bound violations and failed settlements land here. */
  readonly onEvent?: (event: SpendGuardEvent) => void;
}

/** A failure that proves the provider billed nothing, or one that may have billed. */
export type ProviderFailureClass = 'pre-billing' | 'maybe-billed';

/**
 * Reasons the shared adapters give for a call that did not bill: the provider
 * refused the request as invalid (`httpFailure`), throttled it (429), the key is
 * absent, or the adapter declined the request shape before sending anything.
 * Everything else — timeouts, network drops, 5xx, an unreadable body — happened
 * after the request left and may have been billed.
 */
const PROVIDER_REJECTION_REASON = /\brejected the request$/;

const PRE_BILLING_REASONS: readonly RegExp[] = [
  PROVIDER_REJECTION_REASON,
  /\bHTTP 429$/,
  /\bAPI key is not configured$/,
  /\bdoes not support constrained JSON output$/,
];

/**
 * The provider refused the request itself as invalid (a 4xx other than 429): the same
 * request is refused again, so a caller never retries it. 408, 429 and 5xx are worded
 * differently, because asking again can succeed.
 */
export function isProviderRejection(reason: string): boolean {
  return PROVIDER_REJECTION_REASON.test(reason);
}

export function classifyProviderFailure(error: unknown): ProviderFailureClass {
  if (
    error instanceof ConsentMissingError ||
    error instanceof RedactionBlockedError ||
    error instanceof QuotaExceededError ||
    error instanceof SpendLimitReachedError
  ) {
    return 'pre-billing';
  }
  if (error instanceof UnavailableError) {
    return PRE_BILLING_REASONS.some((pattern) => pattern.test(error.reason))
      ? 'pre-billing'
      : 'maybe-billed';
  }
  // An abort in flight, a bug in an adapter, anything unrecognised: the call may
  // have reached the provider, so the reservation stays at its bound.
  return 'maybe-billed';
}

/** Duck-typed so a routing provider reports the model of the adapter it will use. */
interface ModelResolver {
  configFor?: (provider: AiProviderName) => AiProviderConfig | null;
}

function modelIdFor(inner: AiProvider, request: AiRequest): string {
  const resolver = inner as AiProvider & ModelResolver;
  return resolver.configFor?.(request.provider)?.modelId ?? inner.config.modelId;
}

export class SpendGuardProvider implements AiProvider {
  constructor(private readonly options: SpendGuardOptions) {}

  get config(): AiProviderConfig {
    return this.options.inner.config;
  }

  configFor(provider: AiProviderName): AiProviderConfig | null {
    const resolver = this.options.inner as AiProvider & ModelResolver;
    return resolver.configFor?.(provider) ?? null;
  }

  async send(
    request: AiRequest,
    promptText: string,
    signal?: AbortSignal,
  ): Promise<NormalizedAiResponse> {
    const { inner, ledger, estimator, scope } = this.options;
    // A cancelled run reserves nothing and calls nothing.
    throwIfCancelled(signal);
    const modelId = modelIdFor(inner, request);
    const bound = estimator.boundMicroUsd(request, modelId);
    // The ledger trusts the amount it is given: a bound that is not a safe positive
    // integer would reserve nothing (or corrupt the counter), so it is refused
    // before anything is reserved or sent.
    if (!Number.isSafeInteger(bound) || bound <= 0) {
      throw new UnpricedRequestError('the reservation bound is not a positive whole number');
    }
    const reservation = await ledger.reserve({
      amountMicroUsd: bound,
      scope,
      label: `${request.provider}:${request.sequence}`,
    });
    this.options.onEvent?.({ type: 'reserved', reservation });

    let response: NormalizedAiResponse;
    try {
      response = await inner.send(request, promptText, signal);
    } catch (error) {
      await this.settleFailure(reservation, error);
      throw error;
    }
    await this.settleSuccess(reservation, request, response);
    return response;
  }

  private async settleFailure(reservation: SpendReservation, error: unknown): Promise<void> {
    if (classifyProviderFailure(error) === 'pre-billing') {
      await this.guarded(reservation, async () => {
        await this.options.ledger.release(reservation);
        this.options.onEvent?.({
          type: 'released',
          reservation,
          reason: error instanceof Error ? error.name : 'error',
        });
      });
      return;
    }
    await this.guarded(reservation, async () => {
      const settlement = await this.options.ledger.settle(reservation, reservation.amountMicroUsd);
      this.options.onEvent?.({
        type: 'settled',
        reservation,
        actualMicroUsd: reservation.amountMicroUsd,
        atBound: true,
        boundViolation: settlement.boundViolation,
      });
    });
  }

  private async settleSuccess(
    reservation: SpendReservation,
    request: AiRequest,
    response: NormalizedAiResponse,
  ): Promise<void> {
    // An estimator that cannot read the response (or reads nonsense) settles at the bound: the call
    // happened and was paid for, so the answer is returned and the money stays
    // reserved rather than the answer being thrown away.
    let actual: number;
    let atBound = false;
    try {
      actual = this.options.estimator.actualMicroUsd(request, response);
      // A cost that is not a non-negative whole number would corrupt the ledger
      // (a negative one is a credit): it is as unreadable as a thrown error.
      if (!Number.isSafeInteger(actual) || actual < 0) {
        throw new RangeError(`the estimator returned an unusable cost: ${String(actual)}`);
      }
    } catch (error) {
      this.options.onEvent?.({ type: 'actual-unreadable', reservation, error });
      actual = reservation.amountMicroUsd;
      atBound = true;
    }
    await this.guarded(reservation, async () => {
      const settlement = await this.options.ledger.settle(reservation, actual);
      this.options.onEvent?.({
        type: 'settled',
        reservation,
        actualMicroUsd: actual,
        atBound,
        boundViolation: settlement.boundViolation,
      });
    });
  }

  /**
   * A failing ledger must not turn a paid answer into an error, and must not
   * hide: the reservation stays committed at its bound (the conservative side),
   * and the failure is reported to the observer.
   */
  private async guarded(reservation: SpendReservation, action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.options.onEvent?.({ type: 'settle-failed', reservation, error });
    }
  }
}

export function withSpendGuard(options: SpendGuardOptions): SpendGuardProvider {
  return new SpendGuardProvider(options);
}

/** Refuses every reservation: the ledger of a deployment whose budgets are not wired yet. */
export class FailClosedSpendLedger implements SpendLedger {
  async reserve(): Promise<never> {
    throw new SpendLimitReachedError('ledger-unavailable', 'no spend ledger is configured');
  }

  async settle(): Promise<SpendSettlement> {
    return { boundViolation: false };
  }

  async release(): Promise<void> {
    // Nothing was ever reserved.
  }
}
