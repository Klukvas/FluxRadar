// Re-reads the homepage through the crawler the Free check used so rules and
// GEO evidence see the same robots policy, scope and egress accounting.
// Finished scans discard their crawl pages, so the late evaluation needs a fresh read.
// Callers resolve any origin override before handing the origin to the reader.

import { isSiteRead, siteReachStatusReason, type ScanScopeInput } from '@fluxradar/contracts';
import { crawl } from '@fluxradar/crawler';
import type { CrawlResult } from '@fluxradar/crawler';
import { logEgressUsage, recordEgressUsage } from '../integrations/crawl-egress-usage.ts';
import { uncountedCrawlBytes } from './crawl-egress-bytes.ts';
import { buildCrawlSummary } from './crawl-summary.ts';
import type { WorkerDeps } from './deps.ts';
import { CRAWLER_USER_AGENT, buildCrawlScope, usableEgress } from './run-attempt.ts';

/** The homepage as the scan read it: same origin, scope, robots rule and egress. */
export interface HomepageRead {
  readonly origin: string;
  readonly crawl: CrawlResult;
  readonly isRead: boolean;
  /** Why it could not be read, in the scan's own reason vocabulary. */
  readonly unreadReason: string;
}

/** Reads the homepage once for both the rules and the preview. */
export async function readFreeHomepage(
  deps: WorkerDeps,
  origin: string,
  scope: ScanScopeInput,
  signal?: AbortSignal,
): Promise<HomepageRead> {
  const egress = await usableEgress(deps, scope);
  const crawlScope = buildCrawlScope(origin, scope, 'Free');
  const result = await crawl(crawlScope, {
    ...(deps.crawl?.fetcher !== undefined ? { fetcher: deps.crawl.fetcher } : {}),
    ...(egress.proxy === null ? {} : { egressProxy: egress.proxy }),
    ...(deps.crawl?.dangerouslyAllowLoopback === true ? { dangerouslyAllowLoopback: true } : {}),
    ...(deps.crawl?.limiter !== undefined ? { limiter: deps.crawl.limiter } : {}),
    ...(signal === undefined ? {} : { signal }),
    probeMedia: false,
    logger: { warn: (message, context) => deps.logger.warn(message, context) },
    userAgent: scope.userAgent === 'mobile' ? `${CRAWLER_USER_AGENT} Mobile` : CRAWLER_USER_AGENT,
  });
  if (egress.location !== null) {
    // The bytes crossed the location's proxy whatever happens next.
    logEgressUsage(
      deps.logger,
      await recordEgressUsage(
        deps.prisma,
        egress.location.location,
        uncountedCrawlBytes(result, []),
        deps.now?.() ?? new Date(),
      ),
    );
  }
  const summary = buildCrawlSummary(result, origin, scope, 'Free', crawlScope.maxPages);
  return {
    origin,
    crawl: result,
    isRead: isSiteRead(summary),
    unreadReason: siteReachStatusReason(summary) ?? 'SiteUnreachable',
  };
}
