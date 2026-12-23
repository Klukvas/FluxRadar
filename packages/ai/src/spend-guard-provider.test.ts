import { describe, expect, it } from 'vitest';

import { QuotaExceededError, UnavailableError } from './errors.js';
import { httpFailure } from './provider-support.js';
import {
  SpendLimitReachedError,
  UnpricedRequestError,
  classifyProviderFailure,
  isProviderRejection,
  withSpendGuard,
  type SpendEstimator,
  type SpendGuardEvent,
  type SpendLedger,
  type SpendReservation,
  type SpendReservationRequest,
  type SpendScope,
} from './spend-guard-provider.js';
import { makeRequest, makeResponse } from './testing/harness.js';
import { InMemorySpendLedger } from './testing/in-memory-spend-ledger.js';
import type { AiProvider, NormalizedAiResponse } from './types.js';

const SCOPE: SpendScope = { kind: 'weekly-runs', accountId: 'acc-1' };

class RecordingLedger implements SpendLedger {
  committed = 0;
  readonly calls: string[] = [];
  cap = 1_000_000;
  boundViolation = false;
  failSettle = false;

  async reserve(request: SpendReservationRequest): Promise<SpendReservation> {
    this.calls.push(`reserve:${request.amountMicroUsd}`);
    if (this.committed + request.amountMicroUsd > this.cap) {
      throw new SpendLimitReachedError('budget', 'cap');
    }
    this.committed += request.amountMicroUsd;
    return {
      id: `r${this.calls.length}`,
      amountMicroUsd: request.amountMicroUsd,
      scope: request.scope,
    };
  }

  async settle(
    reservation: SpendReservation,
    actual: number,
  ): Promise<{ boundViolation: boolean }> {
    this.calls.push(`settle:${actual}`);
    if (this.failSettle) throw new Error('db down');
    this.committed += actual - reservation.amountMicroUsd;
    return { boundViolation: this.boundViolation || actual > reservation.amountMicroUsd };
  }

  async release(reservation: SpendReservation): Promise<void> {
    this.calls.push(`release:${reservation.amountMicroUsd}`);
    this.committed -= reservation.amountMicroUsd;
  }
}

function estimator(bound: number, actual: number): SpendEstimator {
  return { boundMicroUsd: () => bound, actualMicroUsd: () => actual };
}

function innerProvider(
  behaviour: () => Promise<NormalizedAiResponse>,
): AiProvider & { sent: number } {
  const provider = {
    sent: 0,
    config: {
      provider: 'openai',
      apiVersion: 'v1',
      modelId: 'gpt-6-luna',
      timeoutMs: 1000,
      maxRetries: 1,
    },
    async send(): Promise<NormalizedAiResponse> {
      provider.sent += 1;
      return behaviour();
    },
  } satisfies AiProvider & { sent: number };
  return provider as AiProvider & { sent: number };
}

function guarded(
  inner: AiProvider,
  ledger: SpendLedger,
  bound = 10_000,
  actual = 4_000,
  events: SpendGuardEvent[] = [],
) {
  return withSpendGuard({
    inner,
    ledger,
    estimator: estimator(bound, actual),
    scope: SCOPE,
    onEvent: (event) => events.push(event),
  });
}

describe('SpendGuardProvider', () => {
  it('reserves the bound before the call and settles to the actual cost', async () => {
    const ledger = new RecordingLedger();
    const inner = innerProvider(async () => makeResponse());
    const response = await guarded(inner, ledger).send(makeRequest(), 'prompt');
    expect(response.rawText).not.toBe('');
    expect(ledger.calls).toEqual(['reserve:10000', 'settle:4000']);
    expect(ledger.committed).toBe(4_000);
  });

  it('does not call the provider when the reservation does not fit', async () => {
    const ledger = new RecordingLedger();
    ledger.cap = 5_000;
    const inner = innerProvider(async () => makeResponse());
    await expect(guarded(inner, ledger).send(makeRequest(), 'prompt')).rejects.toBeInstanceOf(
      SpendLimitReachedError,
    );
    expect(inner.sent).toBe(0);
    expect(ledger.committed).toBe(0);
  });

  it('is an unavailable provider to the pipeline when the limit is reached', () => {
    expect(new SpendLimitReachedError('budget', 'x')).toBeInstanceOf(UnavailableError);
  });

  it('never reserves for a run that was already cancelled', async () => {
    const ledger = new RecordingLedger();
    const inner = innerProvider(async () => makeResponse());
    const controller = new AbortController();
    controller.abort();
    await expect(
      guarded(inner, ledger).send(makeRequest(), 'prompt', controller.signal),
    ).rejects.toBeDefined();
    expect(ledger.calls).toEqual([]);
    expect(inner.sent).toBe(0);
  });

  describe('failures', () => {
    it.each([
      ['a request the provider rejected as invalid', httpFailure('OpenAI', 400)],
      ['a 429', httpFailure('OpenAI', 429)],
      ['a missing API key', new UnavailableError('OpenAI API key is not configured')],
    ])('releases the reservation for %s', async (_label, error) => {
      const ledger = new RecordingLedger();
      const inner = innerProvider(async () => {
        throw error;
      });
      await expect(guarded(inner, ledger).send(makeRequest(), 'p')).rejects.toBe(error);
      expect(ledger.calls).toEqual(['reserve:10000', 'release:10000']);
      expect(ledger.committed).toBe(0);
    });

    it.each([
      ['a timeout', new UnavailableError('OpenAI request timed out')],
      ['a network failure', new UnavailableError('OpenAI network request failed')],
      ['a 5xx', httpFailure('OpenAI', 503)],
      ['a 408', httpFailure('OpenAI', 408)],
      ['an unreadable body', new UnavailableError('OpenAI returned no readable body')],
      ['an abort in flight', Object.assign(new Error('aborted'), { name: 'AbortError' })],
      ['an unknown error', new Error('boom')],
    ])('settles at the reserved bound for %s', async (_label, error) => {
      const ledger = new RecordingLedger();
      const inner = innerProvider(async () => {
        throw error;
      });
      await expect(guarded(inner, ledger).send(makeRequest(), 'p')).rejects.toBe(error);
      expect(ledger.calls).toEqual(['reserve:10000', 'settle:10000']);
      expect(ledger.committed).toBe(10_000);
    });
  });

  describe('bound violation', () => {
    it('settles the actual cost and reports the violation', async () => {
      const ledger = new RecordingLedger();
      const events: SpendGuardEvent[] = [];
      const inner = innerProvider(async () => makeResponse());
      await guarded(inner, ledger, 10_000, 12_500, events).send(makeRequest(), 'p');
      expect(ledger.calls).toEqual(['reserve:10000', 'settle:12500']);
      expect(events.find((event) => event.type === 'settled')).toMatchObject({
        actualMicroUsd: 12_500,
        boundViolation: true,
      });
      expect(ledger.committed).toBe(12_500);
    });

    it('stops the next call when a real ledger blocks after a violation', async () => {
      const ledger = new InMemorySpendLedger(1_000_000);
      const inner = innerProvider(async () => makeResponse());
      const guard = guarded(inner, ledger, 10_000, 12_500);
      await guard.send(makeRequest(), 'p');
      await expect(guard.send(makeRequest(), 'p')).rejects.toMatchObject({ limit: 'blocked' });
      expect(inner.sent).toBe(1);
    });
  });

  describe('ledger failures', () => {
    it('keeps the paid answer and reports a failed settlement', async () => {
      const ledger = new RecordingLedger();
      ledger.failSettle = true;
      const events: SpendGuardEvent[] = [];
      const inner = innerProvider(async () => makeResponse());
      const response = await guarded(inner, ledger, 10_000, 4_000, events).send(makeRequest(), 'p');
      expect(response.rawText).not.toBe('');
      expect(events.map((event) => event.type)).toEqual(['reserved', 'settle-failed']);
      // The reservation stays committed at its bound: the conservative side.
      expect(ledger.committed).toBe(10_000);
    });

    it('settles at the bound when the actual cost cannot be read', async () => {
      const ledger = new RecordingLedger();
      const events: SpendGuardEvent[] = [];
      const inner = innerProvider(async () => makeResponse());
      const broken: SpendEstimator = {
        boundMicroUsd: () => 10_000,
        actualMicroUsd: () => {
          throw new Error('no usage');
        },
      };
      await withSpendGuard({
        inner,
        ledger,
        estimator: broken,
        scope: SCOPE,
        onEvent: (event) => events.push(event),
      }).send(makeRequest(), 'p');
      expect(ledger.calls).toEqual(['reserve:10000', 'settle:10000']);
      expect(events.map((event) => event.type)).toContain('actual-unreadable');
    });

    it.each([
      ['a negative cost', -5],
      ['a fractional cost', 1.5],
      ['NaN', Number.NaN],
      ['an unsafe integer', Number.MAX_SAFE_INTEGER + 2],
    ])('settles at the bound when the estimator returns %s', async (_label, nonsense) => {
      const ledger = new RecordingLedger();
      const events: SpendGuardEvent[] = [];
      const inner = innerProvider(async () => makeResponse());
      await guarded(inner, ledger, 10_000, nonsense, events).send(makeRequest(), 'p');
      expect(ledger.calls).toEqual(['reserve:10000', 'settle:10000']);
      expect(ledger.committed).toBe(10_000);
      expect(events.map((event) => event.type)).toContain('actual-unreadable');
    });

    it.each([
      ['zero', 0],
      ['negative', -5],
      ['fractional', 12.5],
      ['NaN', Number.NaN],
      ['infinite', Number.POSITIVE_INFINITY],
      ['past the safe integers', Number.MAX_SAFE_INTEGER + 1],
    ])(
      'refuses a %s reservation bound before reserving or sending anything',
      async (_label, bound) => {
        const ledger = new RecordingLedger();
        const inner = innerProvider(async () => makeResponse());
        await expect(
          withSpendGuard({
            inner,
            ledger,
            estimator: estimator(bound, 0),
            scope: SCOPE,
          }).send(makeRequest(), 'p'),
        ).rejects.toBeInstanceOf(UnpricedRequestError);
        expect(ledger.calls).toEqual([]);
        expect(inner.sent).toBe(0);
      },
    );

    it('refuses an unpriced request before reserving anything', async () => {
      const ledger = new RecordingLedger();
      const inner = innerProvider(async () => makeResponse());
      const unpriced: SpendEstimator = {
        boundMicroUsd: () => {
          throw new UnpricedRequestError('no price for model');
        },
        actualMicroUsd: () => 0,
      };
      await expect(
        withSpendGuard({ inner, ledger, estimator: unpriced, scope: SCOPE }).send(
          makeRequest(),
          'p',
        ),
      ).rejects.toBeInstanceOf(UnpricedRequestError);
      expect(ledger.calls).toEqual([]);
    });
  });

  it('asks a routing provider for the model of the adapter the request will use', async () => {
    const seen: string[] = [];
    const inner = {
      config: {
        provider: 'anthropic',
        apiVersion: 'v1',
        modelId: 'claude-sonnet-5',
        timeoutMs: 1,
        maxRetries: 1,
      },
      configFor: (provider: string) =>
        provider === 'openai'
          ? {
              provider: 'openai',
              apiVersion: 'v1',
              modelId: 'gpt-6-luna',
              timeoutMs: 1,
              maxRetries: 1,
            }
          : null,
      send: async () => makeResponse(),
    } as unknown as AiProvider;
    await withSpendGuard({
      inner,
      ledger: new RecordingLedger(),
      estimator: {
        boundMicroUsd: (_request, modelId) => {
          seen.push(modelId);
          return 1;
        },
        actualMicroUsd: () => 1,
      },
      scope: SCOPE,
    }).send(makeRequest({ provider: 'openai' }), 'p');
    expect(seen).toEqual(['gpt-6-luna']);
  });
});

describe('classifyProviderFailure', () => {
  it('treats pre-pipeline refusals as pre-billing', () => {
    expect(classifyProviderFailure(new QuotaExceededError('k', 1))).toBe('pre-billing');
    expect(classifyProviderFailure(new SpendLimitReachedError('budget', 'x'))).toBe('pre-billing');
  });

  // The classification reads the reasons the shared adapters give. If an adapter
  // changes its wording this test is what notices, instead of money being
  // released for a request that was billed.
  it('agrees with the reasons httpFailure produces', () => {
    expect(classifyProviderFailure(httpFailure('Google', 400))).toBe('pre-billing');
    expect(classifyProviderFailure(httpFailure('Google', 404))).toBe('pre-billing');
    expect(classifyProviderFailure(httpFailure('Google', 429))).toBe('pre-billing');
    expect(classifyProviderFailure(httpFailure('Google', 500))).toBe('maybe-billed');
    expect(classifyProviderFailure(httpFailure('Google', 502))).toBe('maybe-billed');
    expect(classifyProviderFailure(httpFailure('Google', 408))).toBe('maybe-billed');
  });
});

describe('isProviderRejection', () => {
  // The monitoring engines never retry a request the provider refused as invalid;
  // they read it with this, so it must follow the wording httpFailure gives.
  it('is true for a 4xx the provider refused as invalid and false for a request that can succeed again', () => {
    for (const status of [400, 401, 404, 422]) {
      expect(isProviderRejection(httpFailure('Google', status).reason)).toBe(true);
    }
    for (const status of [408, 429, 500, 502]) {
      expect(isProviderRejection(httpFailure('Google', status).reason)).toBe(false);
    }
  });

  it('does not match a reason that only mentions a rejection', () => {
    expect(isProviderRejection('the provider rejected the request and then timed out')).toBe(false);
  });
});
