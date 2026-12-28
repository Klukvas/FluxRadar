// Sources: which websites the answers cite, taken only from this site's own
// answers in the rolling window (D-C45). Another account's answers never feed a
// customer's view, and the raw answer text is not needed here: the domains and
// competitors stored with each answer are enough.

import type { SourceDomainView } from '@fluxradar/contracts';
import { parse as parseHost } from 'tldts';

import { skeletonOf } from '../actions/derive.ts';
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

const MIN_COMPETITOR_NAME_LENGTH = 3;
const HOST_SHAPE = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const CYRILLIC = /\p{Script=Cyrillic}/u;
/** Words for the kind of business, which an address often leaves off the name. */
const BUSINESS_KIND_WORDS: ReadonlySet<string> = new Set(
  [
    'clinic studio center centre group company co ltd llc inc',
    'клініка клиника студія студия центр група группа компанія компания',
    'klinika centrum grupa firma',
  ].flatMap((line) => line.split(' ')),
);

function wordsOf(text: string): string[] {
  return foldName(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');
}

function squashed(text: string): string {
  return wordsOf(text).join('');
}

/**
 * The ways an address may spell a name: whole, and without a leading or trailing kind word
 * when two words or more remain (`Bright Teeth Clinic` at `brightteeth`). One remaining
 * word is not enough: `Kyiv Clinic` must not claim every host called `kyiv`.
 */
function labelSpellings(name: string): string[] {
  const words = wordsOf(name);
  const isKindWord = (word: string | undefined): boolean => BUSINESS_KIND_WORDS.has(word ?? '');
  const variants = [words];
  if (words.length > 2) {
    if (isKindWord(words[0])) variants.push(words.slice(1));
    if (isKindWord(words.at(-1))) variants.push(words.slice(0, -1));
  }
  return variants
    .map((variant) => variant.join(''))
    .filter((spelling) => spelling.length >= MIN_COMPETITOR_NAME_LENGTH);
}

/** A Cyrillic name is met by its Latin transliteration: `ДентКер` at `dentker`. */
function isSpelledAs(label: string, spelling: string): boolean {
  return (
    label === spelling || (CYRILLIC.test(spelling) && skeletonOf(label) === skeletonOf(spelling))
  );
}

/**
 * Whether a host is the site of one of these competitors. The customer's profile and most
 * answers give brand names, not addresses, so a name is read as an address when it is one
 * (`rival.example`: that host and its subdomains, not its parent) and otherwise matches a
 * host whose registrable label is spelled as the name is (`Smile Clinic` and
 * `smile-clinic.example`). Only that label counts: neither the public suffix (`com`,
 * `co.uk`, `com.ua`) nor a subdomain in front of it can make a match, so a competitor
 * called "Com" or "Kyiv" hides neither `x.com.ua` nor `kyiv.1551.ua`.
 */
export function isNamedCompetitorHost(host: string, names: readonly string[]): boolean {
  const registrableLabel = squashed(parseHost(host).domainWithoutSuffix ?? '');
  return names.some((name) => {
    const asHost = hostOf(name);
    if (HOST_SHAPE.test(asHost)) return isWithinDomain(host, asHost);
    return labelSpellings(name).some((spelling) => isSpelledAs(registrableLabel, spelling));
  });
}

/** Every business the answers named as a competitor, with or without an address. */
export function competitorNamesOf(results: readonly SettledResult[]): string[] {
  const names = results.flatMap((result) =>
    result.competitors.map((competitor) => competitor.name),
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
  const competitorNames = competitorNamesOf(answered);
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
      competitor:
        competitorHosts.some((host) => isWithinDomain(domain, host)) ||
        isNamedCompetitorHost(domain, competitorNames),
    }));
}
