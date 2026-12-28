// A site saved as `a.com` that answers at `www.a.com` (or the reverse) is one
// site. These tests use a mock transport, not the fixture server: the fixture
// server binds 127.0.0.1 only, and the case needs two real host names.

import { describe, expect, it } from 'vitest';

import type { SafeFetchResult } from '@fluxradar/safe-fetch';
import { HostLimiter } from '@fluxradar/safe-fetch';

import type { CrawlOptions } from './crawler.js';
import { crawl } from './crawler.js';
import { isWwwTwin } from './scope.js';
import type { CrawlFetcher, CrawlScope } from './types.js';

interface HostSite {
  /** pathname → HTML body; a missing pathname answers 404. */
  readonly pages?: Readonly<Record<string, string>>;
  /** Every request to this host 301s to the same path on this origin. */
  readonly redirectTo?: string;
  /** Only the homepage 301s to this absolute URL. */
  readonly homepageRedirectTo?: string;
  readonly robotsTxt?: string;
  readonly sitemapXml?: string;
}

function response(
  url: string,
  status: number,
  body: string,
  contentType: string,
  redirectChain: SafeFetchResult['redirectChain'] = [],
): SafeFetchResult {
  return {
    finalUrl: url,
    status,
    headers: { 'content-type': contentType },
    body,
    redirectChain,
    timingMs: 1,
    truncated: false,
  };
}

/** Serves several hosts and follows redirects the way safe-fetch does. */
function multiHostFetcher(
  sites: Readonly<Record<string, HostSite>>,
  requested: string[] = [],
): CrawlFetcher {
  const answer = (url: string, hops: SafeFetchResult['redirectChain']): SafeFetchResult => {
    const parsed = new URL(url);
    const site = sites[parsed.host];
    if (site === undefined) {
      return response(url, 404, 'no such host', 'text/plain', hops);
    }
    const location =
      site.redirectTo !== undefined
        ? `${site.redirectTo}${parsed.pathname}${parsed.search}`
        : parsed.pathname === '/'
          ? site.homepageRedirectTo
          : undefined;
    if (location !== undefined) {
      return answer(location, [...hops, { url, status: 301, location }]);
    }
    if (parsed.pathname === '/robots.txt') {
      return site.robotsTxt === undefined
        ? response(url, 404, '', 'text/plain', hops)
        : response(url, 200, site.robotsTxt, 'text/plain', hops);
    }
    if (parsed.pathname === '/sitemap.xml') {
      return site.sitemapXml === undefined
        ? response(url, 404, '', 'text/plain', hops)
        : response(url, 200, site.sitemapXml, 'application/xml', hops);
    }
    const page = site.pages?.[parsed.pathname];
    return page === undefined
      ? response(url, 404, '<html><body>404</body></html>', 'text/html', hops)
      : response(url, 200, page, 'text/html; charset=utf-8', hops);
  };
  return (url) => {
    requested.push(url);
    return Promise.resolve(answer(url, []));
  };
}

function linksTo(...paths: readonly string[]): string {
  const anchors = paths.map((path) => `<a href="${path}">${path}</a>`).join('');
  return `<html><body>${anchors}</body></html>`;
}

/** The site itself: three pages that link to each other with relative links. */
const SITE_PAGES = {
  '/': linksTo('/about', '/contact'),
  '/about': linksTo('/', '/contact'),
  '/contact': linksTo('/', '/about'),
};

function options(fetcher: CrawlFetcher): CrawlOptions {
  return {
    fetcher,
    limiter: new HostLimiter({ rps: 1000, concurrency: 4 }),
    logger: { warn: () => undefined },
    probeMedia: false,
  };
}

function scope(origin: string, overrides: Partial<CrawlScope> = {}): CrawlScope {
  return { origin, includeSubdomains: false, maxPages: 50, ...overrides };
}

function finalUrls(pages: readonly { readonly finalUrl: string }[]): string[] {
  return pages.map((page) => page.finalUrl).sort();
}

describe('crawl: the start page redirects to the www twin of the saved host', () => {
  it('reads the whole site when a.com answers at www.a.com', async () => {
    const fetcher = multiHostFetcher({
      'a.test': { redirectTo: 'https://www.a.test' },
      'www.a.test': { pages: SITE_PAGES },
    });

    const result = await crawl(scope('https://a.test'), options(fetcher));

    expect(finalUrls(result.pages)).toEqual([
      'https://www.a.test/',
      'https://www.a.test/about',
      'https://www.a.test/contact',
    ]);
    expect(result.siteTwinHostname).toBe('www.a.test');
    expect(result.errors).toEqual([]);
  });

  it('reads the whole site when www.a.com answers at a.com', async () => {
    const fetcher = multiHostFetcher({
      'www.a.test': { redirectTo: 'https://a.test' },
      'a.test': { pages: SITE_PAGES },
    });

    const result = await crawl(scope('https://www.a.test'), options(fetcher));

    expect(finalUrls(result.pages)).toEqual([
      'https://a.test/',
      'https://a.test/about',
      'https://a.test/contact',
    ]);
    expect(result.siteTwinHostname).toBe('a.test');
  });

  it('follows an absolute link that still points at the saved host', async () => {
    const fetcher = multiHostFetcher({
      'a.test': { redirectTo: 'https://www.a.test' },
      'www.a.test': {
        pages: {
          '/': linksTo('/about'),
          '/about': linksTo('https://a.test/contact'),
          '/contact': linksTo('/'),
        },
      },
    });

    const result = await crawl(scope('https://a.test'), options(fetcher));

    expect(finalUrls(result.pages)).toEqual([
      'https://www.a.test/',
      'https://www.a.test/about',
      'https://www.a.test/contact',
    ]);
    // The link is read as written, so the redirect stays evidence for SEO-TECH-005.
    const contact = result.pages.find((page) => page.finalUrl.endsWith('/contact'));
    expect(contact?.requestedUrl).toBe('https://a.test/contact');
    expect(contact?.redirectChain).toHaveLength(1);
  });

  it('counts pages of the twin against the page limit', async () => {
    const fetcher = multiHostFetcher({
      'a.test': { redirectTo: 'https://www.a.test' },
      'www.a.test': { pages: SITE_PAGES },
    });

    const result = await crawl(scope('https://a.test', { maxPages: 2 }), options(fetcher));

    expect(result.pages).toHaveLength(2);
    expect(result.skippedOverLimit).toEqual(['https://www.a.test/contact']);
  });

  it('obeys robots.txt of the twin host for pages on the twin', async () => {
    const fetcher = multiHostFetcher({
      'a.test': { redirectTo: 'https://www.a.test' },
      'www.a.test': {
        pages: SITE_PAGES,
        robotsTxt: 'User-agent: *\nDisallow: /contact\n',
      },
    });

    const result = await crawl(scope('https://a.test'), options(fetcher));

    expect(finalUrls(result.pages)).toEqual(['https://www.a.test/', 'https://www.a.test/about']);
    expect(result.blockedByRobots).toEqual(['https://www.a.test/contact']);
  });

  it('seeds the crawl from the sitemap the twin declares', async () => {
    const fetcher = multiHostFetcher({
      'a.test': { redirectTo: 'https://www.a.test' },
      'www.a.test': {
        pages: { ...SITE_PAGES, '/orphan': linksTo('/') },
        robotsTxt: 'User-agent: *\nAllow: /\nSitemap: https://www.a.test/sitemap.xml\n',
        sitemapXml:
          '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          '<url><loc>https://www.a.test/orphan</loc></url></urlset>',
      },
    });

    const result = await crawl(scope('https://a.test'), options(fetcher));

    expect(result.sitemapUrls).toEqual(['https://www.a.test/orphan']);
    expect(finalUrls(result.pages)).toContain('https://www.a.test/orphan');
  });
});

describe('crawl: redirects that do not make another host part of the site', () => {
  it('stays on one page when the homepage redirects to an unrelated host', async () => {
    const requested: string[] = [];
    const fetcher = multiHostFetcher(
      {
        'a.test': { homepageRedirectTo: 'https://parked.example/landing?d=a.test' },
        'parked.example': { pages: { '/landing': linksTo('/buy', '/offers') } },
      },
      requested,
    );

    const result = await crawl(scope('https://a.test'), options(fetcher));

    expect(finalUrls(result.pages)).toEqual(['https://parked.example/landing?d=a.test']);
    expect(result.siteTwinHostname).toBeUndefined();
    expect(requested.some((url) => url.includes('/buy') || url.includes('/offers'))).toBe(false);
  });

  it('does not adopt a subdomain that is not the www twin', async () => {
    const fetcher = multiHostFetcher({
      'a.test': { homepageRedirectTo: 'https://shop.a.test/' },
      'shop.a.test': { pages: SITE_PAGES },
    });

    const result = await crawl(scope('https://a.test'), options(fetcher));

    expect(result.pages).toHaveLength(1);
    expect(result.siteTwinHostname).toBeUndefined();
  });

  it('does not adopt the twin when only a deeper page redirects to it', async () => {
    const fetcher = multiHostFetcher({
      'a.test': {
        pages: { '/': linksTo('/moved'), '/moved': '' },
      },
      'www.a.test': { pages: SITE_PAGES },
    });
    const moving: CrawlFetcher = (url, init) =>
      new URL(url).pathname === '/moved'
        ? fetcher('https://www.a.test/about', init).then((answer) => ({
            ...answer,
            redirectChain: [{ url, status: 301, location: 'https://www.a.test/about' }],
          }))
        : fetcher(url, init);

    const result = await crawl(scope('https://a.test'), options(moving));

    expect(finalUrls(result.pages)).toEqual(['https://a.test/', 'https://www.a.test/about']);
    expect(result.siteTwinHostname).toBeUndefined();
  });
});

describe('crawl: a paused crawl of a www-twin site resumes on the twin', () => {
  it('re-adopts the twin from the restored homepage and reads the rest', async () => {
    const fetcher = multiHostFetcher({
      'a.test': { redirectTo: 'https://www.a.test' },
      'www.a.test': { pages: SITE_PAGES },
    });
    let paused = false;
    const first = await crawl(scope('https://a.test'), {
      ...options(fetcher),
      shouldStop: () => paused,
      onProgress: () => {
        paused = true;
      },
    });
    expect(first.pages).toHaveLength(1);
    expect(first.pendingQueue.length).toBeGreaterThan(0);

    const resumed = await crawl(scope('https://a.test'), {
      ...options(fetcher),
      resumeSeeds: first.pendingQueue,
      restored: {
        pages: first.pages,
        coverage: {
          skippedOverLimit: first.skippedOverLimit,
          blockedByRobots: first.blockedByRobots,
          errors: first.errors,
          rejectedSeeds: first.rejectedSeeds,
          urlVariants: first.urlVariants,
        },
      },
    });

    expect(finalUrls(resumed.pages)).toEqual([
      'https://www.a.test/',
      'https://www.a.test/about',
      'https://www.a.test/contact',
    ]);
    expect(resumed.siteTwinHostname).toBe('www.a.test');
  });
});

describe('crawl: seeds on the www twin of the saved host', () => {
  const KEY_PAGES = { '/': linksTo('/about'), '/about': '', '/key': '', '/pricing': '' };
  const notRead = (host: string, path: string) => ({
    url: `https://${host}${path}`,
    reason: `host "${host}" is outside the scanned site`,
  });

  it.each([
    ['a.test', 'www.a.test'],
    ['www.a.test', 'a.test'],
  ])('reads them ahead of found pages once %s redirects to %s', async (saved, served) => {
    const fetcher = multiHostFetcher({
      [saved]: {
        redirectTo: `https://${served}`,
      },
      [served]: {
        pages: KEY_PAGES,
        robotsTxt: `Sitemap: https://${served}/sitemap.xml\n`,
        sitemapXml: `<urlset><url><loc>https://${served}/about</loc></url></urlset>`,
      },
    });
    const seedUrls = [`https://${served}/key`, `https://${served}/pricing`];

    const result = await crawl(
      scope(`https://${saved}`, { maxPages: 3, seedUrls }),
      options(fetcher),
    );

    expect(finalUrls(result.pages)).toEqual([`https://${served}/`, ...seedUrls].sort());
    expect(result.rejectedSeeds).toEqual([]);
  });

  it('keeps them ahead of saved-host addresses the sitemap listed before adoption', async () => {
    const fetcher = multiHostFetcher({
      'a.test': {
        homepageRedirectTo: 'https://www.a.test/',
        pages: { '/about': '' },
        sitemapXml: '<urlset><url><loc>https://a.test/about</loc></url></urlset>',
      },
      'www.a.test': { pages: KEY_PAGES },
    });

    const result = await crawl(
      scope('https://a.test', { maxPages: 2, seedUrls: ['https://www.a.test/key'] }),
      options(fetcher),
    );

    expect(finalUrls(result.pages)).toEqual(['https://www.a.test/', 'https://www.a.test/key']);
    expect(result.skippedOverLimit).toContain('https://a.test/about');
  });

  it('still rejects a seed on an unrelated host, and applies the path filters', async () => {
    const fetcher = multiHostFetcher({
      'a.test': { redirectTo: 'https://www.a.test' },
      'www.a.test': { pages: KEY_PAGES },
    });

    const result = await crawl(
      scope('https://a.test', {
        excludePatterns: ['/pricing'],
        seedUrls: ['https://b.test/key', 'https://www.a.test/pricing'],
      }),
      options(fetcher),
    );

    expect(result.rejectedSeeds).toEqual([
      notRead('b.test', '/key'),
      { url: 'https://www.a.test/pricing', reason: expect.stringContaining('excluded') },
    ]);
    expect(finalUrls(result.pages)).not.toContain('https://www.a.test/pricing');
  });

  it('rejects a twin seed when the start page does not lead to the twin', async () => {
    const fetcher = multiHostFetcher({
      'a.test': { pages: KEY_PAGES },
      'www.a.test': { pages: KEY_PAGES },
    });

    const result = await crawl(
      scope('https://a.test', { seedUrls: ['https://www.a.test/key'] }),
      options(fetcher),
    );

    expect(result.rejectedSeeds).toEqual([notRead('www.a.test', '/key')]);
    expect(finalUrls(result.pages)).not.toContain('https://www.a.test/key');
  });

  const redirecting = () =>
    multiHostFetcher({
      'a.test': { redirectTo: 'https://www.a.test' },
      'www.a.test': { pages: KEY_PAGES },
    });

  it('hands an adopted seed to the pending queue when paused after the start page', async () => {
    let paused = false;
    const result = await crawl(scope('https://a.test', { seedUrls: ['https://www.a.test/key'] }), {
      ...options(redirecting()),
      shouldStop: () => paused,
      onProgress: () => {
        paused = true;
      },
    });

    expect(result.pendingQueue).toContainEqual({ url: 'https://www.a.test/key', depth: 0 });
    expect(result.rejectedSeeds).toEqual([]);
  });

  // The pause arrives while the request is out, so it is already set when the twin is adopted.
  it('hands an adopted seed to the pending queue when paused during the start-page fetch', async () => {
    let paused = false;
    const fetcher = redirecting();
    const pausing: CrawlFetcher = (url, init) => {
      paused ||= new URL(url).pathname === '/';
      return fetcher(url, init);
    };

    const result = await crawl(scope('https://a.test', { seedUrls: ['https://www.a.test/key'] }), {
      ...options(pausing),
      shouldStop: () => paused,
    });

    expect(result.pages).toHaveLength(1);
    expect(result.pendingQueue).toContainEqual({ url: 'https://www.a.test/key', depth: 0 });
    expect(result.rejectedSeeds).toEqual([]);
  });

  it('lists a rejected seed once after a resume', async () => {
    const run = scope('https://a.test', {
      seedUrls: ['https://b.test/key', 'https://www.a.test/key'],
    });
    // The home page stays on the saved host, so the twin seed is held and rejected every time.
    const staying = () => multiHostFetcher({ 'a.test': { pages: KEY_PAGES } });
    let paused = false;
    const first = await crawl(run, {
      ...options(staying()),
      shouldStop: () => paused,
      onProgress: () => {
        paused = true;
      },
    });

    const resumed = await crawl(run, {
      ...options(staying()),
      resumeSeeds: first.pendingQueue,
      restored: {
        pages: first.pages,
        coverage: {
          skippedOverLimit: first.skippedOverLimit,
          blockedByRobots: first.blockedByRobots,
          errors: first.errors,
          rejectedSeeds: first.rejectedSeeds,
          urlVariants: first.urlVariants,
        },
      },
    });

    expect(resumed.rejectedSeeds).toEqual([
      notRead('b.test', '/key'),
      notRead('www.a.test', '/key'),
    ]);
  });

  it('does not reject a held seed when paused before the start page was read', async () => {
    let checks = 0;
    const result = await crawl(
      scope('https://a.test', { seedUrls: ['https://www.a.test/key'] }),
      // The first check is the one before any request; the second is the loop's.
      { ...options(redirecting()), shouldStop: () => ++checks > 1 },
    );

    expect(result.pages).toEqual([]);
    expect(result.stoppedEarly).toBe(true);
    expect(result.rejectedSeeds).toEqual([]);
  });
});

describe('isWwwTwin', () => {
  it('pairs a host with its www form in both directions', () => {
    expect(isWwwTwin('www.a.com', 'a.com')).toBe(true);
    expect(isWwwTwin('a.com', 'www.a.com')).toBe(true);
    expect(isWwwTwin('www.shop.a.co.uk', 'shop.a.co.uk')).toBe(true);
  });

  it('pairs nothing else', () => {
    expect(isWwwTwin('a.com', 'a.com')).toBe(false);
    expect(isWwwTwin('shop.a.com', 'a.com')).toBe(false);
    expect(isWwwTwin('www.b.com', 'a.com')).toBe(false);
    expect(isWwwTwin('www2.a.com', 'a.com')).toBe(false);
    expect(isWwwTwin('wwwa.com', 'a.com')).toBe(false);
    expect(isWwwTwin('www.www.a.com', 'www.a.com')).toBe(false);
  });

  it('gives IP addresses and single-label names no twin', () => {
    expect(isWwwTwin('www.127.0.0.1', '127.0.0.1')).toBe(false);
    expect(isWwwTwin('www.localhost', 'localhost')).toBe(false);
    expect(isWwwTwin('www.[::1]', '[::1]')).toBe(false);
  });
});
