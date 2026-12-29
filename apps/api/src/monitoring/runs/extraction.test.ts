import type { PrismaClient } from '@prisma/client';
import {
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  UnavailableError,
  monitoringConsentScanId,
  type AiConsent,
  type AiProvider,
  type AiRequest,
  type NormalizedAiResponse,
  type SpendEstimator,
  type SpendLedger,
  type SpendReservation,
} from '@fluxradar/ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { providerRateLimiter } from '../queue/provider-limiter.ts';
import { monitoringTiers } from '../config.ts';
import { answerHash } from './answer-json.ts';
import { EXTRACTION_CAPS, buildExtractionRequest } from './engine-requests.ts';
import { createEngines, type ExtractionInput } from './engines.ts';
import { EXTRACTOR_VERSION, parseExtractionText } from './extraction.ts';

const consentForRun = vi.hoisted(() => vi.fn());
vi.mock('../consent.ts', () => ({ consentForRun }));

const CONSENT: AiConsent = {
  scanId: monitoringConsentScanId('run1'),
  providers: ['openai'],
  noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
};
const ANSWER_TEXT = 'Try DentCare (dentcare.test) or Dentalux. https://www.example-guide.test/x';
const INPUT: ExtractionInput = {
  accountId: 'acc1',
  runId: 'run1',
  answerHash: answerHash(ANSWER_TEXT),
  text: ANSWER_TEXT,
  signal: new AbortController().signal,
};

class MemoryLedger implements SpendLedger {
  reserved: number[] = [];
  settled: number[] = [];
  released = 0;
  async reserve(request: { amountMicroUsd: number; scope: SpendReservation['scope'] }) {
    this.reserved.push(request.amountMicroUsd);
    return { id: `r${this.reserved.length}`, ...request } as SpendReservation;
  }
  async settle(_reservation: SpendReservation, actual: number) {
    this.settled.push(actual);
    return { boundViolation: false };
  }
  async release() {
    this.released += 1;
  }
}

const ESTIMATOR: SpendEstimator = {
  boundMicroUsd: () => 650,
  actualMicroUsd: () => 200,
};

function response(rawText: string, finishReason: NormalizedAiResponse['finishReason'] = 'stop') {
  return {
    provider: 'openai',
    apiVersion: 'v1',
    modelId: 'gpt-6-luna',
    requestId: 'req',
    requestIdSource: 'provider',
    createdAt: '2026-01-01T00:00:00.000Z',
    rawText,
    citations: [],
    usage: { inputTokens: 500, outputTokens: 100, totalTokens: 600 },
    usageSource: 'provider',
    finishReason,
  } as NormalizedAiResponse;
}

interface Harness {
  readonly ledger: MemoryLedger;
  readonly sent: { request: AiRequest; prompt: string }[];
  readonly cache: Map<string, { extractorVersion: string; resultJson: string | null }>;
  readonly extract: (
    input?: ExtractionInput,
  ) => ReturnType<ReturnType<typeof createEngines>['extract']>;
}

function harness(reply: () => Promise<NormalizedAiResponse>): Harness {
  const ledger = new MemoryLedger();
  const sent: Harness['sent'] = [];
  const cache: Harness['cache'] = new Map();
  const provider = {
    config: {
      provider: 'openai',
      apiVersion: 'v1',
      modelId: 'gpt-6-luna',
      timeoutMs: 1000,
      maxRetries: 1,
    },
    async send(request: AiRequest, prompt: string) {
      sent.push({ request, prompt });
      return reply();
    },
  } as AiProvider;
  const prisma = {
    extractionCache: {
      findUnique: async ({
        where,
      }: {
        where: { accountId_answerHash: { accountId: string; answerHash: string } };
      }) =>
        cache.get(
          `${where.accountId_answerHash.accountId}:${where.accountId_answerHash.answerHash}`,
        ) ?? null,
      createMany: async ({
        data,
      }: {
        data: {
          accountId: string;
          answerHash: string;
          extractorVersion: string;
          resultJson: string;
        }[];
      }) => {
        for (const row of data) {
          cache.set(`${row.accountId}:${row.answerHash}`, {
            extractorVersion: row.extractorVersion,
            resultJson: row.resultJson,
          });
        }
        return { count: data.length };
      },
    },
    visibilityRun: {
      findUnique: async () => ({ accountId: 'acc1', cadence: 'weekly' }),
    },
  } as unknown as PrismaClient;
  const engines = createEngines({
    prisma,
    ledger,
    estimator: ESTIMATOR,
    limiter: providerRateLimiter(monitoringTiers(), () => new Date('2027-01-12T10:00:00Z')),
    providers: {
      forAnswer: async () => provider,
      forExtraction: async () => provider,
    },
  });
  return { ledger, sent, cache, extract: (input = INPUT) => engines.extract(input) };
}

beforeEach(() => {
  consentForRun.mockReset();
  consentForRun.mockResolvedValue(CONSENT);
});

describe('parseExtractionText', () => {
  it('reads the object, a fenced one, and tidies names and domains', () => {
    const text = JSON.stringify({
      businesses: [
        { name: ' DentCare ', domain: 'dentcare.test' },
        { name: 'dentcare', domain: null },
        { name: '', domain: null },
        { nope: true },
        { name: 'Dentalux' },
      ],
      sources: ['https://www.a.test/x', 'b.test', 'junk', 5],
    });
    const expected = {
      businesses: [
        { name: 'DentCare', domain: 'dentcare.test' },
        { name: 'Dentalux', domain: null },
      ],
      sourceDomains: ['a.test', 'b.test'],
    };
    expect(parseExtractionText(text)).toEqual(expected);
    expect(parseExtractionText('```json\n' + text + '\n```')).toEqual(expected);
  });

  it.each(['', 'not json', '[]', '"x"', '{"businesses":"x"}', 'null'])('rejects %j', (text) => {
    expect(parseExtractionText(text)).toBeNull();
  });
});

describe('extract', () => {
  it('asks once, bills what the guard settled, and caches the lists', async () => {
    const h = harness(async () =>
      response(
        JSON.stringify({
          businesses: [{ name: 'DentCare', domain: 'dentcare.test' }],
          sources: ['https://x.test/a'],
        }),
      ),
    );
    const result = await h.extract();
    expect(result).toEqual({
      businesses: [{ name: 'DentCare', domain: 'dentcare.test' }],
      sourceDomains: ['x.test'],
      fallback: false,
      costMicroUsd: 200,
    });
    expect(h.ledger.reserved).toEqual([650]);
    expect(h.ledger.settled).toEqual([200]);
    expect(h.cache.get(`acc1:${INPUT.answerHash}`)?.extractorVersion).toBe(EXTRACTOR_VERSION);
    // The second ask is a cache hit: free, and nothing is sent.
    const again = await h.extract();
    expect(again).toMatchObject({ fallback: false, costMicroUsd: 0 });
    expect(h.sent).toHaveLength(1);
  });

  it('falls back, still billed, when the reply is not the asked-for JSON, and does not cache it', async () => {
    const h = harness(async () => response('Sure! Here are the businesses: DentCare'));
    const result = await h.extract();
    expect(result).toEqual({
      businesses: [],
      sourceDomains: [],
      fallback: true,
      costMicroUsd: 200,
    });
    expect(h.cache.size).toBe(0);
  });

  it('falls back when the model refused or stopped early', async () => {
    for (const finishReason of ['safety', 'length'] as const) {
      const h = harness(async () => response('{"businesses":[],"sources":[]}', finishReason));
      expect(await h.extract()).toMatchObject({ fallback: true, costMicroUsd: 200 });
      expect(h.cache.size).toBe(0);
    }
  });

  it('falls back at no cost when the provider fails before billing', async () => {
    const h = harness(async () => {
      throw new UnavailableError('OpenAI HTTP 429');
    });
    expect(await h.extract()).toEqual({
      businesses: [],
      sourceDomains: [],
      fallback: true,
      costMicroUsd: 0,
    });
    expect(h.ledger.released).toBe(1);
  });

  it('keeps the bound as the cost when the provider fails after it may have billed', async () => {
    const h = harness(async () => {
      throw new UnavailableError('OpenAI HTTP 503');
    });
    expect(await h.extract()).toMatchObject({ fallback: true, costMicroUsd: 650 });
    expect(h.ledger.released).toBe(0);
  });

  it('spends nothing without a consent that covers OpenAI', async () => {
    for (const consent of [null, { ...CONSENT, providers: ['perplexity'] }]) {
      consentForRun.mockResolvedValueOnce(consent);
      const h = harness(async () => response('{}'));
      expect(await h.extract()).toMatchObject({ fallback: true, costMicroUsd: 0 });
      expect(h.sent).toHaveLength(0);
      expect(h.ledger.reserved).toEqual([]);
    }
  });

  it('sends only the answer text: no brand, no site, no account', async () => {
    const h = harness(async () => response('{"businesses":[],"sources":[]}'));
    await h.extract();
    const { request, prompt } = h.sent[0] ?? { request: null, prompt: '' };
    expect(request).toMatchObject({ provider: 'openai', brandFacts: [], pageTitles: [] });
    expect(prompt).toContain('dentcare.test');
    expect(prompt).not.toMatch(/acc1|run1|brand/i);
    expect(JSON.stringify(request)).not.toContain('acc1');
  });

  it('is bounded like the plan says: one small structured call', () => {
    const request = buildExtractionRequest(INPUT);
    expect(request.responseSchema).toBeDefined();
    expect(request.webSearch).toBeUndefined();
    expect(EXTRACTION_CAPS).toMatchObject({ maxInputTokens: 3000, maxOutputTokens: 500 });
  });
});
