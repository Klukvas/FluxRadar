// Every engine through the whole road, on PostgreSQL: Gemini no-search check ->
// rate limiter -> SpendGuard -> DbSpendLedger. The providers are scripted and
// nothing here reaches a network.

import type { PrismaClient } from '@prisma/client';
import {
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  SpendLimitReachedError,
  UnavailableError,
  monitoringAiConsent,
  type AiProvider,
  type AiRequest,
  type NormalizedAiResponse,
} from '@fluxradar/ai';
import { MONITORING_ENGINES, type MonitoringEngine } from '@fluxradar/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import { fixedClock } from '../clock.ts';
import { DEFAULT_MONITORING_MODELS, monitoringTiers } from '../config.ts';
import { DbSpendLedger, ensureBudget, type AccountBudgetKind } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { createSpendEstimator } from '../costs/request-bound.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import { answerHash } from './answer-json.ts';
import {
  EXTRACTION_CAPS,
  ENGINE_CAPS,
  buildEngineRequest,
  ENGINE_MODEL_KEY,
  ENGINE_PROVIDER,
  inputAllowanceFor,
} from './engine-requests.ts';
import {
  CancelledAfterReservationError,
  GeminiSearchRefusedError,
  createEngines,
  type EngineAskInput,
  type EngineProviderSource,
  type VisibilityEngines,
} from './engines.ts';
import { FakeAnswerProvider, fakeScript, lazyFakeFixtures } from './fake-engines.ts';

const PERIOD_START = new Date('2027-01-10T12:00:00Z');
const NOW = '2027-01-12T10:00:00Z';
const BIG = 1_000_000_000n;
const estimator = createSpendEstimator();

let db: TestDb;
const clock = fixedClock(NOW);
const alerter = new RecordingOwnerAlerter();

type Reply = (request: AiRequest) => Promise<NormalizedAiResponse> | NormalizedAiResponse;

interface Rig {
  readonly engines: VisibilityEngines;
  readonly accountId: string;
  readonly weeklyRunId: string;
  readonly monthlyRunId: string;
  readonly subscriptionId: string;
  readonly sent: AiRequest[];
  setReply(reply: Reply): void;
  /** Answers come from this provider instead of the scripted reply (extraction is unchanged). */
  useAnswerProvider(make: (engine: MonitoringEngine, input: EngineAskInput) => AiProvider): void;
  committed(kind: AccountBudgetKind): Promise<number>;
  runCost(runId: string): Promise<number>;
  askInput(engine: MonitoringEngine, overrides?: Partial<EngineAskInput>): EngineAskInput;
}

function typicalReply(request: AiRequest): NormalizedAiResponse {
  const searches = request.webSearch === true ? 1 : undefined;
  return responseOf(request, {
    inputTokens: 1_200,
    outputTokens: 400,
    ...(searches === undefined ? {} : { searchUnits: searches }),
  });
}

function responseOf(
  request: AiRequest,
  usage: {
    inputTokens: number;
    outputTokens: number;
    searchUnits?: number;
    reasoningUnits?: number;
  },
  overrides: Partial<NormalizedAiResponse> = {},
): NormalizedAiResponse {
  const modelId = DEFAULT_MONITORING_MODELS[request.provider];
  return {
    provider: request.provider,
    apiVersion: 'v1',
    modelId,
    requestId: 'req-1',
    requestIdSource: 'provider',
    createdAt: '2026-01-01T00:00:00.000Z',
    rawText: 'Smile Studio is a clinic in Lviv.',
    citations: [],
    usage: { ...usage, totalTokens: usage.inputTokens + usage.outputTokens },
    usageSource: 'provider',
    finishReason: 'stop',
    ...overrides,
  } as NormalizedAiResponse;
}

async function buildRig(budgetCap: bigint = BIG): Promise<Rig> {
  const prisma: PrismaClient = db.prisma;
  const account = await seedAccountWithProfile(prisma);
  const subscription = await seedSubscription(prisma, {
    accountId: account.accountId,
    tier: 'Pro',
    currentPeriodStart: PERIOD_START,
  });
  const site = await seedMonitoredSite(prisma, {
    accountId: account.accountId,
    siteProfileId: account.siteProfileId,
    subscriptionId: subscription.id,
  });
  for (const kind of ['weekly-runs', 'monthly-runs'] as const) {
    await ensureBudget(
      prisma,
      {
        accountId: account.accountId,
        subscriptionId: subscription.id,
        billingPeriodStart: PERIOD_START,
      },
      kind,
      budgetCap,
    );
  }
  await prisma.monitoringConsent.create({
    data: {
      accountId: account.accountId,
      providersJson: JSON.stringify(['openai', 'perplexity', 'google', 'anthropic']),
      noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
      acceptedAt: new Date(NOW),
    },
  });
  const runOf = (cadence: 'weekly' | 'monthly') =>
    prisma.visibilityRun.create({
      data: {
        monitoredSiteId: site.id,
        accountId: account.accountId,
        subscriptionId: subscription.id,
        cadence,
        periodKey: cadence === 'weekly' ? '2027-W02' : 'sm-2027-01-10',
        billingPeriodStart: PERIOD_START,
        scheduledFor: new Date(NOW),
        plannedAnswers: 40,
        extraRequestsCap: 4,
      },
    });
  const weekly = await runOf('weekly');
  const monthly = await runOf('monthly');

  const sent: AiRequest[] = [];
  let reply: Reply = typicalReply;
  const providerFor = (engine: MonitoringEngine | 'extraction'): AiProvider => ({
    config: {
      provider: engine === 'extraction' ? 'openai' : ENGINE_PROVIDER[engine],
      apiVersion: 'v1',
      modelId:
        engine === 'extraction'
          ? DEFAULT_MONITORING_MODELS.extraction
          : DEFAULT_MONITORING_MODELS[ENGINE_MODEL_KEY[engine]],
      timeoutMs: 1000,
      maxRetries: 1,
    },
    async send(request) {
      sent.push(request);
      return reply(request);
    },
  });
  let answerProvider: ((engine: MonitoringEngine, input: EngineAskInput) => AiProvider) | null =
    null;
  const providers: EngineProviderSource = {
    forAnswer: async (engine, input) => answerProvider?.(engine, input) ?? providerFor(engine),
    forExtraction: async () => providerFor('extraction'),
  };
  const tiers = monitoringTiers();
  const engines = createEngines({
    prisma,
    ledger: new DbSpendLedger({
      prisma,
      now: clock.now,
      dailyCapMicroUsd: 50_000_000,
      snapshotDailyCapMicroUsd: 5_000_000,
      alerter,
      graceDays: 7,
      tiers,
    }),
    estimator,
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
    providers,
  });
  const consent = monitoringAiConsent(weekly.id, {
    providers: ['openai', 'perplexity', 'google', 'anthropic'],
    noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  });
  if (consent === null) throw new Error('test consent must be valid');
  return {
    engines,
    accountId: account.accountId,
    weeklyRunId: weekly.id,
    monthlyRunId: monthly.id,
    subscriptionId: subscription.id,
    sent,
    setReply(next) {
      reply = next;
    },
    useAnswerProvider(make) {
      answerProvider = make;
    },
    async committed(kind) {
      const row = await prisma.monitoringBudget.findUniqueOrThrow({
        where: {
          subscriptionId_billingPeriodStart_kind: {
            subscriptionId: subscription.id,
            billingPeriodStart: PERIOD_START,
            kind,
          },
        },
      });
      return Number(row.committedMicroUsd);
    },
    async runCost(runId) {
      return (await prisma.visibilityRun.findUniqueOrThrow({ where: { id: runId } })).costMicroUsd;
    },
    askInput(engine, overrides = {}) {
      const monthlyEngine = engine === 'claude';
      const runId = monthlyEngine ? monthly.id : weekly.id;
      return {
        runId,
        cadence: monthlyEngine ? 'monthly' : 'weekly',
        periodKey: monthlyEngine ? 'sm-2027-01-10' : '2027-W02',
        questionId: 'q1',
        text: 'Which dentist in Lviv is best for braces?',
        language: 'en',
        attempt: 1,
        sequence: 1,
        consent: monitoringAiConsent(runId, {
          providers: ['openai', 'perplexity', 'google', 'anthropic'],
          noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
        })!,
        signal: new AbortController().signal,
        ...overrides,
      };
    },
  };
}

function boundOf(request: AiRequest, modelId: string): number {
  return estimator.boundMicroUsd(request, modelId);
}

const SCOPE_OF: Record<MonitoringEngine, AccountBudgetKind> = {
  chatgpt: 'weekly-runs',
  perplexity: 'weekly-runs',
  gemini: 'weekly-runs',
  claude: 'monthly-runs',
};

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db.cleanup();
});
beforeEach(async () => {
  await db.prisma.serviceBudgetDay.deleteMany();
  alerter.alerts.length = 0;
  clock.set(NOW);
});

describe.each(MONITORING_ENGINES)('engine %s through the whole road', (engine) => {
  const modelId = DEFAULT_MONITORING_MODELS[ENGINE_MODEL_KEY[engine]];

  it('reserves the worst case, settles to what was billed, and books both to the right run budget', async () => {
    const rig = await buildRig();
    const answer = await rig.engines.ask(engine, rig.askInput(engine));
    const request = rig.sent[0];
    if (request === undefined) throw new Error('nothing was sent');
    const actual = estimator.actualMicroUsd(request, typicalReply(request));
    expect(answer).toMatchObject({
      engine,
      status: 'ok',
      failureClass: null,
      costMicroUsd: actual,
      provider: ENGINE_PROVIDER[engine],
    });
    expect(actual).toBeLessThan(boundOf(request, modelId));
    expect(await rig.committed(SCOPE_OF[engine])).toBe(actual);
    const other = SCOPE_OF[engine] === 'weekly-runs' ? 'monthly-runs' : 'weekly-runs';
    expect(await rig.committed(other)).toBe(0);
    expect(await rig.runCost(engine === 'claude' ? rig.monthlyRunId : rig.weeklyRunId)).toBe(
      actual,
    );
  });

  it('lets usage at exactly the per-answer bound through, without a violation', async () => {
    const rig = await buildRig();
    rig.setReply((request) => {
      const caps = ENGINE_CAPS[engine];
      return responseOf(request, {
        inputTokens: inputAllowanceFor(request),
        outputTokens: caps.maxOutputTokens,
        ...(request.webSearch === true ? { searchUnits: caps.maxSearchUnits } : {}),
      });
    });
    const answer = await rig.engines.ask(engine, rig.askInput(engine));
    const request = rig.sent[0]!;
    expect(answer.status).toBe('ok');
    expect(answer.costMicroUsd).toBeLessThanOrEqual(boundOf(request, modelId));
    expect(alerter.alerts).toEqual([]);
  });

  it('releases the reservation when the provider answers 429', async () => {
    const rig = await buildRig();
    rig.setReply(() => {
      throw new UnavailableError('Provider HTTP 429');
    });
    const answer = await rig.engines.ask(engine, rig.askInput(engine));
    expect(answer).toMatchObject({
      status: 'failed',
      failureClass: 'pre-billing',
      costMicroUsd: 0,
    });
    expect(await rig.committed(SCOPE_OF[engine])).toBe(0);
    // A 429 passes with time: it is retried, so it is not a rejection.
    expect(answer.rejectedByProvider).toBeUndefined();
  });

  it('marks a request the provider rejected as invalid, so it is never retried (D-C52)', async () => {
    const rig = await buildRig();
    rig.setReply(() => {
      throw new UnavailableError('Provider rejected the request');
    });
    const answer = await rig.engines.ask(engine, rig.askInput(engine));
    expect(answer).toMatchObject({
      status: 'failed',
      failureClass: 'pre-billing',
      costMicroUsd: 0,
      rejectedByProvider: true,
    });
    expect(await rig.committed(SCOPE_OF[engine])).toBe(0);
  });

  it('keeps the bound committed when the provider times out or answers 5xx', async () => {
    const rig = await buildRig();
    rig.setReply(() => {
      throw new UnavailableError('Provider HTTP 503');
    });
    const answer = await rig.engines.ask(engine, rig.askInput(engine));
    const bound = boundOf(rig.sent[0]!, modelId);
    expect(answer).toMatchObject({
      status: 'failed',
      failureClass: 'maybe-billed',
      costMicroUsd: bound,
    });
    expect(answer.rejectedByProvider).toBeUndefined();
    expect(await rig.committed(SCOPE_OF[engine])).toBe(bound);
  });

  it('throws a cancellation after the reservation with the bound the guard committed', async () => {
    const rig = await buildRig();
    const lease = new AbortController();
    rig.setReply(() => {
      lease.abort(new Error('lease lost'));
      throw new Error('lease lost');
    });
    const outcome: unknown = await rig.engines
      .ask(engine, rig.askInput(engine, { signal: lease.signal }))
      .catch((error: unknown) => error);
    const bound = boundOf(rig.sent[0]!, modelId);
    expect(outcome).toBeInstanceOf(CancelledAfterReservationError);
    expect(outcome).toMatchObject({ costMicroUsd: bound, modelId });
    expect((outcome as CancelledAfterReservationError).cause).toMatchObject({
      message: 'lease lost',
    });
    expect(await rig.committed(SCOPE_OF[engine])).toBe(bound);
  });

  it('throws the cancellation as it is when the lease was lost while a 429 was being released', async () => {
    const rig = await buildRig();
    const lease = new AbortController();
    rig.setReply(() => {
      lease.abort(new Error('lease lost'));
      throw new UnavailableError('Provider HTTP 429');
    });
    const outcome: unknown = await rig.engines
      .ask(engine, rig.askInput(engine, { signal: lease.signal }))
      .catch((error: unknown) => error);
    // Nothing was billed and the reservation is released: the caller gives the slot back.
    expect(outcome).not.toBeInstanceOf(CancelledAfterReservationError);
    expect(rig.sent).toHaveLength(1);
    expect(await rig.committed(SCOPE_OF[engine])).toBe(0);
  });

  it('throws a cancellation before any reservation unchanged, with nothing sent or committed', async () => {
    const rig = await buildRig();
    const lease = new AbortController();
    lease.abort(new Error('lease lost'));
    const outcome: unknown = await rig.engines
      .ask(engine, rig.askInput(engine, { signal: lease.signal }))
      .catch((error: unknown) => error);
    expect(outcome).not.toBeInstanceOf(CancelledAfterReservationError);
    expect(outcome).toMatchObject({ message: 'lease lost' });
    expect(rig.sent).toEqual([]);
    expect(await rig.committed(SCOPE_OF[engine])).toBe(0);
  });

  it('surfaces a spent budget as a typed error and sends nothing', async () => {
    const rig = await buildRig(1n);
    await expect(rig.engines.ask(engine, rig.askInput(engine))).rejects.toBeInstanceOf(
      SpendLimitReachedError,
    );
    expect(rig.sent).toEqual([]);
  });

  it('records an answer outside the contract as failed and paid, at what was settled', async () => {
    const rig = await buildRig();
    rig.setReply((request) =>
      responseOf(request, {
        inputTokens: inputAllowanceFor(request) + 1,
        outputTokens: 100,
        ...(request.webSearch === true ? { searchUnits: 1 } : {}),
      }),
    );
    const answer = await rig.engines.ask(engine, rig.askInput(engine));
    expect(answer).toMatchObject({ status: 'failed', failureClass: 'maybe-billed', text: null });
    expect(answer.costMicroUsd).toBeGreaterThan(0);
    expect(await rig.committed(SCOPE_OF[engine])).toBe(answer.costMicroUsd);
  });

  it('turns a refusal into a refused answer that is still billed', async () => {
    const rig = await buildRig();
    rig.setReply((request) =>
      responseOf(
        request,
        {
          inputTokens: 800,
          outputTokens: 20,
          ...(request.webSearch === true ? { searchUnits: 1 } : {}),
        },
        {
          rawText: "I can't help with that.",
          finishReason: 'safety',
        },
      ),
    );
    const answer = await rig.engines.ask(engine, rig.askInput(engine));
    expect(answer).toMatchObject({
      status: 'refused',
      failureClass: null,
      text: "I can't help with that.",
    });
    expect(answer.costMicroUsd).toBeGreaterThan(0);
  });
});

describe('the Perplexity bound (L5)', () => {
  it('takes the bound-violation path when the provider runs a third search', async () => {
    const rig = await buildRig();
    const caps = ENGINE_CAPS.perplexity;
    rig.setReply((request) =>
      responseOf(request, {
        inputTokens: inputAllowanceFor(request),
        outputTokens: caps.maxOutputTokens,
        searchUnits: caps.maxSearchUnits + 1,
      }),
    );
    const answer = await rig.engines.ask('perplexity', rig.askInput('perplexity'));
    const request = rig.sent[0]!;
    const bound = boundOf(request, DEFAULT_MONITORING_MODELS.perplexity);
    // The answer is outside the contract, and its settled cost is above the bound.
    expect(answer).toMatchObject({ status: 'failed', failureClass: 'maybe-billed' });
    expect(answer.costMicroUsd).toBeGreaterThan(bound);
    expect(await rig.committed('weekly-runs')).toBe(answer.costMicroUsd);
    const row = await db.prisma.monitoringBudget.findFirstOrThrow({
      where: { subscriptionId: rig.subscriptionId, kind: 'weekly-runs' },
    });
    expect(row.boundViolationAt).not.toBeNull();
    expect(alerter.alerts).toHaveLength(1);
    // The blocked budget refuses the next call, and nothing more is sent.
    await expect(
      rig.engines.ask('perplexity', rig.askInput('perplexity', { questionId: 'q2' })),
    ).rejects.toMatchObject({ limit: 'blocked' });
    expect(rig.sent).toHaveLength(1);
  });
});

describe('an answer that settles above its reservation', () => {
  it('is a failed, paid answer even when the contract passes: Gemini thinking despite thinking off', async () => {
    const rig = await buildRig();
    rig.setReply((request) =>
      responseOf(request, { inputTokens: 1_200, outputTokens: 900, reasoningUnits: 800 }),
    );
    const answer = await rig.engines.ask('gemini', rig.askInput('gemini'));
    const request = rig.sent[0]!;
    const bound = boundOf(request, DEFAULT_MONITORING_MODELS.google);
    expect(answer).toMatchObject({ status: 'failed', failureClass: 'maybe-billed', text: null });
    expect(answer.costMicroUsd).toBeGreaterThan(bound);
    expect(answer.reasoningTokens).toBe(800);
    expect(await rig.committed('weekly-runs')).toBe(answer.costMicroUsd);
    // The existing violation path still fires: budget blocked, one owner alert.
    const row = await db.prisma.monitoringBudget.findFirstOrThrow({
      where: { subscriptionId: rig.subscriptionId, kind: 'weekly-runs' },
    });
    expect(row.boundViolationAt).not.toBeNull();
    expect(alerter.alerts).toHaveLength(1);
  });
});

describe('the model-switch script through the guard', () => {
  it('changes the reported model id and never settles above a reservation', async () => {
    const rig = await buildRig();
    const script = fakeScript('model-switch');
    const fixtures = lazyFakeFixtures();
    rig.useAnswerProvider(
      (engine, input) =>
        new FakeAnswerProvider({
          script,
          provider: ENGINE_PROVIDER[engine],
          modelId: DEFAULT_MONITORING_MODELS[ENGINE_MODEL_KEY[engine]],
          fixtures,
          context: {
            engine,
            cadence: input.cadence,
            periodKey: input.periodKey,
            questionId: input.questionId,
            attempt: input.attempt,
            language: input.language,
            brand: { name: 'Smile Studio', domain: 'smile-studio.test' },
          },
        }),
    );
    const before = await rig.engines.ask(
      'chatgpt',
      rig.askInput('chatgpt', { periodKey: '2026-W49' }),
    );
    const afterInput = rig.askInput('chatgpt', { periodKey: '2026-W50', questionId: 'q2' });
    const after = await rig.engines.ask('chatgpt', afterInput);
    expect(before).toMatchObject({ status: 'ok', modelId: DEFAULT_MONITORING_MODELS.openai });
    expect(after.status).toBe('ok');
    expect(after.modelId).not.toBe(DEFAULT_MONITORING_MODELS.openai);
    expect(after.modelId.startsWith(`${DEFAULT_MONITORING_MODELS.openai}-`)).toBe(true);
    // Priced like the configured model: no bound violation, no alert, budget not blocked.
    expect(after.costMicroUsd).toBeLessThanOrEqual(
      boundOf(buildEngineRequest('chatgpt', afterInput), DEFAULT_MONITORING_MODELS.openai),
    );
    expect(alerter.alerts).toEqual([]);
    const row = await db.prisma.monitoringBudget.findFirstOrThrow({
      where: { subscriptionId: rig.subscriptionId, kind: 'weekly-runs' },
    });
    expect(row.boundViolationAt).toBeNull();
    expect(await rig.committed('weekly-runs')).toBe(before.costMicroUsd + after.costMicroUsd);
  });
});

describe('a request that asks Gemini to search', () => {
  it('is refused before anything is reserved or sent', async () => {
    const rig = await buildRig();
    const prisma = db.prisma;
    const tiers = monitoringTiers();
    const sent: AiRequest[] = [];
    const engines = createEngines({
      prisma,
      ledger: new DbSpendLedger({
        prisma,
        now: clock.now,
        dailyCapMicroUsd: 50_000_000,
        snapshotDailyCapMicroUsd: 5_000_000,
        alerter,
        graceDays: 7,
        tiers,
      }),
      estimator,
      limiter: providerRateLimiter(tiers, clock.now),
      providers: {
        forAnswer: async () => ({
          config: {
            provider: 'google',
            apiVersion: 'v1',
            modelId: DEFAULT_MONITORING_MODELS.google,
            timeoutMs: 1000,
            maxRetries: 1,
          },
          async send(request) {
            sent.push(request);
            return typicalReply(request);
          },
        }),
        forExtraction: async () => {
          throw new Error('not used');
        },
      },
      requestFor: (engine, input) => ({ ...buildEngineRequest(engine, input), webSearch: true }),
    });
    await expect(engines.ask('gemini', rig.askInput('gemini'))).rejects.toBeInstanceOf(
      GeminiSearchRefusedError,
    );
    expect(sent).toEqual([]);
    expect(await rig.committed('weekly-runs')).toBe(0);
    expect(await rig.runCost(rig.weeklyRunId)).toBe(0);
  });
});

describe('the extraction call', () => {
  it('goes through the same road and is booked to the run it belongs to', async () => {
    const rig = await buildRig();
    rig.setReply((request) =>
      responseOf(
        request,
        { inputTokens: 900, outputTokens: 80 },
        { rawText: '{"businesses":[{"name":"DentCare","domain":null}],"sources":[]}' },
      ),
    );
    const result = await rig.engines.extract({
      accountId: rig.accountId,
      runId: rig.weeklyRunId,
      answerHash: answerHash('Try DentCare.'),
      text: 'Try DentCare.',
      signal: new AbortController().signal,
    });
    expect(result).toMatchObject({ fallback: false, businesses: [{ name: 'DentCare' }] });
    expect(result.costMicroUsd).toBeGreaterThan(0);
    expect(result.costMicroUsd).toBeLessThanOrEqual(
      boundOf(rig.sent[0]!, DEFAULT_MONITORING_MODELS.extraction),
    );
    expect(await rig.committed('weekly-runs')).toBe(result.costMicroUsd);
    expect(EXTRACTION_CAPS.maxInputTokens).toBe(3_000);
  });

  it('is refused like any call when the run budget is spent', async () => {
    const rig = await buildRig(1n);
    await expect(
      rig.engines.extract({
        accountId: rig.accountId,
        runId: rig.weeklyRunId,
        answerHash: answerHash('Try DentCare.'),
        text: 'Try DentCare.',
        signal: new AbortController().signal,
      }),
    ).rejects.toBeInstanceOf(SpendLimitReachedError);
    expect(rig.sent).toEqual([]);
  });
});
