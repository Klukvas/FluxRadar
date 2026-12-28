// The cap on sitemap files one health crawl may read. A request is a sitemap read because of what
// the crawler is fetching, not because of how its address looks: the addresses robots.txt declares,
// the standard `/sitemap.xml` it probes when robots.txt declares none, and the children of a
// sitemap index. So `/sitemap.php`, `/sitemap/`, `.txt` sitemaps and `?sitemap=` styles are counted,
// while an HTML key page named "sitemap" is an ordinary page and never is.

import type { HealthFetch } from './checks.ts';
import { SITEMAP_LIMIT_REACHED } from './home-read.ts';

/**
 * Sitemap files one crawl may fetch: the index (or the one sitemap) and three children. The crawler
 * reads sitemaps before the home page and the seeds, so a large index must not spend the run's
 * requests on files and leave the key pages unread.
 */
export const MAX_SITEMAP_REQUESTS = 4;

const PROBED_SITEMAP_PATH = '/sitemap.xml';
const ROBOTS_SITEMAP_LINE = /^\s*sitemap\s*:\s*(\S+)/gim;
const SITEMAP_INDEX = /<sitemapindex[\s>]/i;
const LOCATION = /<loc>\s*([^<]+?)\s*<\/loc>/gi;

function addressOf(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

function hrefOf(url: string): string | null {
  return addressOf(url)?.href ?? null;
}

function declaredSitemaps(robotsBody: string): string[] {
  return [...robotsBody.matchAll(ROBOTS_SITEMAP_LINE)].flatMap((match) => {
    const href = hrefOf(match[1] ?? '');
    return href === null ? [] : [href];
  });
}

function indexChildren(body: string): string[] {
  if (!SITEMAP_INDEX.test(body)) return [];
  return [...body.matchAll(LOCATION)].flatMap((match) => {
    const href = hrefOf(decodeXmlEntities(match[1] ?? ''));
    return href === null ? [] : [href];
  });
}

/**
 * Refuses sitemap requests past the limit before they reach the meter; the crawler skips that file.
 * `pageUrls` are the pages the run has to read (the home and the previous key pages): a site that
 * declares one of them as a sitemap must not have the page itself counted, and refused, as a file.
 */
export function limitSitemapRequests(fetch: HealthFetch, pageUrls: readonly string[]): HealthFetch {
  const pages = new Set(pageUrls.map(hrefOf));
  const knownSitemaps = new Set<string>();
  const remember = (sitemaps: readonly string[]): void => {
    for (const sitemap of sitemaps) if (!pages.has(sitemap)) knownSitemaps.add(sitemap);
  };
  let used = 0;
  return async (url, init) => {
    const address = addressOf(url);
    const isSitemap =
      address !== null &&
      (knownSitemaps.has(address.href) ||
        (address.pathname === PROBED_SITEMAP_PATH && address.search === ''));
    if (isSitemap) {
      if (used >= MAX_SITEMAP_REQUESTS) throw new Error(SITEMAP_LIMIT_REACHED);
      used += 1;
    }
    const result = await fetch(url, init);
    if (address !== null && result.status === 200) {
      if (address.pathname === '/robots.txt') remember(declaredSitemaps(result.body));
      else if (isSitemap) remember(indexChildren(result.body));
    }
    return result;
  };
}
