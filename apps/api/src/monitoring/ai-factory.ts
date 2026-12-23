// AI providers for monitoring work.
//
// A monthly grant scan is an ordinary scan, but the money behind it is the
// subscription's, not a purchase's: every provider call it makes is reserved
// against the grant's budget before it is sent. This is where that guard is put
// on. A scan with no grant gets its provider back untouched, so the paid and
// free scan paths are exactly what they were.

import type { PrismaClient } from '@prisma/client';
import {
  FailClosedSpendLedger,
  OpenAiProvider,
  RoutingAiProvider,
  UnconfiguredProvider,
  mockRoutingProvider,
  withSpendGuard,
  type AiProvider,
  type SpendEstimator,
  type SpendGuardEvent,
  type SpendLedger,
} from '@fluxradar/ai';

import { readIntegrationConfig } from '../integrations/config.ts';
import type { MonitoringEnv, MonitoringProviderMode } from './config.ts';
import { createSpendEstimator } from './costs/request-bound.ts';
import { fakeGenerationFixtures } from './fake-generation-answers.ts';
import { RateLimitedProvider, type ProviderRateLimiter } from './queue/provider-limiter.ts';

export interface GrantSpendDeps {
  readonly ledger: SpendLedger;
  readonly estimator: SpendEstimator;
  readonly onEvent?: (event: SpendGuardEvent) => void;
}

/** Until the budgets package supplies the database ledger, a grant scan cannot spend. */
export function defaultGrantSpendDeps(): GrantSpendDeps {
  return { ledger: new FailClosedSpendLedger(), estimator: createSpendEstimator() };
}

/** Prices nothing: it only lets a request reach a ledger that refuses it. */
const REFUSED_ESTIMATOR: SpendEstimator = {
  boundMicroUsd: () => 1,
  actualMicroUsd: () => 0,
};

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
    return withSpendGuard({
      inner,
      ledger: new FailClosedSpendLedger(),
      estimator: REFUSED_ESTIMATOR,
      scope: { kind: 'grant-scans' },
    });
  }
  const deps = spend ?? defaultGrantSpendDeps();
  return withSpendGuard({
    inner,
    ledger: deps.ledger,
    estimator: deps.estimator,
    scope: {
      kind: 'grant-scans',
      grantId: grant.id,
      accountId: grant.accountId,
      ...(grant.subscriptionId === null ? {} : { subscriptionId: grant.subscriptionId }),
    },
    ...(deps.onEvent === undefined ? {} : { onEvent: deps.onEvent }),
  });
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
