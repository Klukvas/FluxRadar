// Which catalog directories the site's own pages link to (D-C45).
//
// Only parsing: the outbound links of the pages the health check already read are matched
// against the directory catalog of the site's market. Nothing is fetched, so a link is evidence
// that the site points at a directory, never that the profile there exists or is current.

import { extractLinks } from '@fluxradar/crawler';

import type { DirectoryEntry } from '../sources/local-directories.ts';
import { isWithinDomain } from '../sources/sources.ts';
import { MAX_DIRECTORY_LINKS, type HealthSummary } from './summary.ts';

export type DirectoryLink = HealthSummary['directoryLinks'][number];

const MAX_LINK_LENGTH = 2048;
const GOOGLE_HOST = /^(?:(?:www|maps)\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const GOOGLE_PROFILE_HOSTS: readonly string[] = [
  'g.page',
  'maps.app.goo.gl',
  'business.google.com',
];

/**
 * A search platform's domain serves far more than profiles: a "find us on Google" search link
 * names no business. For those two only a profile address counts, as the answer-side matching
 * reads them (`sources/local-directories.ts`); every other directory counts by its domain.
 */
const PROFILE_ONLY: Readonly<Record<string, (url: URL) => boolean>> = {
  'google-business': (url) => {
    const host = url.hostname.toLowerCase();
    if (GOOGLE_PROFILE_HOSTS.includes(host.replace(/^www\./, ''))) return true;
    if (!GOOGLE_HOST.test(host)) return false;
    return /^\/maps\/place(?:\/|$)/.test(url.pathname) || url.searchParams.has('cid');
  },
  'bing-places': (url) => {
    if (url.hostname.toLowerCase().replace(/^www\./, '') !== 'bing.com') return false;
    const ss = url.searchParams.get('ss') ?? '';
    return (
      (/^\/maps\/?$/.test(url.pathname) &&
        (url.searchParams.has('osid') || ss.startsWith('ypid.'))) ||
      (/^\/local\/?$/.test(url.pathname) && url.searchParams.has('lid'))
    );
  },
};

function isDirectoryProfile(entry: DirectoryEntry, url: URL): boolean {
  const rule = PROFILE_ONLY[entry.key];
  if (rule !== undefined) return rule(url);
  return isWithinDomain(url.hostname.toLowerCase().replace(/^www\./, ''), entry.domain);
}

/** The directory an outbound link points at, or null for any other link. */
export function directoryOfLink(
  href: string,
  catalog: readonly DirectoryEntry[],
): DirectoryEntry | null {
  if (href.length > MAX_LINK_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return catalog.find((entry) => isDirectoryProfile(entry, url)) ?? null;
}

/**
 * One link per directory, the first one in page order: home first, then the key pages. At most
 * `MAX_DIRECTORY_LINKS`.
 */
export function directoryLinksOf(
  pages: readonly { readonly url: string; readonly html: string | null }[],
  catalog: readonly DirectoryEntry[],
): DirectoryLink[] {
  const found = new Map<string, string>();
  for (const page of pages) {
    if (page.html === null) continue;
    for (const href of extractLinks(page.html, page.url)) {
      const entry = directoryOfLink(href, catalog);
      if (entry !== null && !found.has(entry.key)) found.set(entry.key, href);
    }
  }
  return [...found]
    .slice(0, MAX_DIRECTORY_LINKS)
    .map(([directoryKey, url]) => ({ directoryKey, url }));
}
