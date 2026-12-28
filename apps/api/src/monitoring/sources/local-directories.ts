// The catalogue of local directories a business should be listed in, from
// config/monitoring/local-directories.json.
//
// The file is data: adding a directory is a data-only diff. It is validated here
// and read once per process, like the question templates. A market is chosen by
// the site: a `.pl` domain or a Polish market language reads the Polish list, a
// Ukrainian or Russian one the Ukrainian list; the global list applies to all.

import { readFileSync } from 'node:fs';
import {
  MONITORING_NICHE_KEYS,
  type LocalDirectoryView,
  type MonitoringNicheKey,
} from '@fluxradar/contracts';
import { z } from 'zod';

import { foldName, hostOf, type SettledResult } from '../metrics/visibility-metrics.ts';
import { competitorMatcher } from './competitor-matcher.ts';
import { competitorNamesOf, isWithinDomain, sameSite } from './sources.ts';

const DIRECTORY_FILE = new URL(
  '../../../config/monitoring/local-directories.json',
  import.meta.url,
);
/** Domains found in answers become suggestions only when at least this many answers cite them. */
export const FOUND_IN_ANSWERS_MIN_ANSWERS = 2;
export const FOUND_IN_ANSWERS_LIMIT = 10;
const MIN_BRAND_NEEDLE_LENGTH = 3;

const directorySchema = z.strictObject({
  key: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().min(1),
  domain: z.string().regex(/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/),
  niches: z.array(z.enum(MONITORING_NICHE_KEYS)).min(1).optional(),
});

const directoriesFileSchema = z.strictObject({
  version: z.literal(1),
  markets: z.strictObject({
    global: z.array(directorySchema),
    ua: z.array(directorySchema),
    pl: z.array(directorySchema),
  }),
});

export type LocalDirectoriesConfig = z.infer<typeof directoriesFileSchema>;
export type DirectoryEntry = z.infer<typeof directorySchema>;

export function parseLocalDirectories(raw: unknown): LocalDirectoriesConfig {
  const config = directoriesFileSchema.parse(raw);
  const keys = Object.values(config.markets)
    .flat()
    .map((entry) => entry.key);
  if (new Set(keys).size !== keys.length) throw new Error('local directory keys must be unique');
  return config;
}

let cached: LocalDirectoriesConfig | null = null;

/** The catalogue, read and validated once per process. A bad file fails loudly. */
export function localDirectories(file: URL = DIRECTORY_FILE): LocalDirectoriesConfig {
  if (file !== DIRECTORY_FILE) return parseLocalDirectories(JSON.parse(readFileSync(file, 'utf8')));
  cached ??= parseLocalDirectories(JSON.parse(readFileSync(file, 'utf8')));
  return cached;
}

export interface DirectoryMarketInput {
  readonly domain: string;
  readonly marketLanguage: string;
}

function isPolishMarket(site: DirectoryMarketInput): boolean {
  return hostOf(site.domain).endsWith('.pl') || site.marketLanguage === 'pl';
}

function isUkrainianMarket(site: DirectoryMarketInput): boolean {
  const host = hostOf(site.domain);
  return host.endsWith('.ua') || site.marketLanguage === 'uk' || site.marketLanguage === 'ru';
}

/** The directories that apply to this site: global, plus its market's, narrowed by niche. */
export function catalogFor(
  site: DirectoryMarketInput,
  niche: MonitoringNicheKey | null,
  config: LocalDirectoriesConfig = localDirectories(),
): readonly DirectoryEntry[] {
  const market = isPolishMarket(site)
    ? config.markets.pl
    : isUkrainianMarket(site)
      ? config.markets.ua
      : [];
  return [...config.markets.global, ...market].filter(
    (entry) => entry.niches === undefined || (niche !== null && entry.niches.includes(niche)),
  );
}

function onDomain(urlHost: string, domain: string): boolean {
  return urlHost === domain || urlHost.endsWith(`.${domain}`);
}

/** `google.com`, `google.pl`, `google.co.uk`, `google.com.ua`: Google's own domains, never `google.attacker.com`. */
const GOOGLE_HOST = /^(?:(?:www|maps)\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const GOOGLE_MAPS_HOST = /^maps\.google\./;
const GOOGLE_PLACE_PATH = /^\/maps\/place(?:\/|$)/;
const GOOGLE_MAPS_PATH = /^\/maps\/?$/;
const GOOGLE_ROOT_PATH = /^\/$/;
const BING_MAPS_PATH = /^\/maps\/?$/;
const BING_LOCAL_PATH = /^\/local\/?$/;
const BING_PLACE_ID_PREFIX = 'ypid.';
const SINGLE_PROFILE_HOSTS: readonly string[] = [
  'g.page',
  'maps.app.goo.gl',
  'business.google.com',
];

function normalisedHost(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, '');
}

/**
 * Where a business profile lives on directories whose domain also serves pages
 * that are no profile at all. A Google search or news URL on google.com says
 * nothing about the business, and neither does a Maps search or a Bing web
 * search: only a Maps place page or place (`cid`) link, a g.page short link, a
 * Maps share link and the Business Profile manager count for Google, and only
 * a Bing entity link (a Maps `ss=ypid.` or `osid` link, a `/local?lid=` link)
 * for Bing Places. A Bing Maps search or directions page names no business.
 */
const PROFILE_PAGE_RULES: Readonly<Record<string, (url: URL) => boolean>> = {
  'google-business': (url) => {
    const host = normalisedHost(url);
    if (SINGLE_PROFILE_HOSTS.includes(host)) return true;
    const googleHost = url.hostname.toLowerCase();
    if (!GOOGLE_HOST.test(googleHost)) return false;
    if (GOOGLE_PLACE_PATH.test(url.pathname)) return true;
    if (!url.searchParams.has('cid')) return false;
    // The bare `/?cid=` form is Maps' own; on google.com it is a web search that happens to carry a `cid`.
    return (
      GOOGLE_MAPS_PATH.test(url.pathname) ||
      (GOOGLE_ROOT_PATH.test(url.pathname) && GOOGLE_MAPS_HOST.test(googleHost))
    );
  },
  'bing-places': (url) => {
    if (normalisedHost(url) !== 'bing.com') return false;
    if (BING_MAPS_PATH.test(url.pathname)) {
      return (
        url.searchParams.has('osid') ||
        (url.searchParams.get('ss') ?? '').startsWith(BING_PLACE_ID_PREFIX)
      );
    }
    return BING_LOCAL_PATH.test(url.pathname) && url.searchParams.has('lid');
  },
};

/** Hosts whose pages are searched or browsed, never a directory to suggest, whatever the path. */
function isSearchPlatformHost(host: string): boolean {
  return (
    GOOGLE_HOST.test(host) || SINGLE_PROFILE_HOSTS.includes(host) || onDomain(host, 'bing.com')
  );
}

function isProfilePage(entry: DirectoryEntry, page: CitedPage): boolean {
  const rule = PROFILE_PAGE_RULES[entry.key];
  if (rule === undefined) return onDomain(page.host, entry.domain);
  try {
    return rule(new URL(page.url));
  } catch {
    return false;
  }
}

function cleanUrlHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export interface DirectoryBrand {
  readonly names: readonly string[];
  readonly host: string;
}

/** Lower-case words only: a slug `smile-clinic-kyiv` and a name `Smile Clinic` squash to the same words. */
function words(text: string): string {
  return ` ${foldName(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
}

/**
 * A cited URL names the brand when its address or its title carries the brand's
 * name or the site's domain as whole words (`smile` is not found in `smiley`).
 */
function namesBrand(
  citation: { url: string; title: string | null },
  brand: DirectoryBrand,
): boolean {
  const haystack = words(`${decodeUrlText(citation.url)} ${citation.title ?? ''}`);
  return [brand.host, ...brand.names]
    .map(words)
    .filter((needle) => needle.trim().length >= MIN_BRAND_NEEDLE_LENGTH)
    .some((needle) => haystack.includes(needle));
}

function decodeUrlText(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

interface CitedPage {
  readonly url: string;
  readonly title: string | null;
  readonly host: string;
}

function citedPages(results: readonly SettledResult[]): {
  pages: CitedPage[];
  answersByHost: Map<string, number>;
} {
  const pages: CitedPage[] = [];
  const answersByHost = new Map<string, Set<number>>();
  results.forEach((result, index) => {
    for (const citation of result.citations) {
      const host = cleanUrlHost(citation.url);
      if (host === null) continue;
      pages.push({ url: citation.url, title: citation.title, host });
      answersByHost.set(host, (answersByHost.get(host) ?? new Set<number>()).add(index));
    }
  });
  return {
    pages,
    answersByHost: new Map([...answersByHost].map(([host, answers]) => [host, answers.size])),
  };
}

/**
 * The directory table of one site: every catalogue entry for its market, plus the
 * domains the answers keep citing that are neither the site (or a subdomain or parent
 * of it), a competitor (named in the answers or tracked by the customer; its own host or
 * a subdomain of it, never its parent) nor
 * already in the catalogue. A directory is "found in answers" only when a cited
 * page on it names the brand; otherwise it is a place to appear, not a verdict
 * that the business is missing from it.
 */
export function buildLocalDirectories(input: {
  readonly catalog: readonly DirectoryEntry[];
  readonly results: readonly SettledResult[];
  readonly brand: DirectoryBrand;
  readonly competitorHosts: ReadonlySet<string>;
  /** The competitor names the customer tracks, whether or not an answer of the window named them. */
  readonly trackedCompetitors?: readonly string[];
}): LocalDirectoryView[] {
  const { pages, answersByHost } = citedPages(input.results);
  const presenceOn = (
    isOnDirectory: (page: CitedPage) => boolean,
  ): LocalDirectoryView['evidenceUrl'] =>
    pages.find((page) => isOnDirectory(page) && namesBrand(page, input.brand))?.url ?? null;

  const fromCatalog = input.catalog.map((entry): LocalDirectoryView => {
    const evidenceUrl = presenceOn((page) => isProfilePage(entry, page));
    return {
      key: entry.key,
      name: entry.name,
      domain: entry.domain,
      origin: 'catalog',
      presence: evidenceUrl === null ? 'not-found-in-answers' : 'found-in-answers',
      evidenceUrl,
    };
  });

  // Most answers name a competitor without its address, so the names count as much as the hosts.
  const isNamedCompetitor = competitorMatcher([
    ...(input.trackedCompetitors ?? []),
    ...competitorNamesOf(input.results),
  ]);
  const isCompetitor = (host: string): boolean =>
    [...input.competitorHosts].some((competitor) => isWithinDomain(host, competitor)) ||
    isNamedCompetitor(host);
  const known = (host: string): boolean =>
    sameSite(host, input.brand.host) ||
    isCompetitor(host) ||
    isSearchPlatformHost(host) ||
    input.catalog.some((entry) => onDomain(host, entry.domain)) ||
    pages.some(
      (page) => page.host === host && input.catalog.some((entry) => isProfilePage(entry, page)),
    );
  const fromAnswers = [...answersByHost]
    .filter(([host, answers]) => answers >= FOUND_IN_ANSWERS_MIN_ANSWERS && !known(host))
    .sort(([hostA, a], [hostB, b]) => b - a || hostA.localeCompare(hostB))
    .slice(0, FOUND_IN_ANSWERS_LIMIT)
    .map(([host]): LocalDirectoryView => {
      const evidenceUrl = presenceOn((page) => onDomain(page.host, host));
      return {
        key: `answers-${host.replace(/[^a-z0-9]+/g, '-')}`,
        name: host,
        domain: host,
        origin: 'found-in-answers',
        presence: evidenceUrl === null ? 'not-found-in-answers' : 'found-in-answers',
        evidenceUrl,
      };
    });
  return [...fromCatalog, ...fromAnswers];
}
