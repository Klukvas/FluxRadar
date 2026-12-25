// The FAQ call and its wiring, without a database: the bound check at build (M7), fake mode,
// and what the spend guard's events say about a slot. The ledger here is in memory.

import type { PrismaClient } from '@prisma/client';
import {
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  SpendLimitReachedError,
  UnavailableError,
  type AiProvider,
  type AiRequest,
  type NormalizedAiResponse,
  type SpendLedger,
  type SpendReservation,
} from '@fluxradar/ai';
import { QUESTION_GENERATIONS_PER_SERVICE_MONTH } from '@fluxradar/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { silentLogger, type ApiLogger } from '../../http/logger.ts';
import { monitoringPrices, monitoringTiers } from '../config.ts';
import { createQuestionGenerationDeps } from '../generation-deps.ts';
import { GENERATION_CAPS, buildGenerationRequest } from '../questions/generate.ts';
import { requestBoundMicroUsd } from '../costs/request-bound.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import {
  FAQ_BOUND_MULTIPLIER,
  checkFaqDraftBound,
  createDraftDeps,
  faqDraftBoundMicroUsd,
  faqDraftsEnabledFor,
  resetFaqDraftChecks,
  type FaqDraftDeps,
} from './draft-deps.ts';
import { FAQ_DRAFTS_PER_SERVICE_MONTH } from './draft-slots.ts';
import { fakeDraftProvider } from './fake-drafts.ts';
import { runFaqDraftCall, type FaqCallInput } from './generate.ts';
import { FAQ_DRAFT_CAPS, faqInputText, type FaqDraftInput } from './prompts.ts';
import { validateFaqAnswer } from './validate.ts';

const factory = vi.hoisted(() => ({
  createMonitoringProvider: vi.fn((): AiProvider => {
    throw new Error('the configured provider must not be built here');
  }),
}));

vi.mock('../ai-factory.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ai-factory.ts')>()),
  createMonitoringProvider: factory.createMonitoringProvider,
}));

beforeEach(() => {
  resetFaqDraftChecks();
});

afterEach(() => {
  factory.createMonitoringProvider.mockClear();
});

class MemoryLedger implements SpendLedger {
  readonly reserved: SpendReservation[] = [];
  readonly settled: number[] = [];
  readonly released: string[] = [];
  refuseWith: SpendLimitReachedError | null = null;

  async reserve(request: Parameters<SpendLedger['reserve']>[0]): Promise<SpendReservation> {
    if (this.refuseWith !== null) throw this.refuseWith;
    const reservation = { id: `r${String(this.reserved.length + 1)}`, ...request };
    this.reserved.push(reservation);
    return reservation;
  }

  async settle(_reservation: SpendReservation, actual: number) {
    this.settled.push(actual);
    return { boundViolation: false };
  }

  async release(reservation: SpendReservation): Promise<void> {
    this.released.push(reservation.id);
  }
}

const CONFIG = {
  provider: 'openai',
  apiVersion: 'v1',
  modelId: 'gpt-6-luna',
  timeoutMs: 1_000,
  maxRetries: 1,
} as const;

function failingProvider(error: Error): AiProvider & { readonly calls: AiRequest[] } {
  const calls: AiRequest[] = [];
  return {
    config: CONFIG,
    calls,
    async send(request: AiRequest): Promise<NormalizedAiResponse> {
      calls.push(request);
      throw error;
    },
  };
}

function capturing(inner: AiProvider): AiProvider & { readonly calls: AiRequest[] } {
  const calls: AiRequest[] = [];
  return {
    config: inner.config,
    calls,
    send(request, promptText, signal) {
      calls.push(request);
      return inner.send(request, promptText, signal);
    },
  };
}

const INPUT: FaqDraftInput = {
  language: 'uk',
  brand: 'Smile Clinic',
  domain: 'https://smile.example.com',
  niche: 'Стоматологія',
  city: 'Київ',
  services: 'імпланти, відбілювання',
  questions: ['Яка клініка в Києві ставить імпланти?'],
  page: { url: 'https://smile.example.com/', title: 'Smile Clinic' },
};

function call(overrides: Partial<FaqCallInput> = {}): FaqCallInput {
  return {
    input: INPUT,
    slotKey: 'draft-slot:acc:https://smile.example.com:sm-2027-01-10:1',
    consent: { providers: ['openai'], noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION },
    budget: { accountId: 'acc', subscriptionId: 'sub', monitoredSiteId: 'site' },
    ...overrides,
  };
}

function deps(provider: AiProvider, ledger: SpendLedger): FaqDraftDeps {
  return {
    provider,
    ledger,
    estimator: {
      boundMicroUsd: () => 1_400,
      actualMicroUsd: () => 230,
    },
  };
}

const prices = createPriceTable(monitoringPrices().models);

describe('the bound check at build (M7)', () => {
  it('lets the default draft model through at 1,400 micro-USD a draft', () => {
    expect(checkFaqDraftBound({ modelId: 'gpt-6-luna', prices, tiers: monitoringTiers() })).toEqual(
      {
        ok: true,
        boundMicroUsd: 1_400,
      },
    );
  });

  it('lets a model through while 12 drafts fit 70,000 micro-USD', () => {
    expect(
      checkFaqDraftBound({ modelId: 'gpt-5.6-luna', prices, tiers: monitoringTiers() }),
    ).toEqual({
      ok: true,
      boundMicroUsd: 3_200,
    });
  });

  it('turns FAQ drafts off for a pricier model and for an unpriced one', () => {
    expect(
      checkFaqDraftBound({ modelId: 'gemini-3.8-flash', prices, tiers: monitoringTiers() }),
    ).toEqual({
      ok: false,
      reason: '12 x 21000 micro-USD per FAQ draft is above the generation budget of 70000',
      boundMicroUsd: 21_000,
    });
    expect(
      checkFaqDraftBound({ modelId: 'mystery-model', prices, tiers: monitoringTiers() }),
    ).toEqual({
      ok: false,
      reason: 'the draft model "mystery-model" has no price',
      boundMicroUsd: null,
    });
  });

  it('answers the action list and the draft routes from the same plan', () => {
    const on = monitoringRuntimePlan({ MONITORING_ENABLED: 'true' });
    const dear = monitoringRuntimePlan({
      MONITORING_ENABLED: 'true',
      MONITORING_DRAFT_MODEL: 'gemini-3.8-flash',
    });
    expect(faqDraftsEnabledFor(on)).toBe(true);
    expect(faqDraftsEnabledFor(dear)).toBe(false);
    expect(faqDraftsEnabledFor(monitoringRuntimePlan({}))).toBe(false);
    const built = (plan: typeof on) =>
      createDraftDeps({
        prisma: {} as PrismaClient,
        now: () => new Date('2027-01-20T10:00:00Z'),
        plan,
        logger: silentLogger,
        alerter: new RecordingOwnerAlerter(),
        provider: failingProvider(new Error('unused')),
        ledger: new MemoryLedger(),
      }).faq !== null;
    expect(built(on)).toBe(faqDraftsEnabledFor(on));
    expect(built(dear)).toBe(faqDraftsEnabledFor(dear));
  });

  it('logs, tells the owner once per UTC day, and builds no provider', async () => {
    const keys = new Set<string>();
    const prisma = {
      monitoringJob: {
        createMany: vi.fn(async ({ data }: { data: { dedupKey: string }[] }) => {
          const key = data[0]?.dedupKey ?? '';
          const fresh = !keys.has(key);
          keys.add(key);
          return { count: fresh ? 1 : 0 };
        }),
      },
    } as unknown as PrismaClient;
    let now = new Date('2027-01-20T10:00:00Z');
    const errors: string[] = [];
    const logger: ApiLogger = { ...silentLogger, error: (message) => errors.push(message) };
    const alerter = new RecordingOwnerAlerter();
    const plan = monitoringRuntimePlan({
      MONITORING_ENABLED: 'true',
      MONITORING_DRAFT_MODEL: 'gemini-3.8-flash',
    });

    const built = createDraftDeps({ prisma, now: () => now, plan, logger, alerter });
    await built.alertFaqOff();
    await built.alertFaqOff();
    now = new Date('2027-01-21T10:00:00Z');
    await built.alertFaqOff();

    expect(built.faq).toBeNull();
    expect(built.faqOffReason).toBe(
      '12 x 21000 micro-USD per FAQ draft is above the generation budget of 70000',
    );
    expect(errors).toEqual([
      'monitoring FAQ drafts are off: the draft model does not fit the budget',
    ]);
    expect(alerter.alerts.map((alert) => alert.detail.day)).toEqual(['2027-01-20', '2027-01-21']);
    expect(factory.createMonitoringProvider).not.toHaveBeenCalled();
  });
});

describe('the bound multiplier of 12 (10 FAQ drafts + 2 question generations)', () => {
  it('counts the 10 drafts a month and the 2 generations of the same budget row', () => {
    expect(FAQ_BOUND_MULTIPLIER).toBe(
      FAQ_DRAFTS_PER_SERVICE_MONTH + QUESTION_GENERATIONS_PER_SERVICE_MONTH,
    );
  });

  it('prices a generation like a FAQ draft: the same caps, so the same bound', () => {
    expect(GENERATION_CAPS).toEqual(FAQ_DRAFT_CAPS);
    const generation = buildGenerationRequest(
      {
        industry: null,
        region: null,
        offerings: null,
        targetAudience: null,
        businessDescription: null,
        language: 'en',
      },
      10,
      'bound',
    );
    const price = prices.priceFor('gpt-6-luna');
    if (price === null) throw new Error('the default draft model must be priced');
    expect(requestBoundMicroUsd(generation, price)).toBe(
      faqDraftBoundMicroUsd('gpt-6-luna', prices),
    );
  });

  it('runs both on models.draft: generation and drafts get the same configured model', () => {
    const plan = monitoringRuntimePlan({
      MONITORING_ENABLED: 'true',
      MONITORING_DRAFT_MODEL: 'gpt-5.6-luna',
    });
    factory.createMonitoringProvider
      .mockImplementationOnce(() => failingProvider(new Error('x')))
      .mockImplementationOnce(() => failingProvider(new Error('x')));
    const common = {
      prisma: {} as PrismaClient,
      now: () => new Date('2027-01-20T10:00:00Z'),
      plan,
      ledger: new MemoryLedger(),
    };
    createQuestionGenerationDeps(common);
    createDraftDeps({ ...common, alerter: new RecordingOwnerAlerter() });

    const [generation, draft] = factory.createMonitoringProvider.mock.calls as unknown as [
      [{ models: { draft: string } }],
      [{ models: { draft: string } }],
    ];
    expect(generation[0].models.draft).toBe('gpt-5.6-luna');
    expect(draft[0].models.draft).toBe('gpt-5.6-luna');
  });
});

describe('fake mode', () => {
  it('answers from the fixtures and never builds the configured provider', async () => {
    const ledger = new MemoryLedger();
    const plan = monitoringRuntimePlan({
      MONITORING_ENABLED: 'true',
      MONITORING_PROVIDERS: 'fake',
    });
    const built = createDraftDeps({
      prisma: {} as PrismaClient,
      now: () => new Date('2027-01-20T10:00:00Z'),
      plan,
      ledger,
      alerter: new RecordingOwnerAlerter(),
      logger: silentLogger,
    });
    if (built.faq === null) throw new Error('FAQ drafts should be on');

    for (const language of ['uk', 'en', 'ru', 'pl'] as const) {
      const input = { ...INPUT, language };
      const outcome = await runFaqDraftCall(call({ input }), built.faq);
      if (outcome.kind !== 'answer') throw new Error(`no answer for ${language}`);
      expect(outcome.modelId).toBe('gpt-6-luna');
      const checked = validateFaqAnswer(outcome.rawText, {
        inputText: faqInputText(input),
        language,
        names: [input.brand, input.domain],
      });
      expect(checked.ok).toBe(true);
    }
    expect(factory.createMonitoringProvider).not.toHaveBeenCalled();
    expect(ledger.reserved.map((reservation) => reservation.amountMicroUsd)).toEqual([
      1_400, 1_400, 1_400, 1_400,
    ]);
  });

  it('builds the configured provider for models.draft in real mode', () => {
    factory.createMonitoringProvider.mockImplementationOnce(() => failingProvider(new Error('x')));
    const plan = monitoringRuntimePlan({ MONITORING_ENABLED: 'true' });
    createDraftDeps({
      prisma: {} as PrismaClient,
      now: () => new Date('2027-01-20T10:00:00Z'),
      plan,
      ledger: new MemoryLedger(),
      alerter: new RecordingOwnerAlerter(),
    });
    expect(factory.createMonitoringProvider).toHaveBeenCalledTimes(1);
    expect(factory.createMonitoringProvider.mock.calls[0]).toMatchObject([
      { mode: 'real', models: { draft: 'gpt-6-luna' } },
    ]);
  });
});

describe('one FAQ call', () => {
  it('sends a request with reasoning disabled, no search and the FAQ caps, on the generation scope', async () => {
    const ledger = new MemoryLedger();
    const provider = capturing(fakeDraftProvider('gpt-6-luna'));
    const outcome = await runFaqDraftCall(call(), deps(provider, ledger));

    expect(outcome).toMatchObject({ kind: 'answer', costMicroUsd: 230 });
    const [request] = provider.calls;
    expect(request?.reasoningMode).toBe('disabled');
    expect(request?.webSearch).toBeUndefined();
    expect(request?.caps).toMatchObject({
      maxOutputTokens: 2_000,
      maxReasoningUnits: 0,
      maxSearchUnits: 0,
    });
    expect(ledger.reserved[0]?.scope).toEqual({
      kind: 'generation',
      accountId: 'acc',
      subscriptionId: 'sub',
      monitoredSiteId: 'site',
    });
    expect(ledger.settled).toEqual([230]);
  });

  it('reports a spend refusal without calling the provider', async () => {
    const ledger = new MemoryLedger();
    ledger.refuseWith = new SpendLimitReachedError('budget', 'the generation row is spent');
    const provider = failingProvider(new Error('must not be called'));

    expect(await runFaqDraftCall(call(), deps(provider, ledger))).toEqual({
      kind: 'refused',
      limit: 'budget',
    });
    expect(provider.calls).toHaveLength(0);
  });

  it('says not billed when the guard released before billing (a 429)', async () => {
    const ledger = new MemoryLedger();
    const outcome = await runFaqDraftCall(
      call(),
      deps(failingProvider(new UnavailableError('openai HTTP 429')), ledger),
    );
    expect(outcome).toEqual({
      kind: 'failed',
      reason: 'ProviderUnavailable',
      possiblyBilled: false,
    });
    expect(ledger.released).toEqual(['r1']);
  });

  it('says possibly billed for a timeout, which settles at the bound', async () => {
    const ledger = new MemoryLedger();
    const outcome = await runFaqDraftCall(
      call(),
      deps(failingProvider(new UnavailableError('openai request timed out')), ledger),
    );
    expect(outcome).toEqual({
      kind: 'failed',
      reason: 'ProviderUnavailable',
      possiblyBilled: true,
    });
    expect(ledger.settled).toEqual([1_400]);
  });

  it('reserves nothing and sends nothing without an OpenAI consent', async () => {
    const ledger = new MemoryLedger();
    const provider = failingProvider(new Error('must not be called'));
    const outcome = await runFaqDraftCall(
      call({
        consent: {
          providers: ['anthropic'],
          noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
        },
      }),
      deps(provider, ledger),
    );
    expect(outcome).toEqual({ kind: 'failed', reason: 'ConsentMissing', possiblyBilled: false });
    expect(ledger.reserved).toHaveLength(0);
    expect(provider.calls).toHaveLength(0);
  });
});
