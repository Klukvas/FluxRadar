// AI providers for monitoring work.
//
// A monthly grant scan is an ordinary scan, but the money behind it is the
// subscription's, not a purchase's: every provider call it makes is reserved
// against the grant's budget before it is sent. This is where that guard is put
// on. A scan with no grant gets its provider back untouched, so the paid and
// free scan paths are exactly what they were.

import type { PrismaClient } from '@prisma/client';
import {
  AnthropicProvider,
  FailClosedSpendLedger,
  GeminiProvider,
  OpenAiProvider,
  PerplexityAgentProvider,
  RoutingAiProvider,
  UnconfiguredProvider,
  mockRoutingProvider,
  withSpendGuard,
  type AiProvider,
  type AiProviderName,
  type SpendEstimator,
  type SpendGuardEvent,
  type SpendLedger,
} from '@fluxradar/ai';
import type { MonitoringEngine } from '@fluxradar/contracts';

import { stdoutLogger, type ApiLogger } from '../http/logger.ts';
import { readIntegrationConfig, type IntegrationConfig } from '../integrations/config.ts';
import {
  monitoringPrices,
  monitoringTiers,
  type MonitoringEnv,
  type MonitoringProviderMode,
} from './config.ts';
import { createPriceTable } from './costs/pricing.ts';
import { createSpendEstimator } from './costs/request-bound.ts';
import { fakeGenerationFixtures } from './fake-generation-answers.ts';
import { GrantScanCapsProvider } from './monthly/grant-capabilities.ts';
import { RateLimitedProvider, type ProviderRateLimiter } from './queue/provider-limiter.ts';
import {
  ENGINE_MODEL_KEY,
  ENGINE_PROVIDER,
  MonitoringBoundsError,
  checkEngineBounds,
} from './runs/engine-requests.ts';
import {
  createEngines,
  type EngineAskInput,
  type EngineProviderSource,
  type EnginesDeps,
  type VisibilityEngines,
} from './runs/engines.ts';
import {
  FakeAnswerProvider,
  FakeExtractionProvider,
  fakeScript,
  lazyFakeFixtures,
  type FakeBrand,
  type FakeEngineScript,
} from './runs/fake-engines.ts';

export { MonitoringBoundsError };
export {
  GRANT_SCAN_REQUEST_BOUND_MICRO_USD,
  GrantScanCapsProvider,
  clampGrantScanRequest,
} from './monthly/grant-capabilities.ts';

export interface GrantSpendDeps {
  readonly ledger: SpendLedger;
  readonly estimator: SpendEstimator;
  readonly onEvent?: (event: SpendGuardEvent) => void;
  /**
   * The operator's own ceiling on a grant scan's requests (`MONITORING_SCAN_AI_REQUEST_LIMIT`),
   * or null for none. It joins the plan's and the grant's limits in a minimum.
   */
  readonly requestLimit?: number | null;
}

/** Without the wiring's database ledger (monitoring off, or models that do not fit the grant budgets) a grant scan cannot spend. */
export function defaultGrantSpendDeps(): GrantSpendDeps {
  return { ledger: new FailClosedSpendLedger(), estimator: createSpendEstimator() };
}

/** Prices nothing: it only lets a request reach a ledger that refuses it. */
const REFUSED_ESTIMATOR: SpendEstimator = {
  boundMicroUsd: () => 1,
  actualMicroUsd: () => 0,
};

/** A grant scan's provider that refuses every call, clamped like the others. */
function refusingGrantScanProvider(inner: AiProvider): AiProvider {
  return new GrantScanCapsProvider(
    withSpendGuard({
      inner,
      ledger: new FailClosedSpendLedger(),
      estimator: REFUSED_ESTIMATOR,
      scope: { kind: 'grant-scans' },
    }),
  );
}

/**
 * The provider a scan must use. A scan with no monitoring link gets its provider
 * back untouched, and nothing monitoring-related is read or built for it.
 *
 * A scan that carries the grant marker is never untouched: with its grant it is
 * guarded by the grant's budget, and without one (the row is gone) every paid
 * call is refused. "No grant" must not read as "no limit".
 */
export async function guardGrantScanProvider(
  prisma: PrismaClient,
  inner: AiProvider,
  scanId: string,
  spend?: GrantSpendDeps,
): Promise<AiProvider> {
  const scan = await prisma.scan.findUnique({
    where: { id: scanId },
    select: {
      monitoringGrantKey: true,
      monthlyScanGrant: { select: { id: true, accountId: true, subscriptionId: true } },
    },
  });
  if (scan === null) return inner;
  const grant = scan.monthlyScanGrant;
  if (grant === null) {
    if (scan.monitoringGrantKey === null) return inner;
    return refusingGrantScanProvider(inner);
  }
  // A grant whose subscription is gone has no account budget to reserve against, and the
  // ledger would have to guess a scope. Refusing here says so without sending anything.
  if (grant.subscriptionId === null) return refusingGrantScanProvider(inner);
  const deps = spend ?? defaultGrantSpendDeps();
  // The clamp is the OUTER layer: the guard prices the request it is handed, and what it
  // prices must be what the adapter sends (one search, no reasoning, D-C66).
  return new GrantScanCapsProvider(
    withSpendGuard({
      inner,
      ledger: deps.ledger,
      estimator: deps.estimator,
      scope: {
        kind: 'grant-scans',
        grantId: grant.id,
        accountId: grant.accountId,
        subscriptionId: grant.subscriptionId,
      },
      ...(deps.onEvent === undefined ? {} : { onEvent: deps.onEvent }),
    }),
  );
}

export interface MonitoringProviderOptions {
  readonly mode: MonitoringProviderMode;
  readonly models: MonitoringEnv['models'];
  /** Every call waits its turn here, and a 429 backs the provider off. */
  readonly limiter: ProviderRateLimiter;
  /** Where the OpenAI key comes from; the process environment when omitted. */
  readonly environment?: NodeJS.ProcessEnv;
}

function isTestProcess(environment: NodeJS.ProcessEnv): boolean {
  return environment.NODE_ENV === 'test' || environment.VITEST === 'true';
}

/**
 * The provider monitoring's own calls (question generation today, the cheap-model
 * drafts and extractions later) go through. Whatever answers, the call first waits
 * for the provider's rate limit: a burst of customers must not turn into a burst
 * of 429s that cost a retry and a penalty.
 *
 * Without a key the provider refuses (never an invented answer), and a test
 * process never builds a real transport, whatever its environment holds.
 */
export function createMonitoringProvider(options: MonitoringProviderOptions): AiProvider {
  const environment = options.environment ?? process.env;
  const modelId = options.models.draft;
  const inner: AiProvider =
    options.mode === 'fake'
      ? mockRoutingProvider(fakeGenerationFixtures(), ['openai'], { modelIds: { openai: modelId } })
      : new RoutingAiProvider([openAiOrRefusal(modelId, environment)]);
  return new RateLimitedProvider(inner, options.limiter);
}

function openAiOrRefusal(modelId: string, environment: NodeJS.ProcessEnv): AiProvider {
  const { openAiApiKey } = readIntegrationConfig(environment);
  if (openAiApiKey === null || isTestProcess(environment)) {
    return new UnconfiguredProvider('openai', modelId, 'v1', 'OpenAI');
  }
  return new OpenAiProvider({ apiKey: openAiApiKey, modelId });
}

// ---------------------------------------------------------------------------
// The engines a visibility run asks
// ---------------------------------------------------------------------------

export interface VisibilityEnginesOptions {
  readonly prisma: PrismaClient;
  readonly mode: MonitoringProviderMode;
  readonly models: MonitoringEnv['models'];
  /** Every call, answer or extraction, waits its turn here before it reserves money. */
  readonly limiter: ProviderRateLimiter;
  /** The database ledger every call is reserved against and settled on. */
  readonly ledger: SpendLedger;
  readonly estimator?: SpendEstimator;
  readonly onSpendEvent?: (event: SpendGuardEvent) => void;
  /** Test seam: see EnginesDeps.requestFor. */
  readonly requestFor?: EnginesDeps['requestFor'];
  /** Where the provider keys come from; the process environment when omitted. */
  readonly environment?: NodeJS.ProcessEnv;
  /** 'fake' mode only; the `steady` script when omitted. */
  readonly fakeScript?: FakeEngineScript;
  /** Where a startup warning goes; the process's stdout/stderr logger when omitted. */
  readonly logger?: ApiLogger;
}

const DISPLAY_NAME: Readonly<Record<AiProviderName, string>> = {
  openai: 'OpenAI',
  perplexity: 'Perplexity',
  google: 'Google',
  anthropic: 'Anthropic',
};

/**
 * The real adapter for an engine, or a refusal when its key is absent. A test
 * process never builds a real transport, whatever its environment holds.
 */
function realProvider(
  name: AiProviderName,
  modelId: string,
  keys: IntegrationConfig,
  testProcess: boolean,
): AiProvider {
  const apiKey =
    name === 'openai'
      ? keys.openAiApiKey
      : name === 'perplexity'
        ? keys.perplexityApiKey
        : name === 'google'
          ? keys.googleAiApiKey
          : keys.anthropicApiKey;
  if (apiKey === null || testProcess) {
    return new UnconfiguredProvider(name, modelId, 'v1', DISPLAY_NAME[name]);
  }
  switch (name) {
    case 'openai':
      return new OpenAiProvider({ apiKey, modelId });
    case 'perplexity':
      // The Agent API adapter, not the retired Sonar one; no endpoint setting is read.
      return new PerplexityAgentProvider({ apiKey, modelId });
    case 'google':
      return new GeminiProvider({ apiKey, modelId });
    case 'anthropic':
      return new AnthropicProvider({ apiKey, modelId });
  }
}

function hasAnyProviderKey(keys: IntegrationConfig): boolean {
  return [keys.openAiApiKey, keys.perplexityApiKey, keys.googleAiApiKey, keys.anthropicApiKey].some(
    (key) => key !== null,
  );
}

function realProviderSource(
  models: MonitoringEnv['models'],
  environment: NodeJS.ProcessEnv,
  logger: ApiLogger,
): EngineProviderSource {
  const keys = readIntegrationConfig(environment);
  // An explicit environment cannot switch a test process into building real
  // transports: the process's own environment counts too.
  const testProcess = isTestProcess(environment) || isTestProcess(process.env);
  // Every engine then refuses without a word. When the cause is a stray test
  // flag outside a test build (NODE_ENV is not `test`), say so once, so a
  // production start that never answers is not a mystery. No value is logged.
  const nodeEnv = environment.NODE_ENV ?? process.env.NODE_ENV;
  if (testProcess && nodeEnv !== 'test' && hasAnyProviderKey(keys)) {
    logger.warn('monitoring.real-providers-refused-in-test-process', {
      nodeEnv: nodeEnv ?? null,
      vitestFlag: environment.VITEST === 'true' || process.env.VITEST === 'true',
    });
  }
  const answers = new Map<MonitoringEngine, AiProvider>();
  const extraction = realProvider('openai', models.extraction, keys, testProcess);
  return {
    async forAnswer(engine: MonitoringEngine): Promise<AiProvider> {
      let provider = answers.get(engine);
      if (provider === undefined) {
        provider = realProvider(
          ENGINE_PROVIDER[engine],
          models[ENGINE_MODEL_KEY[engine]],
          keys,
          testProcess,
        );
        answers.set(engine, provider);
      }
      return provider;
    },
    async forExtraction(): Promise<AiProvider> {
      return extraction;
    },
  };
}

const BRAND_CACHE_LIMIT = 500;

/**
 * Fake mode: scripted answers rendered with the real site's name and domain, so
 * QA dashboards read like a customer's. The fixture file is read on the first
 * answer, never here.
 */
function fakeProviderSource(
  prisma: PrismaClient,
  models: MonitoringEnv['models'],
  script: FakeEngineScript,
): EngineProviderSource {
  const fixtures = lazyFakeFixtures();
  const brands = new Map<string, FakeBrand>();
  async function brandOf(runId: string): Promise<FakeBrand> {
    const known = brands.get(runId);
    if (known !== undefined) return known;
    const run = await prisma.visibilityRun.findUnique({
      where: { id: runId },
      select: {
        monitoredSite: { select: { domain: true, siteProfile: { select: { name: true } } } },
      },
    });
    const site = run?.monitoredSite;
    const brand: FakeBrand = {
      name: site?.siteProfile.name ?? 'Example Brand',
      domain: site?.domain ?? 'example.test',
    };
    if (brands.size >= BRAND_CACHE_LIMIT) brands.clear();
    brands.set(runId, brand);
    return brand;
  }
  return {
    async forAnswer(engine: MonitoringEngine, input: EngineAskInput): Promise<AiProvider> {
      return new FakeAnswerProvider({
        script,
        provider: ENGINE_PROVIDER[engine],
        modelId: models[ENGINE_MODEL_KEY[engine]],
        fixtures,
        context: {
          engine,
          cadence: input.cadence,
          periodKey: input.periodKey,
          questionId: input.questionId,
          attempt: input.attempt,
          language: input.language,
          brand: input.subject ?? (await brandOf(input.runId)),
        },
      });
    },
    async forExtraction(): Promise<AiProvider> {
      return new FakeExtractionProvider({ script, modelId: models.extraction, fixtures });
    },
  };
}

/**
 * Builds the engines a visibility run asks. Refuses to build (throws
 * {@link MonitoringBoundsError}) when the configured models cannot be priced or
 * their worst case no longer fits the tier budgets (D-C55); the caller starts
 * no scheduler or worker then.
 */
export function createVisibilityEngines(options: VisibilityEnginesOptions): VisibilityEngines {
  checkEngineBounds({
    models: options.models,
    tiers: monitoringTiers(),
    prices: createPriceTable(monitoringPrices().models),
  });
  const environment = options.environment ?? process.env;
  const providers =
    options.mode === 'fake'
      ? fakeProviderSource(
          options.prisma,
          options.models,
          options.fakeScript ?? fakeScript('steady'),
        )
      : realProviderSource(options.models, environment, options.logger ?? stdoutLogger);
  return createEngines({
    prisma: options.prisma,
    limiter: options.limiter,
    ledger: options.ledger,
    estimator: options.estimator ?? createSpendEstimator(),
    providers,
    ...(options.onSpendEvent === undefined ? {} : { onSpendEvent: options.onSpendEvent }),
    // The seam exists to prove the guards hold when the builder is wrong; a
    // process that is not a test never takes a replacement request builder.
    ...(options.requestFor === undefined ||
    (!isTestProcess(environment) && !isTestProcess(process.env))
      ? {}
      : { requestFor: options.requestFor }),
    ...(options.logger === undefined ? {} : { logger: options.logger }),
  });
}
