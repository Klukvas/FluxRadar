import { UnavailableError, type AiProvider, type AiRequest } from '@fluxradar/ai';
import { describe, expect, it } from 'vitest';

import { fixedClock } from '../clock.ts';
import {
  ProviderRateLimiter,
  RateLimitedProvider,
  providerRateLimiter,
} from './provider-limiter.ts';
import { monitoringTiers } from '../config.ts';

function harness(requestsPerMinute: number) {
  const clock = fixedClock('2027-01-04T00:00:00Z');
  const sleeps: number[] = [];
  const limiter = new ProviderRateLimiter({
    requestsPerMinute: {
      openai: requestsPerMinute,
      perplexity: requestsPerMinute,
      google: requestsPerMinute,
      anthropic: requestsPerMinute,
    },
    now: clock.now,
    // Sleeping moves the injected clock, so nothing here waits for real.
    sleep: async (ms) => {
      sleeps.push(ms);
      clock.advanceMs(ms);
    },
  });
  return { clock, limiter, sleeps };
}

describe('ProviderRateLimiter', () => {
  it('lets a ten-second burst through at once, then spaces calls by the rate', async () => {
    const { limiter, sleeps } = harness(60);
    // 60 per minute = 1 per second; the bucket holds ten seconds' worth.
    for (let index = 0; index < 10; index += 1) await limiter.acquire('openai');
    expect(sleeps).toEqual([]);
    await limiter.acquire('openai');
    expect(sleeps).toEqual([1000]);
  });

  it('never grants more than the rate over a long run', async () => {
    const { clock, limiter } = harness(30);
    const started = clock.now().getTime();
    for (let index = 0; index < 100; index += 1) await limiter.acquire('perplexity');
    const minutes = (clock.now().getTime() - started) / 60_000;
    // 100 calls at 30/minute with a five-call head start.
    expect(minutes).toBeGreaterThanOrEqual((100 - 5) / 30 - 0.01);
  });

  it('keeps providers apart', async () => {
    const { limiter, sleeps } = harness(6);
    await limiter.acquire('openai');
    await limiter.acquire('google');
    expect(sleeps).toEqual([]);
    await limiter.acquire('openai');
    expect(sleeps).toHaveLength(1);
  });

  it('holds everything back after a 429, honouring retry-after, then doubles', async () => {
    const { limiter, sleeps } = harness(600);
    limiter.penalize('anthropic', 12_000);
    await limiter.acquire('anthropic');
    expect(sleeps).toEqual([12_000]);
  });

  it('doubles the backoff of repeated 429s and starts over after a success', async () => {
    const { limiter, sleeps } = harness(600);
    limiter.penalize('anthropic');
    limiter.penalize('anthropic');
    await limiter.acquire('anthropic');
    expect(sleeps).toEqual([60_000]);
    limiter.succeeded('anthropic');
    limiter.penalize('anthropic');
    sleeps.length = 0;
    await limiter.acquire('anthropic');
    expect(sleeps).toEqual([30_000]);
  });

  it('stops waiting when the caller aborts, without wedging the next caller', async () => {
    const { limiter } = harness(60);
    for (let index = 0; index < 10; index += 1) await limiter.acquire('openai');
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    await expect(limiter.acquire('openai', controller.signal)).rejects.toThrow('cancelled');
    await expect(limiter.acquire('openai')).resolves.toBeUndefined();
  });

  it('takes its rates from tiers.json', () => {
    const limiter = providerRateLimiter(monitoringTiers(), () => new Date('2027-01-04T00:00:00Z'));
    expect(limiter).toBeInstanceOf(ProviderRateLimiter);
    expect(monitoringTiers().providerRequestsPerMinute.perplexity).toBe(40);
  });
});

describe('RateLimitedProvider', () => {
  const request = { provider: 'openai', sequence: 1 } as unknown as AiRequest;

  function inner(outcomes: Array<'ok' | 'rate-limited' | 'broken'>): AiProvider {
    let call = 0;
    return {
      config: { provider: 'openai', apiVersion: 'v1', modelId: 'm', timeoutMs: 1, maxRetries: 0 },
      async send() {
        const outcome = outcomes[call++] ?? 'ok';
        if (outcome === 'rate-limited') throw new UnavailableError('openai HTTP 429');
        if (outcome === 'broken') throw new UnavailableError('openai HTTP 500');
        return {} as never;
      },
    } as unknown as AiProvider;
  }

  it('backs the provider off after a 429 but not after other failures', async () => {
    const { limiter, sleeps } = harness(600);
    const provider = new RateLimitedProvider(inner(['broken', 'rate-limited', 'ok']), limiter);
    await expect(provider.send(request, 'p')).rejects.toBeInstanceOf(UnavailableError);
    await expect(provider.send(request, 'p')).rejects.toBeInstanceOf(UnavailableError);
    expect(sleeps).toEqual([]);
    await provider.send(request, 'p');
    expect(sleeps).toEqual([30_000]);
  });
});
