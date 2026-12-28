// Sources: which websites the answers cite, taken only from this site's own
// answers in the rolling window (D-C45). Another account's answers never feed a
// customer's view, and the raw answer text is not needed here: the domains and
// competitors stored with each answer are enough.

import type { SourceDomainView } from '@fluxradar/contracts';

import {
  hostOf,
  isAnswered,
  weeklyResultsIn,
  WEEKLY_ENGINES,
  type SettledResult,
} from '../metrics/visibility-metrics.ts';
import { competitorMatcher, isWithinDomain } from './competitor-matcher.ts';

export { isNamedCompetitorHost, isWithinDomain } from './competitor-matcher.ts';

export const SOURCES_LIMIT = 20;

interface Tally {
  answers: number;
  urls: Set<string>;
}

/** The site itself, a subdomain of it or a parent of it: how the customer's own site is told from a cited domain. */
export function sameSite(domain: string, ownHost: string): boolean {
  return domain === ownHost || domain.endsWith(`.${ownHost}`) || ownHost.endsWith(`.${domain}`);
}

/** Every business the answers named as a competitor, with or without an address. */
export function competitorNamesOf(results: readonly SettledResult[]): string[] {
  const names = results.flatMap((result) =>
    result.competitors.map((competitor) => competitor.name),
  );
  return [...new Set(names)];
}

/** Of those, the ones the customer entered themselves, as each answer recorded it. */
function trackedNamesOf(results: readonly SettledResult[]): string[] {
  const names = results.flatMap((result) =>
    result.competitors
      .filter((competitor) => competitor.source === 'tracked')
      .map((competitor) => competitor.name),
  );
  return [...new Set(names)];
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
  const competitorHosts = [...competitorHostsOf(answered)];
  const isNamedCompetitor = competitorMatcher(
    competitorNamesOf(answered),
    trackedNamesOf(answered),
  );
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
    .map(([domain, tally]) => {
      const ownSite = sameSite(domain, input.ownHost);
      return {
        domain,
        answers: tally.answers,
        citations: tally.urls.size,
        ownSite,
        competitor:
          !ownSite &&
          (competitorHosts.some((host) => isWithinDomain(domain, host)) ||
            isNamedCompetitor(domain)),
      };
    });
}
