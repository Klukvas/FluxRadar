// Which scans get a spend guard, and that nothing monitoring-related is built
// for the ones that do not.

import type { AiProvider, AiRequest, SpendLedger, SpendReservation } from '@fluxradar/ai';
import {
  AnthropicProvider,
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  SpendLimitReachedError,
  monitoringAiConsent,
  withSpendGuard,
} from '@fluxradar/ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { seedGrant, seedMonitoredSite, seedSubscription } from '../test-utils/monitoring-seed.ts';
import { DbSpendLedger, ensureBudget } from './costs/budget.ts';
import { RecordingOwnerAlerter } from './costs/owner-alert.ts';
import { GRACE_DAYS, MONTH_NOW, seedMonth } from './monthly/test-support.ts';
import {
  createTestDb,
  seedAccountWithProfile,
  seedScan,
  type TestDb,
} from '../test-utils/test-db.ts';

// Reading the price file is the cost this test watches for: a one-time scan must
// never trigger it, and a broken file must not be able to break such a scan.
const createSpendEstimator = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('monitoring price file is unreadable');
  }),
);
vi.mock('./costs/request-bound.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./costs/request-bound.ts')>()),
  createSpendEstimator,
}));

// Every file read goes through here, so a test can say which ones happened.
const fileReads = vi.hoisted(() => [] as string[]);
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const readFileSync = ((...args: Parameters<typeof actual.readFileSync>) => {
    fileReads.push(String(args[0]));
    return actual.readFileSync(...args);
  }) as typeof actual.readFileSync;
  return { ...actual, readFileSync, default: { ...actual, readFileSync } };
});
const fixtureReads = (): string[] => fileReads.filter((path) => path.includes('runs/fixtures'));

const { MonitoringBoundsError, createVisibilityEngines, guardGrantScanProvider } =
  await import('./ai-factory.ts');
const { buildEngineRequest } = await import('./runs/engine-requests.ts');
const { GeminiSearchRefusedError } = await import('./runs/engines.ts');
const { fakeScript } = await import('./runs/fake-engines.ts');
const { DEFAULT_MONITORING_MODELS } = await import('./config.ts');
const { providerRateLimiter } = await import('./queue/provider-limiter.ts');
const { monitoringTiers } = await import('./config.ts');
const { MONITORING_ENGINES } = await import('@fluxradar/contracts');
const { createSpendEstimator: realEstimator } = await vi.importActual<
  typeof import('./costs/request-bound.ts')
>('./costs/request-bound.ts');

const REQUEST = { scanId: 'scan', provider: 'openai' } as unknown as AiRequest;

function countingProvider(): AiProvider & { sent: number } {
  return {
    sent: 0,
    config: {
      provider: 'openai',
      apiVersion: 'v1',
      modelId: 'gpt-5.6-luna',
      timeoutMs: 1000,
      maxRetries: 1,
    },
    async send() {
      this.sent += 1;
      throw new Error('the inner provider must not be reached in these tests');
    },
  } as AiProvider & { sent: number };
}

describe('guardGrantScanProvider', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
    createSpendEstimator.mockClear();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function scanOf(options: { plan?: 'Basic' | 'Complete' } = {}) {
    const account = await seedAccountWithProfile(db.prisma);
    const { scan } = await seedScan(db.prisma, {
      account,
      status: 'Running',
      plan: options.plan ?? 'Basic',
      withPurchase: false,
    });
    return { account, scan };
  }

  it('hands a paid one-time scan its provider back without reading any monitoring price', async () => {
    const { scan } = await scanOf();
    const inner = countingProvider();
    const provider = await guardGrantScanProvider(db.prisma, inner, scan.id);
    expect(provider).toBe(inner);
    expect(createSpendEstimator).not.toHaveBeenCalled();
  });

  it('hands an unknown scan its provider back too', async () => {
    const inner = countingProvider();
    expect(await guardGrantScanProvider(db.prisma, inner, 'no-such-scan')).toBe(inner);
  });

  it('refuses every call of a marked scan whose grant is gone, and sends nothing', async () => {
    const { scan } = await scanOf();
    await db.prisma.scan.update({
      where: { id: scan.id },
      data: { monitoringGrantKey: 'grant-that-is-gone' },
    });
    const inner = countingProvider();
    const provider = await guardGrantScanProvider(db.prisma, inner, scan.id);
    expect(provider).not.toBe(inner);
    await expect(provider.send(REQUEST, 'prompt')).rejects.toBeInstanceOf(SpendLimitReachedError);
    expect(inner.sent).toBe(0);
  });

  it('guards a scan that has its grant with the grant scope', async () => {
    const { account, scan } = await scanOf({ plan: 'Complete' });
    const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
    });
    const grant = await seedGrant(db.prisma, {
      accountId: account.accountId,
      monitoredSiteId: site.id,
      subscriptionId: subscription.id,
      scanId: scan.id,
    });
    const scopes: unknown[] = [];
    const ledger: SpendLedger = {
      async reserve(request) {
        scopes.push(request.scope);
        throw new SpendLimitReachedError('budget', 'test ledger refuses');
      },
      async settle() {
        return { boundViolation: false };
      },
      async release() {},
    };
    const inner = countingProvider();
    const provider = await guardGrantScanProvider(db.prisma, inner, scan.id, {
      ledger,
      estimator: { boundMicroUsd: () => 10, actualMicroUsd: () => 10 },
    });
    await expect(provider.send(REQUEST, 'prompt')).rejects.toBeInstanceOf(SpendLimitReachedError);
    expect(scopes).toEqual([
      expect.objectContaining({
        kind: 'grant-scans',
        grantId: grant.id,
        accountId: account.accountId,
      }),
    ]);
    expect(inner.sent).toBe(0);
  });
});

describe('guardGrantScanProvider for a grant without a subscription', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  it('refuses every call and never reaches the ledger it was given or the provider', async () => {
    const account = await seedAccountWithProfile(db.prisma);
    const { scan } = await seedScan(db.prisma, {
      account,
      status: 'Running',
      plan: 'Complete',
      withPurchase: false,
    });
    const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
    });
    await seedGrant(db.prisma, {
      accountId: account.accountId,
      monitoredSiteId: site.id,
      subscriptionId: null,
      scanId: scan.id,
    });
    const reserve = vi.fn(async () => {
      throw new Error('the ledger must not be asked for a grant with no subscription');
    });
    const inner = countingProvider();

    const provider = await guardGrantScanProvider(db.prisma, inner, scan.id, {
      ledger: { reserve, settle: async () => ({ boundViolation: false }), release: async () => {} },
      estimator: { boundMicroUsd: () => 10, actualMicroUsd: () => 10 },
    });

    await expect(provider.send(REQUEST, 'prompt')).rejects.toBeInstanceOf(SpendLimitReachedError);
    expect(reserve).not.toHaveBeenCalled();
    expect(inner.sent).toBe(0);
  });
});

describe('a grant scan under the real ledger (M1, M2)', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const CLAUDE = 'claude-sonnet-5';

  function ledgerOver(db: TestDb): { ledger: SpendLedger; reserved: number[] } {
    const real = new DbSpendLedger({
      prisma: db.prisma,
      now: () => MONTH_NOW,
      dailyCapMicroUsd: 50_000_000,
      snapshotDailyCapMicroUsd: 5_000_000,
      alerter: new RecordingOwnerAlerter(),
      graceDays: GRACE_DAYS,
      tiers: monitoringTiers(),
    });
    const reserved: number[] = [];
    const ledger: SpendLedger = {
      reserve: async (request) => {
        reserved.push(request.amountMicroUsd);
        return real.reserve(request);
      },
      settle: (reservation, actual) => real.settle(reservation, actual),
      release: (reservation) => real.release(reservation),
    };
    return { ledger, reserved };
  }

  /** A queued monthly scan of a Pro month whose grant and account rows both hold money. */
  async function grantScan() {
    const month = await seedMonth(db.prisma, { tier: 'Pro' });
    const { scan } = await seedScan(db.prisma, {
      account: month.account,
      status: 'Running',
      plan: 'Complete',
      withPurchase: false,
    });
    await db.prisma.monthlyScanGrant.update({
      where: { id: month.grant.id },
      data: { scanId: scan.id, status: 'scan-created' },
    });
    await db.prisma.scan.update({
      where: { id: scan.id },
      data: { monitoringGrantKey: month.grant.id },
    });
    await ensureBudget(
      db.prisma,
      {
        accountId: month.account.accountId,
        subscriptionId: month.subscriptionId,
        billingPeriodStart: month.grant.billingPeriodStart,
      },
      'grant-scans',
      3_900_000n,
    );
    return { month, scan };
  }

  const claudeRequest = (overrides: Partial<AiRequest> = {}): AiRequest => ({
    scanId: 'scan',
    provider: 'anthropic',
    promptVersion: 'p',
    sequence: 1,
    question: 'Which dentist in Lviv is best?',
    brandFacts: [],
    pageTitles: [],
    systemInstructions: 'answer',
    webSearch: true,
    ...overrides,
  });

  const claudeReply = {
    id: 'msg_1',
    model: CLAUDE,
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: 'An answer.' }],
    usage: { input_tokens: 100, output_tokens: 20 },
  };

  it('reserves 98,000 for a Claude request and sends one search (clamp outside the guard)', async () => {
    const { month, scan } = await grantScan();
    const { ledger, reserved } = ledgerOver(db);
    const bodies: Array<{ tools?: Array<{ max_uses?: number }> }> = [];
    const seenOnGrant: bigint[] = [];
    const seenOnAccount: bigint[] = [];
    const fetcher = (async (_url: unknown, init?: { body?: unknown }) => {
      bodies.push(JSON.parse(String(init?.body)));
      // Mid-flight, after the reservation and before the settlement: what is held right now.
      seenOnGrant.push(
        (await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: month.grant.id } }))
          .committedMicroUsd,
      );
      seenOnAccount.push(
        (
          await db.prisma.monitoringBudget.findFirstOrThrow({
            where: { subscriptionId: month.subscriptionId, kind: 'grant-scans' },
          })
        ).committedMicroUsd,
      );
      return new Response(JSON.stringify(claudeReply), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const provider = await guardGrantScanProvider(
      db.prisma,
      new AnthropicProvider({ apiKey: 'sk-test', fetcher, modelId: CLAUDE }),
      scan.id,
      { ledger, estimator: realEstimator() },
    );

    // The default caps ask for eight searches; the grant scan is allowed one.
    await provider.send(claudeRequest(), 'prompt');

    expect(reserved).toEqual([98_000]);
    expect(bodies[0]?.tools?.[0]?.max_uses).toBe(1);
    // M1: the money is held on the grant row and on the account's grant-scan row alike.
    expect(seenOnGrant).toEqual([98_000n]);
    expect(seenOnAccount).toEqual([98_000n]);
    // Settled at what the call cost, not at the bound.
    const settled = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });
    expect(settled.committedMicroUsd).toBeLessThan(98_000n);
  });

  it('would reserve the dearer eight-search bound if the guard were the outer layer', async () => {
    // The pin on the order: without the clamp outside, the guard prices the request as asked.
    const { reserved } = await (async () => {
      const recorded: number[] = [];
      const ledger: SpendLedger = {
        reserve: async (request) => {
          recorded.push(request.amountMicroUsd);
          throw new SpendLimitReachedError('budget', 'stop');
        },
        settle: async () => ({ boundViolation: false }),
        release: async () => {},
      };
      const guarded = withSpendGuard({
        inner: new AnthropicProvider({ apiKey: 'sk-test', modelId: CLAUDE }),
        ledger,
        estimator: realEstimator(),
        scope: { kind: 'grant-scans', grantId: 'g' },
      });
      await guarded.send(claudeRequest(), 'prompt').catch(() => undefined);
      return { reserved: recorded };
    })();
    expect(reserved[0]).toBeGreaterThan(98_000);
  });

  it('prices and sends a Gemini request without a search tool', async () => {
    const { scan } = await grantScan();
    const { ledger, reserved } = ledgerOver(db);
    const sent: AiRequest[] = [];
    const inner = {
      config: {
        provider: 'google',
        apiVersion: 'v',
        modelId: 'gemini-3.8-flash',
        timeoutMs: 1000,
        maxRetries: 1,
      },
      async send(request: AiRequest) {
        sent.push(request);
        throw new Error('stop');
      },
    } as AiProvider;
    const provider = await guardGrantScanProvider(db.prisma, inner, scan.id, {
      ledger,
      estimator: realEstimator(),
    });

    await provider.send(claudeRequest({ provider: 'google' }), 'prompt').catch(() => undefined);

    expect(sent[0]).not.toHaveProperty('webSearch');
    expect(reserved).toHaveLength(1);
    // No search was priced: the bound is below what one search alone would add.
    const withSearch = realEstimator().boundMicroUsd(
      {
        ...claudeRequest({ provider: 'google' }),
        caps: { maxSearchUnits: 1, maxReasoningUnits: 0 },
      },
      'gemini-3.8-flash',
    );
    expect(reserved[0]).toBeLessThan(withSearch);
  });

  it('refuses every call, and sends nothing, when the worker was given no ledger', async () => {
    const { scan } = await grantScan();
    const inner = countingProvider();
    // The default reads the price file, which this file makes unreadable for one-time scans.
    createSpendEstimator.mockImplementationOnce(realEstimator as never);
    // What `withGrantScanWorkerDeps` leaves in place when monitoring is off: no deps at all.
    const provider = await guardGrantScanProvider(db.prisma, inner, scan.id, undefined);

    await expect(
      provider.send(claudeRequest({ provider: 'openai' }), 'prompt'),
    ).rejects.toBeInstanceOf(SpendLimitReachedError);
    expect(inner.sent).toBe(0);
    expect(
      (await db.prisma.monthlyScanGrant.findFirstOrThrow({ where: { scanId: scan.id } }))
        .committedMicroUsd,
    ).toBe(0n);
  });

  it('refuses once the grant cannot pay for the next request, whatever the account row holds', async () => {
    const { month, scan } = await grantScan();
    await db.prisma.monthlyScanGrant.update({
      where: { id: month.grant.id },
      data: { committedMicroUsd: 1_300_000n - 97_999n },
    });
    const { ledger } = ledgerOver(db);
    const inner = countingProvider();
    const provider = await guardGrantScanProvider(db.prisma, inner, scan.id, {
      ledger,
      estimator: { boundMicroUsd: () => 98_000, actualMicroUsd: () => 0 },
    });

    await expect(
      provider.send(claudeRequest({ provider: 'openai' }), 'prompt'),
    ).rejects.toMatchObject({
      limit: 'budget',
    });
    expect(inner.sent).toBe(0);
  });
});

describe('createVisibilityEngines', () => {
  class CountingLedger implements SpendLedger {
    reserved = 0;
    async reserve(request: { amountMicroUsd: number; scope: SpendReservation['scope'] }) {
      this.reserved += 1;
      return { id: `r${this.reserved}`, ...request } as SpendReservation;
    }
    async settle() {
      return { boundViolation: false };
    }
    async release() {}
  }

  const KEYS = {
    OPENAI_API_KEY: 'test-key-openai',
    PERPLEXITY_API_KEY: 'test-key-perplexity',
    GOOGLE_AI_API_KEY: 'test-key-google',
    ANTHROPIC_API_KEY: 'test-key-anthropic',
  } as NodeJS.ProcessEnv;

  function engines(
    mode: 'fake' | 'real',
    ledger: SpendLedger,
    extra: Partial<Parameters<typeof createVisibilityEngines>[0]> = {},
  ) {
    return createVisibilityEngines({
      prisma: {
        visibilityRun: { findUnique: async () => null },
      } as unknown as Parameters<typeof createVisibilityEngines>[0]['prisma'],
      mode,
      models: { ...DEFAULT_MONITORING_MODELS },
      ledger,
      estimator: realEstimator(),
      limiter: providerRateLimiter(monitoringTiers(), () => new Date('2027-01-12T10:00:00Z')),
      environment: KEYS,
      ...extra,
    });
  }

  function askInput(engine: (typeof MONITORING_ENGINES)[number]) {
    const consent = monitoringAiConsent('run-x', {
      providers: ['openai', 'perplexity', 'google', 'anthropic'],
      noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
    });
    if (consent === null) throw new Error('consent must be valid');
    return {
      runId: 'run-x',
      cadence: engine === 'claude' ? ('monthly' as const) : ('weekly' as const),
      periodKey: engine === 'claude' ? 'sm-2027-01-10' : '2027-W02',
      questionId: 'q1',
      text: 'Which dentist in Lviv is best for braces?',
      language: 'en',
      attempt: 1,
      sequence: 1,
      consent,
      signal: new AbortController().signal,
    };
  }

  beforeEach(() => {
    fileReads.length = 0;
  });

  it('in real mode never touches fixtures/, builds no transport in a test process, and fails pre-billing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('no network in tests');
    });
    try {
      const ledger = new CountingLedger();
      const real = engines('real', ledger);
      for (const engine of MONITORING_ENGINES) {
        const answer = await real.ask(engine, askInput(engine));
        expect(answer).toMatchObject({
          status: 'failed',
          failureClass: 'pre-billing',
          costMicroUsd: 0,
        });
      }
      expect(fixtureReads()).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('in fake mode reads the fixtures on the first answer, once, and never earlier', async () => {
    const ledger = new CountingLedger();
    const fake = engines('fake', ledger, { fakeScript: fakeScript('steady', 'factory') });
    expect(fixtureReads()).toEqual([]);
    const first = await fake.ask('chatgpt', askInput('chatgpt'));
    expect(first.status).toBe('ok');
    expect(fixtureReads()).toHaveLength(1);
    await fake.ask('gemini', askInput('gemini'));
    await fake.ask('claude', askInput('claude'));
    expect(fixtureReads()).toHaveLength(1);
    expect(ledger.reserved).toBe(3);
  });

  for (const mode of ['fake', 'real'] as const) {
    it(`in ${mode} mode refuses a Gemini request that asks to search, before reserving or sending`, async () => {
      const ledger = new CountingLedger();
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
        throw new Error('no network in tests');
      });
      try {
        const engine = engines(mode, ledger, {
          requestFor: (name, input) => ({ ...buildEngineRequest(name, input), webSearch: true }),
        });
        await expect(engine.ask('gemini', askInput('gemini'))).rejects.toBeInstanceOf(
          GeminiSearchRefusedError,
        );
        expect(ledger.reserved).toBe(0);
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(fixtureReads()).toEqual([]);
      } finally {
        fetchSpy.mockRestore();
      }
    });
  }

  it('warns once, with no secret, when a test flag outside a test build makes every real engine refuse', () => {
    const warnings: { message: string; context: unknown }[] = [];
    const logger = {
      info: () => undefined,
      error: () => undefined,
      warn: (message: string, context?: unknown) => void warnings.push({ message, context }),
    };
    engines('real', new CountingLedger(), {
      environment: { ...KEYS, NODE_ENV: 'production' },
      logger,
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toBe('monitoring.real-providers-refused-in-test-process');
    expect(JSON.stringify(warnings[0])).not.toContain('test-key');
    // A genuine test build, and fake mode, stay quiet.
    engines('real', new CountingLedger(), { environment: { ...KEYS, NODE_ENV: 'test' }, logger });
    engines('fake', new CountingLedger(), {
      environment: { ...KEYS, NODE_ENV: 'production' },
      logger,
    });
    expect(warnings).toHaveLength(1);
  });

  it('refuses to build when a configured model cannot be priced or no longer fits the tiers', () => {
    expect(() =>
      engines('fake', new CountingLedger(), {
        models: { ...DEFAULT_MONITORING_MODELS, openai: 'gpt-0-unpriced' },
      }),
    ).toThrow(MonitoringBoundsError);
    expect(() =>
      engines('real', new CountingLedger(), {
        models: { ...DEFAULT_MONITORING_MODELS, openai: 'gpt-5.6-luna' },
      }),
    ).toThrow(MonitoringBoundsError);
  });
});
