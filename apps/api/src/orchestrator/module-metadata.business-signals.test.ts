// The "what a customer can find on your site" facts travel in the paid SEO
// module's metadata — the one section both Basic and Complete run — and nowhere
// else: the Free check keeps its own fixed metadata.

import type { CrawlResult, PageSnapshot } from '@fluxradar/crawler';
import { createSiteContext } from '@fluxradar/rules';
import { describe, expect, it, vi } from 'vitest';

import {
  metadataForRuleModule,
  type BusinessSignalsSource,
  type RuleModuleContext,
} from './module-metadata.ts';

const ORIGIN = 'https://shop.example';

const HOME_HTML = `<!doctype html><html lang="uk"><head><title>Квіти</title></head><body>
<header><a href="/">Головна</a></header>
<main><h1>Квіти з доставкою</h1><p>Ми доставляємо свіжі букети по всьому місту щодня і складаємо композиції під будь-яку подію.</p></main>
<footer><a href="https://www.instagram.com/shop/">Instagram</a><p>Щодня з 9 до 20</p></footer>
</body></html>`;

function homepage(): PageSnapshot {
  return {
    requestedUrl: `${ORIGIN}/`,
    normalizedUrl: `${ORIGIN}/`,
    depth: 0,
    finalUrl: `${ORIGIN}/`,
    status: 200,
    headers: { 'content-type': 'text/html' },
    redirectChain: [],
    html: HOME_HTML,
    contentType: 'text/html',
    timingMs: 5,
    truncated: false,
  };
}

const noLogger = { error: () => undefined };

function crawlResult(): CrawlResult {
  return {
    pages: [homepage()],
    skippedOverLimit: [],
    blockedByRobots: [],
    errors: [],
    urlVariants: {},
    sitemapUrls: [],
    rejectedSeeds: [],
    rendering: { status: 'NotRequested' },
    resources: [],
    pendingQueue: [],
    stoppedEarly: false,
    scope: { origin: ORIGIN, maxPages: 10, includeSubdomains: false, queryPolicy: 'ignore' },
  };
}

function context(
  crawl: CrawlResult = crawlResult(),
  logger: BusinessSignalsSource['logger'] = noLogger,
): RuleModuleContext {
  return {
    rendering: crawl.rendering,
    apiCheckResults: [],
    businessSignals: {
      site: createSiteContext({ origin: ORIGIN, crawl, plan: 'Basic' }),
      scanId: 'scan-1',
      logger,
    },
  };
}

function parsed(json: string): Record<string, unknown> {
  return JSON.parse(json) as Record<string, unknown>;
}

describe('business signals in module metadata', () => {
  it('records the facts on the paid SEO section', () => {
    const metadata = parsed(metadataForRuleModule('SEO', 'Basic', [], context()));

    expect(metadata.businessSignals).toMatchObject({
      version: 1,
      pagesRead: 1,
      socialProfiles: {
        status: 'found',
        items: [
          { network: 'instagram', url: 'https://www.instagram.com/shop/', pageUrl: `${ORIGIN}/` },
        ],
      },
      hours: { status: 'found' },
      blog: { status: 'not-checked', reason: 'single-page' },
    });
  });

  it('leaves the Free check and other sections without them', () => {
    expect(parsed(metadataForRuleModule('SEO', 'Free', [], context()))).not.toHaveProperty(
      'businessSignals',
    );
    expect(parsed(metadataForRuleModule('Security', 'Complete', [], context()))).not.toHaveProperty(
      'businessSignals',
    );
  });

  it('stores the SEO section without the facts when extraction throws, and logs it', () => {
    // A crawl whose page list cannot be read stands in for any extractor bug.
    const broken = Object.defineProperty(crawlResult(), 'pages', {
      get: () => {
        throw new Error('page list unavailable');
      },
    });
    const logger = { error: vi.fn() };

    const metadata = parsed(metadataForRuleModule('SEO', 'Basic', [], context(broken, logger)));

    expect(metadata).not.toHaveProperty('businessSignals');
    expect(metadata).toHaveProperty('structuredData', 'static-html-json-ld');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('business signals could not be extracted'),
      expect.objectContaining({
        scanId: 'scan-1',
        error: expect.stringContaining('page list unavailable'),
      }),
      expect.any(Error),
    );
  });

  it('records nothing when no crawl was handed over', () => {
    const { rendering, apiCheckResults } = context();
    const withoutSite: RuleModuleContext = { rendering, apiCheckResults };
    expect(parsed(metadataForRuleModule('SEO', 'Complete', [], withoutSite))).not.toHaveProperty(
      'businessSignals',
    );
  });
});
