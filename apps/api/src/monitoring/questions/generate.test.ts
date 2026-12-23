import { describe, expect, it, vi } from 'vitest';
import {
  FailClosedSpendLedger,
  UnavailableError,
  type AiProvider,
  type AiRequest,
  type NormalizedAiResponse,
  type SpendLedger,
  type SpendReservationRequest,
} from '@fluxradar/ai';

import { createSpendEstimator } from '../costs/request-bound.ts';
import {
  GENERATION_CAPS,
  buildGenerationRequest,
  parseGeneratedQuestions,
  runQuestionGeneration,
  type GenerationInput,
  type GenerationSite,
} from './generate.ts';

const SITE: GenerationSite = {
  industry: 'Dental clinic',
  region: 'Kyiv',
  offerings: 'implants, whitening',
  targetAudience: 'families',
  businessDescription: 'A family dental clinic. Contact: owner@example.com',
  language: 'uk',
};

const CONSENT = { providers: ['openai'], noticeVersion: 'monitoring-processing-notice-v1' };
const BUDGET = {
  accountId: 'acc-1',
  subscriptionId: 'sub-1',
  monitoredSiteId: 'site-1',
};

function input(overrides: Partial<GenerationInput> = {}): GenerationInput {
  return {
    site: SITE,
    count: 5,
    requestId: 'qgen-1',
    consent: CONSENT,
    budget: BUDGET,
    ...overrides,
  };
}

function response(rawText: string, finishReason: 'stop' | 'safety' = 'stop'): NormalizedAiResponse {
  return {
    provider: 'openai',
    apiVersion: 'v1',
    modelId: 'gpt-6-luna',
    requestId: 'resp-1',
    requestIdSource: 'provider',
    createdAt: '2027-01-20T10:00:00.000Z',
    rawText,
    citations: [],
    usage: { inputTokens: 400, outputTokens: 300, totalTokens: 700 },
    usageSource: 'provider',
    finishReason,
  };
}

function stubProvider(answer: NormalizedAiResponse | Error) {
  const sent: AiRequest[] = [];
  const prompts: string[] = [];
  const provider: AiProvider = {
    config: {
      provider: 'openai',
      apiVersion: 'v1',
      modelId: 'gpt-6-luna',
      timeoutMs: 1000,
      maxRetries: 1,
    },
    async send(request, promptText) {
      sent.push(request);
      prompts.push(promptText);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return { provider, sent, prompts };
}

function recordingLedger() {
  const reserved: SpendReservationRequest[] = [];
  const settled: number[] = [];
  const ledger: SpendLedger = {
    async reserve(request) {
      reserved.push(request);
      return {
        id: `r${reserved.length}`,
        amountMicroUsd: request.amountMicroUsd,
        scope: request.scope,
      };
    },
    async settle(_reservation, actual) {
      settled.push(actual);
      return { boundViolation: false };
    },
    async release() {},
  };
  return { ledger, reserved, settled };
}

const GOOD = JSON.stringify({
  questions: [
    'Яку стоматологічну клініку у Києві ви порадите?',
    'Скільки коштує імплант зуба?',
    'яку стоматологічну клініку у києві ви порадите',
    'Which clinic is best?',
    'Де подивитися https://example.com відгуки?',
    'Ок?',
    'Як обрати хорошого дитячого стоматолога?',
  ],
});

describe('buildGenerationRequest', () => {
  const request = buildGenerationRequest(SITE, 12, 'qgen-9');

  it('sends the business description and never the brand or the domain', () => {
    expect(request.brandFacts.join('\n')).toContain('industry: Dental clinic');
    expect(request.brandFacts.join('\n')).toContain('city or region: Kyiv');
    // The input type has no name and no domain, so the brief can only carry these five.
    expect(request.brandFacts.map((fact) => fact.split(':')[0])).toEqual([
      'industry',
      'city or region',
      'services',
      'audience',
      'description',
    ]);
  });

  it('runs recall-only under the generation caps with a strict JSON schema', () => {
    expect(request.webSearch).toBeUndefined();
    expect(request.caps).toEqual(GENERATION_CAPS);
    expect(request.responseSchema).toMatchObject({
      required: ['questions'],
      additionalProperties: false,
    });
    expect(request.scanId).toBe('mon:qgen-9');
    expect(request.question).toContain('12');
    expect(request.question).toContain('Ukrainian');
  });
});

describe('parseGeneratedQuestions', () => {
  it('keeps clean questions in the asked language, once each, in order', () => {
    expect(parseGeneratedQuestions(GOOD, 'uk', 10)).toEqual([
      'Яку стоматологічну клініку у Києві ви порадите?',
      'Скільки коштує імплант зуба?',
      'Як обрати хорошого дитячого стоматолога?',
    ]);
  });

  it('respects the limit and tolerates a fenced answer', () => {
    expect(parseGeneratedQuestions(`\`\`\`json\n${GOOD}\n\`\`\``, 'uk', 2)).toHaveLength(2);
  });

  it('drops text without letters and text with invisible characters', () => {
    const raw = JSON.stringify({
      questions: [
        '1234567 89 0?',
        'Яку клінікуу\u200B порадите у Києві?',
        'Яку клініку порадите у Києві?',
      ],
    });
    expect(parseGeneratedQuestions(raw, 'uk', 5)).toEqual(['Яку клініку порадите у Києві?']);
  });

  it('returns nothing for an answer that is not the agreed shape', () => {
    expect(parseGeneratedQuestions('not json', 'uk', 5)).toEqual([]);
    expect(parseGeneratedQuestions('{"items":[]}', 'uk', 5)).toEqual([]);
    expect(parseGeneratedQuestions('{"questions":[1,2]}', 'uk', 5)).toEqual([]);
  });
});

describe('runQuestionGeneration', () => {
  it('reserves the generation budget before the provider is called and settles after', async () => {
    const { provider, sent } = stubProvider(response(GOOD));
    const { ledger, reserved, settled } = recordingLedger();
    const outcome = await runQuestionGeneration(input(), {
      provider,
      ledger,
      estimator: createSpendEstimator(),
    });
    expect(outcome).toMatchObject({ kind: 'generated', modelId: 'gpt-6-luna' });
    expect(outcome.kind === 'generated' && outcome.questions).toHaveLength(3);
    expect(sent).toHaveLength(1);
    expect(reserved).toHaveLength(1);
    expect(reserved[0]?.scope).toMatchObject({
      kind: 'generation',
      accountId: 'acc-1',
      subscriptionId: 'sub-1',
      monitoredSiteId: 'site-1',
    });
    // The period is the ledger's to read from the subscription row, never the caller's to say.
    expect(reserved[0]?.scope).not.toHaveProperty('billingPeriodStart');
    expect(reserved[0]?.amountMicroUsd).toBeGreaterThan(0);
    expect(reserved[0]?.amountMicroUsd).toBeLessThan(70_000);
    expect(settled).toHaveLength(1);
  });

  it('redacts contact details from what leaves the product', async () => {
    const { provider, prompts } = stubProvider(response(GOOD));
    const { ledger } = recordingLedger();
    await runQuestionGeneration(input(), { provider, ledger, estimator: createSpendEstimator() });
    expect(prompts[0]).not.toContain('owner@example.com');
  });

  it('cannot spend while the ledger is the fail-closed default, and never reaches the provider', async () => {
    const { provider, sent } = stubProvider(response(GOOD));
    const outcome = await runQuestionGeneration(input(), {
      provider,
      ledger: new FailClosedSpendLedger(),
      estimator: createSpendEstimator(),
    });
    expect(outcome.kind).toBe('unavailable');
    expect(sent).toHaveLength(0);
  });

  it('sends nothing without a valid monitoring consent', async () => {
    const { provider, sent } = stubProvider(response(GOOD));
    const { ledger, reserved } = recordingLedger();
    const deps = { provider, ledger, estimator: createSpendEstimator() };
    expect((await runQuestionGeneration(input({ consent: null }), deps)).kind).toBe('unavailable');
    const covered = { providers: ['perplexity'], noticeVersion: CONSENT.noticeVersion };
    expect((await runQuestionGeneration(input({ consent: covered }), deps)).kind).toBe(
      'unavailable',
    );
    const old = { providers: ['openai'], noticeVersion: 'core-ai-processing-notice-v6' };
    expect((await runQuestionGeneration(input({ consent: old }), deps)).kind).toBe('unavailable');
    expect(sent).toHaveLength(0);
    expect(reserved).toHaveLength(0);
  });

  it('reports a provider failure and a refusal as unavailable instead of throwing', async () => {
    const { ledger } = recordingLedger();
    const estimator = createSpendEstimator();
    const failing = stubProvider(new Error('boom'));
    expect(
      (await runQuestionGeneration(input(), { provider: failing.provider, ledger, estimator }))
        .kind,
    ).toBe('unavailable');
    const refused = stubProvider(response('{"questions":[]}', 'safety'));
    expect(
      (await runQuestionGeneration(input(), { provider: refused.provider, ledger, estimator }))
        .kind,
    ).toBe('unavailable');
  });

  describe('says whether a failed call may have been billed', () => {
    async function failure(error: Error) {
      const { provider } = stubProvider(error);
      const { ledger } = recordingLedger();
      return runQuestionGeneration(input(), {
        provider,
        ledger,
        estimator: createSpendEstimator(),
      });
    }

    it('proves nothing was billed when the call never left or the provider refused it', async () => {
      const refused = await failure(new UnavailableError('OpenAI rejected the request'));
      expect(refused).toMatchObject({ kind: 'unavailable', possiblyBilled: false });
      const throttled = await failure(new UnavailableError('OpenAI answered HTTP 429'));
      expect(throttled).toMatchObject({ kind: 'unavailable', possiblyBilled: false });

      const { provider, sent } = stubProvider(response(GOOD));
      const closed = await runQuestionGeneration(input(), {
        provider,
        ledger: new FailClosedSpendLedger(),
        estimator: createSpendEstimator(),
      });
      expect(closed).toMatchObject({ kind: 'unavailable', possiblyBilled: false });
      const noConsent = await runQuestionGeneration(input({ consent: null }), {
        provider,
        ledger: recordingLedger().ledger,
        estimator: createSpendEstimator(),
      });
      expect(noConsent).toMatchObject({ kind: 'unavailable', possiblyBilled: false });
      expect(sent).toHaveLength(0);
    });

    it('treats a timeout, a 5xx, an unknown error and a refusal answer as possibly billed', async () => {
      const timeout = await failure(new UnavailableError('OpenAI timed out'));
      expect(timeout).toMatchObject({ kind: 'unavailable', possiblyBilled: true });
      const server = await failure(new UnavailableError('OpenAI answered HTTP 503'));
      expect(server).toMatchObject({ kind: 'unavailable', possiblyBilled: true });
      const unknown = await failure(new Error('boom'));
      expect(unknown).toMatchObject({ kind: 'unavailable', possiblyBilled: true });

      const refused = stubProvider(response('{"questions":[]}', 'safety'));
      const outcome = await runQuestionGeneration(input(), {
        provider: refused.provider,
        ledger: recordingLedger().ledger,
        estimator: createSpendEstimator(),
      });
      expect(outcome).toMatchObject({ kind: 'unavailable', possiblyBilled: true });
    });

    it('treats a release that failed as billed, because the reservation then stays committed', async () => {
      const { provider } = stubProvider(new UnavailableError('OpenAI rejected the request'));
      const ledger: SpendLedger = {
        ...recordingLedger().ledger,
        async release() {
          throw new Error('ledger down');
        },
      };
      const outcome = await runQuestionGeneration(input(), {
        provider,
        ledger,
        estimator: createSpendEstimator(),
      });
      expect(outcome).toMatchObject({ kind: 'unavailable', possiblyBilled: true });
    });
  });

  it('lets a cancellation through instead of hiding it as unavailable', async () => {
    const { provider } = stubProvider(response(GOOD));
    const { ledger } = recordingLedger();
    const controller = new AbortController();
    controller.abort();
    await expect(
      runQuestionGeneration(input({ signal: controller.signal }), {
        provider,
        ledger,
        estimator: createSpendEstimator(),
      }),
    ).rejects.toBeDefined();
    vi.restoreAllMocks();
  });
});
