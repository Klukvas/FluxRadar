// Sources: which websites the answers cite, taken only from this site's own
// answers in the rolling window (D-C45). Another account's answers never feed a
// customer's view, and the raw answer text is not needed here: the domains and
// competitors stored with each answer are enough.

import type { SourceDomainView } from '@fluxradar/contracts';
import { parse as parseHost } from 'tldts';

import {
  foldName,
  hostOf,
  isAnswered,
  weeklyResultsIn,
  WEEKLY_ENGINES,
  type SettledResult,
} from '../metrics/visibility-metrics.ts';

export const SOURCES_LIMIT = 20;

interface Tally {
  answers: number;
  urls: Set<string>;
}

/** The site itself, a subdomain of it or a parent of it: how the customer's own site is told from a cited domain. */
export function sameSite(domain: string, ownHost: string): boolean {
  return domain === ownHost || domain.endsWith(`.${ownHost}`) || ownHost.endsWith(`.${domain}`);
}

/**
 * `host` is `domain` or one of its subdomains, never its parent: a competitor at
 * `rival.zocdoc.com` says nothing about `zocdoc.com`, which stays a place to appear.
 */
export function isWithinDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

const MIN_TRACKED_NAME_LENGTH = 3;
const HOST_SHAPE = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

function squashed(text: string): string {
  return foldName(text).replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Whether a host is one of the competitors the customer tracks. The profile keeps
 * brand names, not addresses, so a name is read as an address when it is one
 * (`rival.example`: that host and its subdomains, not its parent) and otherwise
 * matches a host whose registrable label is spelled as the name does (`Smile Clinic`
 * and `smile-clinic.example`). Only that label counts: neither the public suffix
 * (`com`, `co.uk`, `com.ua`) nor a subdomain in front of it can make a match, so a
 * competitor called "Com" or "Kyiv" hides neither `x.com.ua` nor `kyiv.1551.ua`.
 */
export function isTrackedCompetitorHost(host: string, trackedNames: readonly string[]): boolean {
  const registrableLabel = squashed(parseHost(host).domainWithoutSuffix ?? '');
  return trackedNames.some((name) => {
    const asHost = hostOf(name);
    if (HOST_SHAPE.test(asHost)) return isWithinDomain(host, asHost);
    const wanted = squashed(name);
    return wanted.length >= MIN_TRACKED_NAME_LENGTH && registrableLabel === wanted;
  });
}

/** The hosts of the businesses the answers named as competitors, www-stripped. */
export function competitorHostsOf(results: readonly SettledResult[]): Set<string> {
  const hosts = new Set<string>();
  for (const result of results) {
    for (const competitor of result.competitors) {
      if (competitor.domain !== null && competitor.domain !== '')
        hosts.add(hostOf(competitor.domain));
    }
  }
  return hosts;
}

/** Answers per domain (one count per answer), citation links per domain; top 20. */
export function buildSources(input: {
  readonly results: readonly SettledResult[];
  readonly weeks: readonly string[];
  readonly ownHost: string;
}): SourceDomainView[] {
  const answered = weeklyResultsIn(input.results, WEEKLY_ENGINES, input.weeks).filter(isAnswered);
  const competitorHosts = competitorHostsOf(answered);
  const tallies = new Map<string, Tally>();
  for (const result of answered) {
    const domains = new Set<string>(result.sourceDomains.map(hostOf));
    for (const citation of result.citations) {
      const domain = hostOf(citation.domain);
      domains.add(domain);
      const tally = tallies.get(domain) ?? { answers: 0, urls: new Set<string>() };
      tally.urls.add(citation.url);
      tallies.set(domain, tally);
    }
    for (const domain of domains) {
      const tally = tallies.get(domain) ?? { answers: 0, urls: new Set<string>() };
      tally.answers += 1;
      tallies.set(domain, tally);
    }
  }
  return [...tallies.entries()]
    .filter(([domain]) => domain !== '')
    .sort(
      ([domainA, a], [domainB, b]) =>
        b.answers - a.answers || b.urls.size - a.urls.size || domainA.localeCompare(domainB),
    )
    .slice(0, SOURCES_LIMIT)
    .map(([domain, tally]) => ({
      domain,
      answers: tally.answers,
      citations: tally.urls.size,
      ownSite: sameSite(domain, input.ownHost),
      competitor: [...competitorHosts].some((host) => isWithinDomain(domain, host)),
    }));
}
