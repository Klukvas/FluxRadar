// What the tests that really run a monthly grant scan share: a fixture site the crawl reads,
// a mock provider that counts what it is asked, and the worker dependencies with the real
// database ledger. Nothing here touches a network or a real provider.

import {
  CURRENT_AI_PROCESSING_NOTICE_VERSION,
  mockRoutingProvider,
  type AiProvider,
  type AiProviderConfig,
  type AiProviderName,
  type AiRequest,
  type MockAiFixture,
  type NormalizedAiResponse,
} from '@fluxradar/ai';
import type { CrawlFetcher } from '@fluxradar/crawler';
import type { SafeFetchResult } from '@fluxradar/safe-fetch';
import type { PrismaClient } from '@prisma/client';

import { silentLogger } from '../../http/logger.ts';
import type { WorkerDeps } from '../../orchestrator/deps.ts';
import { defaultGeoFixtures, GEO_VISIBILITY_PROVIDERS } from '../../orchestrator/geo.ts';
import { fakePerformanceRunner } from '../../test-utils/performance-fixtures.ts';
import { monitoringTiers } from '../config.ts';
import { DbSpendLedger, ensureBudget } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { createSpendEstimator } from '../costs/request-bound.ts';
import { createGrantScan } from './grant-scan.ts';
import {
  directEgress,
  GRACE_DAYS,
  MONTH_NOW,
  seedMonth,
  type MonthFixture,
} from './test-support.ts';

export const FIXTURE_BRAND = 'Test Site';
export const FIXTURE_HOST = 'example.com';

const PARAGRAPH = 'Real editorial content about the offering and how to reach the team. '.repeat(4);

function page(
  url: string,
  body: string,
  contentType = 'text/html; charset=utf-8',
): SafeFetchResult {
  return {
    finalUrl: url,
    status: 200,
    headers: { 'content-type': contentType },
    body,
    redirectChain: [],
    timingMs: 2,
    truncated: false,
  };
}

function notFound(url: string): SafeFetchResult {
  return { ...page(url, '<html><body><h1>Not found</h1></body></html>'), status: 404 };
}

/** A two-page site that is healthy and links its privacy policy. */
export const fixtureSite: CrawlFetcher = (url) => {
  const { pathname } = new URL(url);
  if (pathname === '/robots.txt') {
    return Promise.resolve(page(url, 'User-agent: *\nAllow: /\n', 'text/plain'));
  }
  if (pathname === '/') {
    return Promise.resolve(
      page(
        url,
        '<!doctype html><html lang="en"><head><title>Test Site home</title>' +
          '<meta name="description" content="A site used by the grant scan tests." />' +
          `</head><body><h1>Test Site</h1><p>${PARAGRAPH}</p>` +
          '<a href="/privacy">Privacy policy</a></body></html>',
      ),
    );
  }
  if (pathname === '/privacy') {
    return Promise.resolve(
      page(
        url,
        '<!doctype html><html lang="en"><head><title>Privacy policy</title>' +
          '<meta name="description" content="How the test site handles data." />' +
          `</head><body><h1>Privacy policy</h1><p>${PARAGRAPH}</p></body></html>`,
      ),
    );
  }
  return Promise.resolve(notFound(url));
};

const UX_FIXTURE: MockAiFixture = {
  questionIncludes: 'for UX/Conversion',
  response: {
    status: 'completed',
    output_text: JSON.stringify({ findings: [] }),
    usage: { input_tokens: 220, output_tokens: 12 },
  },
};

/** The mock providers of the default consent, recording each request that reaches them. */
export class RecordingProvider implements AiProvider {
  readonly requests: AiRequest[] = [];
  /** Run before every answer; a test reads the ledger from here, mid-flight. */
  onSend: (request: AiRequest) => Promise<void> = async () => {};
  private readonly inner = mockRoutingProvider(
    [...defaultGeoFixtures(FIXTURE_BRAND, FIXTURE_HOST), UX_FIXTURE],
    GEO_VISIBILITY_PROVIDERS,
  );

  get config(): AiProviderConfig {
    return this.inner.config;
  }

  configFor(provider: AiProviderName): AiProviderConfig | null {
    return this.inner.configFor(provider);
  }

  async send(
    request: AiRequest,
    promptText: string,
    signal?: AbortSignal,
  ): Promise<NormalizedAiResponse> {
    this.requests.push(request);
    await this.onSend(request);
    return this.inner.send(request, promptText, signal);
  }
}

export interface GrantRunOptions {
  readonly dailyCapMicroUsd?: number;
  readonly now?: () => Date;
}

/** Worker deps for a grant scan: the real database ledger, the fixture site, the mock provider. */
export function grantRunDeps(
  prisma: PrismaClient,
  provider: AiProvider,
  options: GrantRunOptions = {},
): WorkerDeps {
  const now = options.now ?? ((): Date => MONTH_NOW);
  return {
    prisma,
    logger: silentLogger,
    now,
    createAiProvider: () => provider,
    createPerformanceRunner: () => fakePerformanceRunner({ score: 90 }),
    collectSiteSecurityFacts: async () => ({}),
    crawl: { fetcher: fixtureSite },
    grantSpend: {
      ledger: new DbSpendLedger({
        prisma,
        now,
        dailyCapMicroUsd: options.dailyCapMicroUsd ?? 50_000_000,
        snapshotDailyCapMicroUsd: 5_000_000,
        alerter: new RecordingOwnerAlerter(),
        graceDays: GRACE_DAYS,
        tiers: monitoringTiers(),
      }),
      estimator: createSpendEstimator(),
    },
  };
}

export interface QueuedGrantScan {
  readonly month: MonthFixture;
  readonly scanId: string;
}

/**
 * A monthly scan the way the handler makes it (`createGrantScan`), with the account's
 * grant-scan budget row open, ready for the scan worker.
 */
export async function queueGrantScan(
  prisma: PrismaClient,
  options: Parameters<typeof seedMonth>[1] = {},
): Promise<QueuedGrantScan> {
  const month = await seedMonth(prisma, options);
  await prisma.siteProfile.update({
    where: { id: month.account.siteProfileId },
    data: { industry: 'SaaS', offerings: 'automated website audits', region: 'EU' },
  });
  await ensureBudget(
    prisma,
    {
      accountId: month.account.accountId,
      subscriptionId: month.subscriptionId,
      billingPeriodStart: month.grant.billingPeriodStart,
    },
    'grant-scans',
    3_900_000n,
  );
  const created = await createGrantScan({
    prisma,
    grant: month.grant,
    siteProfileId: month.account.siteProfileId,
    marketLanguage: 'en',
    egress: await directEgress(),
    consentFor: (scanId) => ({
      scanId,
      providers: [...GEO_VISIBILITY_PROVIDERS],
      noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
    }),
    now: MONTH_NOW,
  });
  if (created.kind !== 'created') throw new Error('the fixture scan was not created');
  return { month, scanId: created.scanId };
}
