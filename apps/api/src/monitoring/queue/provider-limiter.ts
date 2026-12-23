// Requests per minute, per provider, per process.
//
// A token bucket for each provider with the rate from tiers.json: monitoring
// work arrives in bursts (a Monday-morning slot, a re-ask after a flip) and the
// providers answer a burst with 429s that cost a retry and, on some, a penalty.
// A 429 that does arrive blocks that provider for a backoff (the provider's
// `retry-after` when the error carries one, doubling otherwise) so the next
// request does not walk straight into it again.
//
// Time and sleeping are injected: nothing here reads the wall clock.

import {
  UnavailableError,
  type AiProvider,
  type AiProviderConfig,
  type AiProviderName,
  type AiRequest,
  type NormalizedAiResponse,
} from '@fluxradar/ai';

import type { MonitoringTiersConfig } from '../config.ts';

export type LimiterProvider = keyof MonitoringTiersConfig['providerRequestsPerMinute'];

const MINUTE_MS = 60_000;
/** The bucket holds ten seconds of requests: enough for a burst, not for a stampede. */
const BURST_SECONDS = 10;
const FIRST_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 5 * 60_000;

export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export const realSleep: Sleep = (ms, signal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

interface Bucket {
  readonly capacity: number;
  readonly refillPerMs: number;
  tokens: number;
  refilledAt: number;
  blockedUntil: number;
  backoffMs: number;
  /** Waiters take their turn in arrival order. */
  tail: Promise<void>;
}

export interface ProviderRateLimiterOptions {
  readonly requestsPerMinute: Readonly<Record<LimiterProvider, number>>;
  readonly now: () => Date;
  readonly sleep?: Sleep;
}

export class ProviderRateLimiter {
  private readonly buckets = new Map<LimiterProvider, Bucket>();
  private readonly sleep: Sleep;
  private readonly options: ProviderRateLimiterOptions;

  constructor(options: ProviderRateLimiterOptions) {
    this.options = options;
    this.sleep = options.sleep ?? realSleep;
  }

  /** Resolves when the provider may be called; rejects if `signal` aborts first. */
  acquire(provider: LimiterProvider, signal?: AbortSignal): Promise<void> {
    const bucket = this.bucketFor(provider);
    const turn = bucket.tail.then(() => this.take(bucket, signal));
    // A cancelled waiter must not wedge the ones behind it.
    bucket.tail = turn.catch(() => undefined);
    return turn;
  }

  /** A 429 came back: nothing goes out to this provider until the backoff is over. */
  penalize(provider: LimiterProvider, retryAfterMs?: number): void {
    const bucket = this.bucketFor(provider);
    const wait =
      retryAfterMs !== undefined && retryAfterMs > 0
        ? Math.min(retryAfterMs, MAX_BACKOFF_MS)
        : bucket.backoffMs === 0
          ? FIRST_BACKOFF_MS
          : Math.min(bucket.backoffMs * 2, MAX_BACKOFF_MS);
    bucket.backoffMs = wait;
    bucket.blockedUntil = Math.max(bucket.blockedUntil, this.options.now().getTime() + wait);
  }

  /** A call went through without a 429: the next one starts from the short backoff again. */
  succeeded(provider: LimiterProvider): void {
    this.bucketFor(provider).backoffMs = 0;
  }

  private bucketFor(provider: LimiterProvider): Bucket {
    const existing = this.buckets.get(provider);
    if (existing !== undefined) return existing;
    const perMinute = this.options.requestsPerMinute[provider];
    const capacity = Math.max(1, Math.ceil((perMinute * BURST_SECONDS) / 60));
    const bucket: Bucket = {
      capacity,
      refillPerMs: perMinute / MINUTE_MS,
      tokens: capacity,
      refilledAt: this.options.now().getTime(),
      blockedUntil: 0,
      backoffMs: 0,
      tail: Promise.resolve(),
    };
    this.buckets.set(provider, bucket);
    return bucket;
  }

  private async take(bucket: Bucket, signal?: AbortSignal): Promise<void> {
    for (;;) {
      if (signal?.aborted) throw signal.reason ?? new Error('aborted');
      const nowMs = this.options.now().getTime();
      bucket.tokens = Math.min(
        bucket.capacity,
        bucket.tokens + (nowMs - bucket.refilledAt) * bucket.refillPerMs,
      );
      bucket.refilledAt = nowMs;
      if (bucket.blockedUntil > nowMs) {
        await this.sleep(bucket.blockedUntil - nowMs, signal);
        continue;
      }
      if (bucket.tokens >= 1) {
        bucket.tokens -= 1;
        return;
      }
      await this.sleep(Math.ceil((1 - bucket.tokens) / bucket.refillPerMs), signal);
    }
  }
}

export function providerRateLimiter(
  tiers: Pick<MonitoringTiersConfig, 'providerRequestsPerMinute'>,
  now: () => Date,
  sleep?: Sleep,
): ProviderRateLimiter {
  return new ProviderRateLimiter({
    requestsPerMinute: tiers.providerRequestsPerMinute,
    now,
    ...(sleep === undefined ? {} : { sleep }),
  });
}

const LIMITER_PROVIDER: Readonly<Record<AiProviderName, LimiterProvider>> = {
  openai: 'openai',
  perplexity: 'perplexity',
  google: 'google',
  anthropic: 'anthropic',
};

function isRateLimited(error: unknown): boolean {
  return error instanceof UnavailableError && /\bHTTP 429$/.test(error.reason);
}

function retryAfterOf(error: unknown): number | undefined {
  const value = (error as { retryAfterMs?: unknown } | null)?.retryAfterMs;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** An AiProvider that waits its turn before every call and backs off after a 429. */
export class RateLimitedProvider implements AiProvider {
  private readonly inner: AiProvider;
  private readonly limiter: ProviderRateLimiter;

  constructor(inner: AiProvider, limiter: ProviderRateLimiter) {
    this.inner = inner;
    this.limiter = limiter;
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

  async send(
    request: AiRequest,
    promptText: string,
    signal?: AbortSignal,
  ): Promise<NormalizedAiResponse> {
    const provider = LIMITER_PROVIDER[request.provider];
    await this.limiter.acquire(provider, signal);
    try {
      const response = await this.inner.send(request, promptText, signal);
      this.limiter.succeeded(provider);
      return response;
    } catch (error) {
      if (isRateLimited(error)) this.limiter.penalize(provider, retryAfterOf(error));
      throw error;
    }
  }
}
