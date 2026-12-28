// Which pages, besides the home page, the weekly health check reads.
//
// Candidates are the site's own pages linked from the home page or listed in its sitemap: same
// site, no query string, no files. They are ranked by whether their address names one of the
// services the profile lists, then by depth, then home links before sitemap entries. The set a
// run reads is the one the previous run settled on, and it changes only when one of its pages
// failed or the sitemap changed (P2): a re-ranking alone never swaps a page, because a page that
// is swapped out is a page whose findings can no longer be re-checked.

import { extractLinks, parseHtml, type CrawlResult, type PageSnapshot } from '@fluxradar/crawler';
import { normalizeUrl } from '@fluxradar/fingerprint';
import { validJsonLdObjects } from '@fluxradar/rules';

import { safeNormalize, servedHomeUrl, type HomeRead } from './home-read.ts';
import {
  MAX_KEY_PAGES,
  MAX_SITEMAP_PATHS,
  type HealthPage,
  type HealthSummary,
} from './summary.ts';

/** Paths that name a file rather than a page; a key page is a page. */
const FILE_EXTENSION =
  /\.(pdf|docx?|xlsx?|pptx?|csv|txt|zip|rar|gz|jpe?g|png|gif|webp|avif|svg|ico|mp3|mp4|webm|mov|js|css|xml|json|rss|woff2?)$/i;
/** Words shorter than this say nothing about a service ("and", "the", "для"). */
const MIN_SERVICE_WORD_LENGTH = 4;
const MAX_SERVICE_WORDS = 30;
const MAX_TEXT = 200;
const MAX_TYPES = 20;
/** Refusals: they say who answered, not whether the page exists. */
const REFUSAL_STATUSES: readonly number[] = [403, 429, 451];

export type KeyPagesChange = NonNullable<HealthSummary['keyPagesChanged']>;

function sameSiteHost(host: string, siteHost: string): boolean {
  const bare = (value: string): string => value.toLowerCase().replace(/^www\./, '');
  return bare(host) === bare(siteHost);
}

/**
 * The address as a key page, or null when it is not one: another site, a query string, a file,
 * or the home page itself. Normalized, so the same page is one key however it was spelled.
 */
export function keyPageAddress(rawUrl: string, siteOrigin: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const site = new URL(siteOrigin);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!sameSiteHost(url.hostname, site.hostname) || url.port !== site.port) return null;
  if (url.search !== '' || FILE_EXTENSION.test(url.pathname)) return null;
  if (url.pathname === '/' || url.pathname === '') return null;
  url.hash = '';
  try {
    return normalizeUrl(url.href);
  } catch {
    return null;
  }
}

/** Same-site sitemap paths without query, sorted and unique: what "the sitemap changed" compares. */
export function sitemapPathsOf(sitemapUrls: readonly string[], siteOrigin: string): string[] {
  const paths = new Set<string>();
  for (const raw of sitemapUrls) {
    const address = keyPageAddress(raw, siteOrigin);
    if (address !== null) paths.add(new URL(address).pathname);
  }
  return [...paths].sort().slice(0, MAX_SITEMAP_PATHS);
}

export function sitemapChanged(previous: readonly string[], current: readonly string[]): boolean {
  if (previous.length !== current.length) return true;
  return previous.some((path, index) => path !== current[index]);
}

/** Lower-case words of the profile's services, long enough to mean something. */
export function serviceWords(offerings: string | null): readonly string[] {
  const words = (offerings ?? '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= MIN_SERVICE_WORD_LENGTH);
  return [...new Set(words)].slice(0, MAX_SERVICE_WORDS);
}

function pathDepth(url: string): number {
  return new URL(url).pathname.split('/').filter((segment) => segment !== '').length;
}

function namesService(url: string, words: readonly string[]): boolean {
  let path: string;
  try {
    path = decodeURIComponent(new URL(url).pathname).toLowerCase();
  } catch {
    path = new URL(url).pathname.toLowerCase();
  }
  return words.some((word) => path.includes(word));
}

/**
 * Every candidate, best first: a page that names a service, then shallower, then a home link
 * before a sitemap entry, then by address so the order never depends on the crawl's.
 */
export function rankKeyPageCandidates(input: {
  readonly siteOrigin: string;
  readonly homeLinks: readonly string[];
  readonly sitemapUrls: readonly string[];
  readonly offerings: string | null;
}): string[] {
  const words = serviceWords(input.offerings);
  const fromHome = new Set<string>();
  const candidates = new Map<string, { fromHome: boolean }>();
  for (const raw of input.homeLinks) {
    const address = keyPageAddress(raw, input.siteOrigin);
    if (address === null) continue;
    fromHome.add(address);
    candidates.set(address, { fromHome: true });
  }
  for (const raw of input.sitemapUrls) {
    const address = keyPageAddress(raw, input.siteOrigin);
    if (address !== null && !candidates.has(address)) {
      candidates.set(address, { fromHome: false });
    }
  }
  const rankOf = (url: string): readonly [number, number, number] => [
    namesService(url, words) ? 0 : 1,
    pathDepth(url),
    fromHome.has(url) ? 0 : 1,
  ];
  return [...candidates.keys()].sort((left, right) => {
    const [a, b] = [rankOf(left), rankOf(right)];
    for (let index = 0; index < a.length; index += 1) {
      const difference = (a[index] ?? 0) - (b[index] ?? 0);
      if (difference !== 0) return difference;
    }
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

export interface KeyPageSelection {
  readonly keyPages: readonly string[];
  readonly changed: KeyPagesChange | null;
}

/**
 * The key-page set after this run. `previous` is the set the run read (null on the first run).
 * Only a failed page or a changed sitemap lets the set change: a failed page is replaced, a page
 * the changed sitemap and the home page no longer list is dropped, and the free places are filled
 * from the ranked candidates. Pages that stay keep their place.
 */
export function selectKeyPages(input: {
  readonly previous: readonly string[] | null;
  readonly ranked: readonly string[];
  readonly failed: ReadonlySet<string>;
  readonly sitemapChanged: boolean;
}): KeyPageSelection {
  const { previous, ranked, failed } = input;
  // An empty set is formed again from the candidates: a first run that could not read the home
  // page must not leave the site without key pages for good.
  if (previous === null || previous.length === 0) {
    const keyPages = ranked.filter((url) => !failed.has(url)).slice(0, MAX_KEY_PAGES);
    if (previous !== null && keyPages.length === 0) return { keyPages: previous, changed: null };
    return { keyPages, changed: { reason: 'first-run' } };
  }
  const anyFailed = previous.some((url) => failed.has(url));
  if (!anyFailed && !input.sitemapChanged) return { keyPages: previous, changed: null };
  const stillListed = new Set(ranked);
  const kept = previous.filter(
    (url) => !failed.has(url) && (!input.sitemapChanged || stillListed.has(url)),
  );
  const keptSet = new Set(kept);
  const fill = ranked.filter((url) => !keptSet.has(url) && !failed.has(url));
  const keyPages = [...kept, ...fill].slice(0, MAX_KEY_PAGES);
  const unchanged =
    keyPages.length === previous.length && keyPages.every((url) => previous.includes(url));
  if (unchanged) return { keyPages: previous, changed: null };
  return { keyPages, changed: { reason: anyFailed ? 'page-failed' : 'sitemap-changed' } };
}

/**
 * Pages this run read or meant to read that are no longer key pages: their page findings can no
 * longer be re-checked and are closed as retired.
 */
export function retiredKeyPages(input: {
  readonly previous: readonly string[] | null;
  readonly read: readonly string[];
  readonly keyPages: readonly string[];
  readonly homeUrl: string;
}): string[] {
  const keep = new Set([...input.keyPages, input.homeUrl]);
  const considered = new Set([...(input.previous ?? []), ...input.read]);
  return [...considered].filter((url) => !keep.has(url)).sort();
}

// ---------------------------------------------------------------------------
// What a run read of its pages
// ---------------------------------------------------------------------------

function clip(text: string | undefined): string | null {
  const value = (text ?? '').replace(/\s+/g, ' ').trim();
  return value === '' ? null : value.slice(0, MAX_TEXT);
}

function collectTypes(value: unknown, into: Set<string>, depth: number): void {
  if (depth > 4 || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectTypes(item, into, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  const type = record['@type'];
  for (const name of Array.isArray(type) ? type : [type]) {
    if (typeof name === 'string' && name.trim() !== '') into.add(name.trim());
  }
  collectTypes(record['@graph'], into, depth + 1);
}

/** The JSON-LD types a page declares, sorted. */
export function structuredDataTypesOf(page: PageSnapshot): string[] {
  const types = new Set<string>();
  for (const object of validJsonLdObjects(page)) collectTypes(object, types, 0);
  return [...types].sort().slice(0, MAX_TYPES);
}

/** A read page as the summary keeps it. */
export function healthPageOf(page: PageSnapshot): HealthPage {
  const isHtml = page.fetchError === undefined && page.html !== null;
  const root = isHtml && page.html !== null ? parseHtml(page.html) : null;
  return {
    url: page.normalizedUrl,
    status: page.status === 0 ? null : page.status,
    isHtml,
    title: clip(root?.querySelector('title')?.text),
    h1: clip(root?.querySelector('h1')?.text),
    structuredDataTypes: isHtml ? structuredDataTypesOf(page) : [],
  };
}

export function isOkHtml(page: PageSnapshot): boolean {
  return page.fetchError === undefined && page.status === 200 && page.html !== null;
}

/**
 * A key page that failed on its own: the site answered, and this page answered with something
 * that is not a page (404, 410, another 4xx, or no HTML). A network error, a 5xx or a refusal
 * says more about the moment than about the page, and never changes the set.
 */
function pageFailed(page: PageSnapshot): boolean {
  if (page.fetchError !== undefined || page.status === 0) return false;
  if (REFUSAL_STATUSES.includes(page.status) || page.status >= 500) return false;
  return !isOkHtml(page);
}

export interface KeyPageInput {
  readonly origin: string;
  readonly previousKeyPages: readonly string[] | null;
  readonly previousSitemapPaths: readonly string[] | null;
  readonly offerings: string | null;
}

/**
 * Whether the health crawl reads an address: it does not follow subdomains, and takes the www
 * twin only when the home page leads there (a re-tried home says so by where it was served).
 */
function readByCrawl(
  origin: string,
  siteTwinHostname: string | undefined,
  home: PageSnapshot | null,
): (rawUrl: string) => boolean {
  const hosts = new Set([origin, servedHomeUrl(home, origin)].map((url) => new URL(url).hostname));
  if (siteTwinHostname !== undefined) hosts.add(siteTwinHostname);
  return (rawUrl) => URL.canParse(rawUrl) && hosts.has(new URL(rawUrl).hostname);
}

/**
 * The addresses that are the home page itself: its own and where it is served. None unless it was
 * read as a page, since a redirect to an error page says nothing about where the home is.
 */
function homeAddressesOf(home: PageSnapshot | null): ReadonlySet<string> {
  if (home === null || !isOkHtml(home)) return new Set();
  const served = safeNormalize(home.finalUrl);
  return new Set(served === null ? [home.normalizedUrl] : [home.normalizedUrl, served]);
}

/** Whether the home page was read as a page, and served by the saved host itself. */
function isServedByOrigin(home: PageSnapshot | null, origin: string): boolean {
  if (home === null || !isOkHtml(home) || !URL.canParse(home.finalUrl)) return false;
  return new URL(home.finalUrl).hostname === new URL(origin).hostname;
}

/** The key pages after this run, the pages it retired, and the sitemap it saw. */
export function keyPageState(
  input: KeyPageInput,
  result: Pick<CrawlResult, 'sitemapUrls' | 'rejectedSeeds' | 'siteTwinHostname'>,
  homeRead: HomeRead,
  pages: readonly PageSnapshot[],
) {
  const home = homeRead.page;
  const siteAnswered = homeRead.verdict.kind === 'ok';
  const isRead = readByCrawl(input.origin, result.siteTwinHostname, home);
  // A stored key page the crawl refused as a seed would stay unread for good, so it is replaced.
  // Only a home page the crawl got from the saved host proves that: after a re-try, an error page
  // or a redirect elsewhere, a later crawl may well read it.
  const isProvenUnread = !homeRead.retried && isServedByOrigin(home, input.origin);
  const rejected = result.rejectedSeeds.map((seed) => seed.url);
  const neverRead = isProvenUnread ? rejected : [];
  const homeUrl = normalizeUrl(input.origin);
  const seen = sitemapPathsOf(result.sitemapUrls, input.origin);
  // A sitemap that could not be read this week is not a sitemap that changed.
  const previousPaths = input.previousSitemapPaths ?? [];
  const sitemapPaths = seen.length === 0 && previousPaths.length > 0 ? [...previousPaths] : seen;
  const homeAddresses = homeAddressesOf(home);
  const candidates = rankKeyPageCandidates({
    siteOrigin: input.origin,
    homeLinks: home?.html == null ? [] : extractLinks(home.html, home.finalUrl).filter(isRead),
    sitemapUrls: result.sitemapUrls.filter(isRead),
    offerings: input.offerings,
  });
  // Where the home page is served (`/` → `/en/`) is the home page, not a page to check beside it.
  const ranked = candidates.filter((url) => !homeAddresses.has(url));
  // A page that now redirects to the home page is gone too, whatever status the redirect ended on.
  const endsAtHome = (page: PageSnapshot): boolean =>
    homeAddresses.has(safeNormalize(page.finalUrl) ?? '');
  const failedReads = pages.filter(
    (page) => page !== home && (pageFailed(page) || endsAtHome(page)),
  );
  const failed = new Set(
    siteAnswered ? [...failedReads.map((page) => page.normalizedUrl), ...neverRead] : [],
  );
  const selection = selectKeyPages({
    previous: input.previousKeyPages,
    // A refused seed stays listed, so that only `failed` can drop it: a changed sitemap must not,
    // when the host filter above hid the address this week.
    ranked: [...ranked, ...rejected],
    failed,
    sitemapChanged:
      siteAnswered &&
      input.previousSitemapPaths !== null &&
      sitemapChanged(input.previousSitemapPaths, sitemapPaths),
  });
  const retired = retiredKeyPages({
    previous: input.previousKeyPages,
    read: pages.filter((page) => page !== home).map((page) => page.normalizedUrl),
    keyPages: selection.keyPages,
    homeUrl,
  });
  return { homeUrl, sitemapPaths, selection, retired };
}
