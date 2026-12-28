import type { collectSiteSecurityFacts } from './site-security-facts.ts';
// Зависимости worker-а. Всё внешнее инъектируется: AI-провайдер (mock/real),
// crawl-параметры (loopback-режим и подмена origin — только для тестов на
// fixture-сайте) и часы. Продовые дефолты собирает main.ts.

import type { GrantSpendDeps } from '../monitoring/ai-factory.ts';
import type { PrismaClient, Scan, SiteProfile } from '@prisma/client';
import type { AiProvider } from '@fluxradar/ai';
import type { EgressProxy, HostLimiter } from '@fluxradar/safe-fetch';
import type { CrawlFetcher, RenderRuntimeResult } from '@fluxradar/crawler';
import type { BingDataRunner } from '../integrations/bing/runner.ts';
import type { ConfiguredEgressLocation } from '../integrations/crawl-egress-config.ts';
import type { EgressHealth, EgressProbeOptions } from '../integrations/crawl-egress-health.ts';
import type { PerformanceRunner } from '../integrations/performance/index.ts';
import type { GoogleDataRunner } from '../integrations/google/runner.ts';

import type { ApiLogger } from '../http/logger.ts';

export interface WorkerCrawlOptions {
  /**
   * Тестовый seam: origin, который реально обходится вместо scan.domain
   * (fixture-сайт живёт на loopback-http, а профиль обязан быть https, D-111).
   */
  readonly originOverride?: (scan: Scan) => string;
  /** Только test-режим: пропуск loopback в safe-fetch (D-126). */
  readonly dangerouslyAllowLoopback?: boolean;
  /** Общий rate-limiter обходов; тесты передают более щедрые лимиты. */
  readonly limiter?: HostLimiter;
  /** Test-only transport seam for deterministic unreachable/partial fixtures. */
  readonly fetcher?: CrawlFetcher;
  /**
   * Overrides the egress proxy the scan's location resolves to; `null` forces
   * a direct crawl. Absent means "the location the scan recorded" (egress.ts).
   */
  readonly egressProxy?: EgressProxy | null;
}

export interface WorkerDeps {
  /** Deterministic passive network facts when the crawl transport is injected. */
  readonly collectSiteSecurityFacts?: typeof collectSiteSecurityFacts;
  readonly prisma: PrismaClient;
  readonly logger: ApiLogger;
  /** Фабрика AI-провайдера скана: мок собирается под brand/домен профиля. */
  readonly createAiProvider: (scan: Scan, profile: SiteProfile) => AiProvider;
  /**
   * Where a monthly grant scan's provider calls are accounted. Absent means the
   * fail-closed default: a grant scan can spend nothing until a ledger is wired.
   * Scans without a grant never read it.
   */
  readonly grantSpend?: GrantSpendDeps;
  /**
   * Leaves the jobs of monthly grant scans in the queue: set by a process that may not spend for
   * them (monitoring off, the scheduler's emergency stop, scan models over the grant budgets).
   * Running one there would refuse every AI call and still use up the month's scan.
   */
  readonly holdGrantScans?: boolean;
  readonly createPerformanceRunner?: () => PerformanceRunner | undefined;
  /**
   * Reads Search Console/GA4 for the scan's account. Absent means the Google
   * data flow is disabled entirely and the Analytics module reports
   * "not connected" — the same result as an account that never authorized.
   */
  readonly createGoogleDataRunner?: () => GoogleDataRunner | undefined;
  /**
   * Starts the browser a JS-rendered crawl needs, once per attempt.
   *
   * Absent means this deployment never renders — the scan then reports
   * rendering as unavailable rather than reading the static HTML as if the
   * page's scripts had run. The result is returned rather than thrown so the
   * reason reaches the report.
   */
  readonly createRenderRuntime?: () => Promise<RenderRuntimeResult>;
  /**
   * Reads Bing Webmaster Tools for the scan's account. Absent means the Bing
   * data flow is disabled entirely and the Analytics module's Bing section
   * reports "not connected". It is a separate seam from the Google one: a
   * deployment (or a test) may have either, both or neither.
   */
  readonly createBingDataRunner?: () => BingDataRunner | undefined;
  readonly crawl?: WorkerCrawlOptions;
  /**
   * How often a running attempt asks whether it has been cancelled.
   *
   * A poll rather than a push because the crawler asks the question before
   * every request and cannot wait for a database round trip. Tests shorten it
   * so a fixture crawl, which finishes in milliseconds, can still be stopped
   * part-way; production leaves it at its default.
   */
  readonly stopPollMs?: number;
  /**
   * The egress locations this deployment can crawl from. Test seam; production
   * reads the CRAWL_EGRESS_PROXY_URL* environment (crawl-egress-config.ts).
   */
  readonly egressLocations?: readonly ConfiguredEgressLocation[];
  /**
   * Checks the crawl's egress proxy before an attempt fetches anything.
   * Test seam; production uses `probeEgressProxy`.
   */
  readonly probeEgress?: (
    proxy: EgressProxy | null,
    options: EgressProbeOptions,
  ) => Promise<EgressHealth>;
  readonly now?: () => Date;
  /**
   * Origins exempt from the Free limits; their Free checks never ask the GEO
   * preview (D-236). Absent reads the same environment the routes read.
   */
  readonly freeCheckAllowedOrigins?: ReadonlySet<string>;
}
