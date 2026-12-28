// The additive seam a free snapshot uses: its own budget, no cache, no run row.

import {
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  monitoringAiConsent,
  type SpendLedger,
  type SpendReservation,
  type SpendScope,
} from '@fluxradar/ai';
import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { createVisibilityEngines } from '../ai-factory.ts';
import { fixedClock } from '../clock.ts';
import { DEFAULT_MONITORING_MODELS, monitoringTiers } from '../config.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import { answerHash } from './answer-json.ts';
import { buildEngineRequest } from './engine-requests.ts';
import { GeminiSearchRefusedError, type EngineAskInput } from './engines.ts';

const clock = fixedClock('2027-01-12T10:00:00Z');
const TEXT = 'Smile Clinic and others are listed at https://directory.example.org/dentists';

const consent = monitoringAiConsent('snapshot:1', {
  providers: ['openai', 'perplexity', 'google'],
  noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
})!;

const askInput: EngineAskInput = {
  runId: 'snapshot:1',
  cadence: 'weekly',
  periodKey: 'snapshot',
  questionId: 'snapshot:1:0',
  text: 'Which dentist in Lviv is best for braces?',
  language: 'en',
  attempt: 1,
  sequence: 1,
  consent,
  signal: new AbortController().signal,
  subject: { name: 'Smile Clinic', domain: 'https://smile.example' },
};

function harness(overrides: { askToSearch?: boolean } = {}) {
  const scopes: SpendScope[] = [];
  const touched: string[] = [];
  const prisma = new Proxy(
    {},
    {
      get: (_target, model) => {
        touched.push(String(model));
        throw new Error(`no database in this test (${String(model)})`);
      },
    },
  ) as PrismaClient;
  const ledger: SpendLedger = {
    reserve: (request) => {
      scopes.push(request.scope);
      return Promise.resolve<SpendReservation>({
        id: 'reservation',
        amountMicroUsd: request.amountMicroUsd,
        scope: request.scope,
      });
    },
    settle: () => Promise.resolve({ boundViolation: false }),
    release: () => Promise.resolve(),
  };
  const engines = createVisibilityEngines({
    prisma,
    mode: 'fake',
    models: DEFAULT_MONITORING_MODELS,
    limiter: providerRateLimiter(monitoringTiers(), clock.now),
    ledger,
    ...(overrides.askToSearch === true
      ? {
          requestFor: (engine, input) => ({
            ...buildEngineRequest(engine, input),
            webSearch: true as const,
          }),
        }
      : {}),
  });
  return { engines, scopes, touched };
}

const extraction = {
  accountId: 'account',
  runId: 'snapshot:1',
  answerHash: answerHash(TEXT),
  text: TEXT,
  signal: new AbortController().signal,
};

describe('the snapshot seam of the engines', () => {
  it('draws an ask on the given scope, and on the run budget without one', async () => {
    const { engines, scopes, touched } = harness();

    await engines.ask('chatgpt', { ...askInput, scope: { kind: 'snapshot' } });
    await engines.ask('chatgpt', askInput);

    expect(scopes).toEqual([{ kind: 'snapshot' }, { kind: 'weekly-runs', runId: 'snapshot:1' }]);
    expect(touched).toEqual([]);
  });

  it('extracts on the given scope and consent, with no cache and no run row', async () => {
    const { engines, scopes, touched } = harness();

    const result = await engines.extract({
      ...extraction,
      scope: { kind: 'snapshot' },
      cache: false,
      consent,
    });

    expect(result.fallback).toBe(false);
    expect(scopes).toEqual([{ kind: 'snapshot' }]);
    expect(touched).toEqual([]);
  });

  it('spends nothing on a scoped extraction that brings no consent', async () => {
    const { engines, scopes } = harness();

    const result = await engines.extract({
      ...extraction,
      scope: { kind: 'snapshot' },
      cache: false,
    });

    expect(result).toMatchObject({ fallback: true, costMicroUsd: 0 });
    expect(scopes).toEqual([]);
  });

  it('still refuses a Gemini request that asks to search', async () => {
    const { engines, scopes } = harness({ askToSearch: true });

    await expect(
      engines.ask('gemini', { ...askInput, scope: { kind: 'snapshot' } }),
    ).rejects.toBeInstanceOf(GeminiSearchRefusedError);
    expect(scopes).toEqual([]);
  });
});
