// The extraction cache, on PostgreSQL: one extraction serves every brand of an
// account, a new extractor version replaces the old row, and an account never
// reads another account's.

import {
  CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  type AiProvider,
  type AiRequest,
  type NormalizedAiResponse,
} from '@fluxradar/ai';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import { fixedClock } from '../clock.ts';
import { DEFAULT_MONITORING_MODELS, monitoringTiers } from '../config.ts';
import { DbSpendLedger, ensureBudget } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { createSpendEstimator } from '../costs/request-bound.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import { silentLogger } from '../../http/logger.ts';
import { answerHash } from './answer-json.ts';
import { createEngines, type EnginesDeps, type ExtractionInput } from './engines.ts';
import { EXTRACTOR_VERSION } from './extraction.ts';

const PERIOD_START = new Date('2027-01-10T12:00:00Z');
const NOW = '2027-01-12T10:00:00Z';
const REPLY =
  '{"businesses":[{"name":"DentCare","domain":"dentcare.test"}],"sources":["https://a.test/x"]}';

let db: TestDb;
const clock = fixedClock(NOW);
const sent: AiRequest[] = [];

const provider: AiProvider = {
  config: {
    provider: 'openai',
    apiVersion: 'v1',
    modelId: DEFAULT_MONITORING_MODELS.extraction,
    timeoutMs: 1000,
    maxRetries: 1,
  },
  async send(request) {
    sent.push(request);
    return {
      provider: 'openai',
      apiVersion: 'v1',
      modelId: DEFAULT_MONITORING_MODELS.extraction,
      requestId: 'req',
      requestIdSource: 'provider',
      createdAt: '2026-01-01T00:00:00.000Z',
      rawText: REPLY,
      citations: [],
      usage: { inputTokens: 700, outputTokens: 60, totalTokens: 760 },
      usageSource: 'provider',
      finishReason: 'stop',
    } as NormalizedAiResponse;
  },
};

function engines(options: Pick<EnginesDeps, 'logger'> = { logger: silentLogger }) {
  const tiers = monitoringTiers();
  return createEngines({
    prisma: db.prisma,
    ledger: new DbSpendLedger({
      prisma: db.prisma,
      now: clock.now,
      dailyCapMicroUsd: 50_000_000,
      snapshotDailyCapMicroUsd: 5_000_000,
      alerter: new RecordingOwnerAlerter(),
      graceDays: 7,
      tiers,
    }),
    estimator: createSpendEstimator(),
    limiter: providerRateLimiter(tiers, clock.now),
    providers: { forAnswer: async () => provider, forExtraction: async () => provider },
    ...options,
  });
}

/** An account with a subscription, two brands (sites), a run for each, and consent. */
async function accountWithTwoBrands() {
  const prisma = db.prisma;
  const account = await seedAccountWithProfile(prisma);
  const subscription = await seedSubscription(prisma, {
    accountId: account.accountId,
    tier: 'Pro',
    currentPeriodStart: PERIOD_START,
  });
  await ensureBudget(
    prisma,
    {
      accountId: account.accountId,
      subscriptionId: subscription.id,
      billingPeriodStart: PERIOD_START,
    },
    'weekly-runs',
    1_000_000_000n,
  );
  await prisma.monitoringConsent.create({
    data: {
      accountId: account.accountId,
      providersJson: JSON.stringify(['openai', 'perplexity', 'google', 'anthropic']),
      noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
      acceptedAt: new Date(NOW),
    },
  });
  const runs: string[] = [];
  for (const domain of ['https://first-brand.test', 'https://second-brand.test']) {
    const profile = await prisma.siteProfile.create({
      data: { accountId: account.accountId, name: `Brand ${domain}`, domain },
    });
    const site = await seedMonitoredSite(prisma, {
      accountId: account.accountId,
      siteProfileId: profile.id,
      subscriptionId: subscription.id,
      domain,
    });
    const run = await prisma.visibilityRun.create({
      data: {
        monitoredSiteId: site.id,
        accountId: account.accountId,
        subscriptionId: subscription.id,
        cadence: 'weekly',
        periodKey: '2027-W02',
        billingPeriodStart: PERIOD_START,
        scheduledFor: new Date(NOW),
        // A run with no plan has no money of its own (D-C35).
        plannedAnswers: 100,
        extraRequestsCap: 10,
      },
    });
    runs.push(run.id);
  }
  return { accountId: account.accountId, runs };
}

const ANSWER_TEXT = 'Try DentCare (dentcare.test).';
const OTHER_ANSWER_TEXT = 'Try DentCare (dentcare.test), or ask a friend.';

function inputOf(accountId: string, runId: string, text = ANSWER_TEXT): ExtractionInput {
  return {
    accountId,
    runId,
    answerHash: answerHash(text),
    text,
    signal: new AbortController().signal,
  };
}

beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db.cleanup();
});
beforeEach(() => {
  sent.length = 0;
});

describe('extraction cache', () => {
  it('serves a second brand of the same account from the first brands result, for free', async () => {
    const { accountId, runs } = await accountWithTwoBrands();
    const first = await engines().extract(inputOf(accountId, runs[0]!));
    const second = await engines().extract(inputOf(accountId, runs[1]!));
    expect(first).toMatchObject({ fallback: false, businesses: [{ name: 'DentCare' }] });
    expect(first.costMicroUsd).toBeGreaterThan(0);
    expect(second).toMatchObject({
      fallback: false,
      businesses: first.businesses,
      sourceDomains: first.sourceDomains,
      costMicroUsd: 0,
    });
    expect(sent).toHaveLength(1);
    const rows = await db.prisma.extractionCache.findMany({ where: { accountId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      answerHash: answerHash(ANSWER_TEXT),
      extractorVersion: EXTRACTOR_VERSION,
      modelId: DEFAULT_MONITORING_MODELS.extraction,
      costMicroUsd: first.costMicroUsd,
    });
  });

  it('extracts again, and replaces the row, when the cached version is not the current one', async () => {
    const { accountId, runs } = await accountWithTwoBrands();
    await db.prisma.extractionCache.create({
      data: {
        accountId,
        answerHash: answerHash(ANSWER_TEXT),
        extractorVersion: 'monitoring-extraction-v0',
        resultJson: JSON.stringify({
          businesses: [{ name: 'Stale', domain: null }],
          sourceDomains: [],
        }),
        modelId: 'old-model',
        costMicroUsd: 1,
      },
    });
    const result = await engines().extract(inputOf(accountId, runs[0]!));
    expect(result.businesses).toEqual([{ name: 'DentCare', domain: 'dentcare.test' }]);
    expect(sent).toHaveLength(1);
    const rows = await db.prisma.extractionCache.findMany({ where: { accountId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.extractorVersion).toBe(EXTRACTOR_VERSION);
    expect(rows[0]?.modelId).toBe(DEFAULT_MONITORING_MODELS.extraction);
  });

  it('never reads another accounts cache, and a different answer is a different row', async () => {
    const one = await accountWithTwoBrands();
    const two = await accountWithTwoBrands();
    await engines().extract(inputOf(one.accountId, one.runs[0]!));
    await engines().extract(inputOf(two.accountId, two.runs[0]!));
    await engines().extract(inputOf(two.accountId, two.runs[0]!, OTHER_ANSWER_TEXT));
    expect(sent).toHaveLength(3);
  });

  it('spends nothing for a run that is not the accounts own', async () => {
    const one = await accountWithTwoBrands();
    const two = await accountWithTwoBrands();
    const result = await engines().extract(inputOf(one.accountId, two.runs[0]!, OTHER_ANSWER_TEXT));
    expect(result).toMatchObject({ fallback: true, costMicroUsd: 0 });
    expect(sent).toEqual([]);
  });
});

describe('extraction cache writes', () => {
  it('survives parallel writes of one key: no rejection, one row, every caller gets its lists', async () => {
    const { accountId, runs } = await accountWithTwoBrands();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => engines().extract(inputOf(accountId, runs[0]!))),
    );
    for (const result of results) {
      expect(result).toMatchObject({ fallback: false, businesses: [{ name: 'DentCare' }] });
    }
    const rows = await db.prisma.extractionCache.findMany({ where: { accountId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.extractorVersion).toBe(EXTRACTOR_VERSION);
  });

  it('never overwrites a row written by a newer extractor version', async () => {
    const { accountId, runs } = await accountWithTwoBrands();
    await db.prisma.extractionCache.create({
      data: {
        accountId,
        answerHash: answerHash(ANSWER_TEXT),
        extractorVersion: 'monitoring-extraction-v99',
        resultJson: JSON.stringify({
          businesses: [{ name: 'Newer', domain: null }],
          sourceDomains: [],
        }),
        modelId: 'newer-model',
        costMicroUsd: 1,
      },
    });
    const result = await engines().extract(inputOf(accountId, runs[0]!));
    expect(result.businesses).toEqual([{ name: 'DentCare', domain: 'dentcare.test' }]);
    const rows = await db.prisma.extractionCache.findMany({ where: { accountId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      extractorVersion: 'monitoring-extraction-v99',
      modelId: 'newer-model',
    });
  });

  it('returns the paid result and warns when the cache write fails', async () => {
    const { accountId, runs } = await accountWithTwoBrands();
    const warnings: string[] = [];
    const failingWrite = vi
      .spyOn(db.prisma.extractionCache, 'createMany')
      .mockRejectedValueOnce(new Error('connection reset'));
    const result = await engines({
      logger: { ...silentLogger, warn: (message) => void warnings.push(message) },
    }).extract(inputOf(accountId, runs[0]!));
    failingWrite.mockRestore();
    expect(result).toMatchObject({ fallback: false, businesses: [{ name: 'DentCare' }] });
    expect(result.costMicroUsd).toBeGreaterThan(0);
    expect(warnings).toEqual(['monitoring.extraction-cache-write-failed']);
    expect(await db.prisma.extractionCache.count({ where: { accountId } })).toBe(0);
  });

  it('neither reads nor writes the cache for a key that is not the hash of the text', async () => {
    const { accountId, runs } = await accountWithTwoBrands();
    await db.prisma.extractionCache.create({
      data: {
        accountId,
        answerHash: 'not-the-hash',
        extractorVersion: EXTRACTOR_VERSION,
        resultJson: JSON.stringify({
          businesses: [{ name: 'Wrong', domain: null }],
          sourceDomains: [],
        }),
        modelId: 'm',
        costMicroUsd: 1,
      },
    });
    const result = await engines().extract({
      ...inputOf(accountId, runs[0]!),
      answerHash: 'not-the-hash',
    });
    expect(result).toMatchObject({ fallback: false, businesses: [{ name: 'DentCare' }] });
    expect(result.costMicroUsd).toBeGreaterThan(0);
    const rows = await db.prisma.extractionCache.findMany({ where: { accountId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.modelId).toBe('m');
  });
});
