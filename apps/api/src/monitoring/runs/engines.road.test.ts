// What sendThroughRoad throws when the lease is lost mid-call, with a ledger that
// needs no database. The DB suite proves the same rows against PostgreSQL; this file
// pins the rule that decides which error the caller sees.

import {
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  UnavailableError,
  monitoringAiConsent,
  type AiProvider,
  type SpendLedger,
  type SpendReservation,
} from '@fluxradar/ai';
import { describe, expect, it } from 'vitest';

import { fixedClock } from '../clock.ts';
import { DEFAULT_MONITORING_MODELS } from '../config.ts';
import { createSpendEstimator } from '../costs/request-bound.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import { buildEngineRequest, ENGINE_MODEL_KEY, ENGINE_PROVIDER } from './engine-requests.ts';
import { CancelledAfterReservationError, sendThroughRoad } from './engines.ts';

const RUN_ID = 'run-1';
const clock = fixedClock('2027-01-12T10:00:00Z');

function ledgerOf(onRelease: () => void = () => undefined): SpendLedger {
  return {
    reserve: (request) =>
      Promise.resolve<SpendReservation>({
        id: 'reservation-1',
        amountMicroUsd: request.amountMicroUsd,
        scope: request.scope,
      }),
    settle: () => Promise.resolve({ boundViolation: false }),
    release: () => {
      onRelease();
      return Promise.resolve();
    },
  };
}

function roadFor(lease: AbortController, fail: () => never, ledger: SpendLedger): Promise<unknown> {
  const consent = monitoringAiConsent(RUN_ID, {
    providers: ['openai', 'perplexity', 'google', 'anthropic'],
    noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  });
  const modelId = DEFAULT_MONITORING_MODELS[ENGINE_MODEL_KEY.chatgpt];
  const inner: AiProvider = {
    config: {
      provider: ENGINE_PROVIDER.chatgpt,
      apiVersion: 'v1',
      modelId,
      timeoutMs: 1000,
      maxRetries: 1,
    },
    send: () => {
      lease.abort(new Error('lease lost'));
      return fail();
    },
  };
  const request = buildEngineRequest('chatgpt', {
    runId: RUN_ID,
    questionId: 'q1',
    text: 'Which dentist in Lviv is best for braces?',
    language: 'en',
    attempt: 1,
    sequence: 1,
  });
  return sendThroughRoad(
    {
      ledger,
      estimator: createSpendEstimator(),
      limiter: providerRateLimiter(
        {
          providerRequestsPerMinute: {
            openai: 600_000,
            perplexity: 600_000,
            google: 600_000,
            anthropic: 600_000,
          },
        },
        clock.now,
      ),
    },
    request,
    inner,
    { cadence: 'weekly', runId: RUN_ID, consent, signal: lease.signal },
  ).catch((error: unknown) => error);
}

describe('sendThroughRoad when the lease is lost mid-call', () => {
  it('returns the raw cancellation for a reservation the guard already released (a 429)', async () => {
    let releases = 0;
    const outcome = await roadFor(
      new AbortController(),
      () => {
        throw new UnavailableError('Provider HTTP 429');
      },
      ledgerOf(() => {
        releases += 1;
      }),
    );
    // Nothing was billed, so the caller must give the slot back: the raw error, not
    // the "committed" one that makes it keep the slot at $0.
    expect(releases).toBe(1);
    expect(outcome).not.toBeInstanceOf(CancelledAfterReservationError);
  });

  it('keeps the committed bound for a reservation that may have been billed (a 503)', async () => {
    const outcome = await roadFor(
      new AbortController(),
      () => {
        throw new UnavailableError('Provider HTTP 503');
      },
      ledgerOf(),
    );
    expect(outcome).toBeInstanceOf(CancelledAfterReservationError);
    expect((outcome as CancelledAfterReservationError).costMicroUsd).toBeGreaterThan(0);
  });
});
