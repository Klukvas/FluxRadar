// Reading an answer deterministically (PLAN section 12).
//
// Whether the brand is named, where, which of the customer's tracked competitors
// are named and which pages were cited are decided here with no model in the
// loop, so the same stored text always gives the same numbers. Extraction (a
// model reading the text for businesses nobody listed) only adds names; it never
// decides whether the brand was mentioned.

import { foldForMatching, geoAnswerPosition, shareOfVoiceMentions, textNames } from '@fluxradar/ai';
import { getDomain } from 'tldts';

import type { StoredCitation, StoredCompetitor } from './answer-json.ts';
import type { ExtractionResult } from './engines.ts';

export interface ParseBrand {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly domain: string;
}

export interface ParseAnswerInput {
  readonly text: string;
  readonly citations: readonly { readonly url: string; readonly title: string | null }[];
  readonly brand: ParseBrand;
  /** SiteProfile.competitorsJson cut to tier.competitorLimit. */
  readonly trackedCompetitors: readonly string[];
  readonly extracted?: ExtractionResult;
  /** A tracked competitor the question itself named is not counted: the answer may only echo it. */
  readonly question?: string;
}

export interface ParsedAnswer {
  readonly brandMentioned: boolean;
  readonly position: number | null;
  readonly positionKind: 'list' | 'prose' | null;
  readonly competitors: readonly StoredCompetitor[];
  readonly citations: readonly StoredCitation[];
  readonly sourceDomains: readonly string[];
}

// ---------------------------------------------------------------------------
// Names and domains
// ---------------------------------------------------------------------------

/** Typographic apostrophes and prime marks, replaced one for one so offsets hold. */
const APOSTROPHES = /[\u2018\u2019\u02bc\u02b9\u0060\u00b4\u2032]/gu;

function withPlainApostrophes(text: string): string {
  return text.replace(APOSTROPHES, "'");
}

function normalizedName(name: string): string {
  return withPlainApostrophes(name).replace(/\s+/gu, ' ').trim();
}

/** Two names that fold alike are one name. */
function nameKey(name: string): string {
  return foldForMatching(normalizedName(name)).replace(/['\s]+/gu, '');
}

/** The host of a URL or a bare `host/path` string, lower case, without `www.`. */
function hostOf(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const host = new URL(candidate).hostname.toLowerCase().replace(/\.$/u, '');
    return host === '' ? null : host.replace(/^www\./u, '');
  } catch {
    return null;
  }
}

/** `shop.example.co.uk` and `example.co.uk` are one source; an address without a suffix is none. */
export function registrableDomain(value: string): string | null {
  const host = hostOf(value);
  if (host === null) return null;
  return getDomain(host) ?? null;
}

function looksLikeDomain(value: string): boolean {
  return /^[^\s/]+\.[a-z\u0430-\u044f]{2,}(?:\/\S*)?$/iu.test(value.trim()) && !/\s/u.test(value);
}

// ---------------------------------------------------------------------------
// Brand
// ---------------------------------------------------------------------------

function brandVariants(brand: ParseBrand): readonly string[] {
  const host = hostOf(brand.domain);
  const variants = [brand.name, ...brand.aliases, ...(host === null ? [] : [host])]
    .map(normalizedName)
    .filter((variant) => variant.length >= 2);
  return [...new Map(variants.map((variant) => [foldForMatching(variant), variant])).values()];
}

/**
 * The answer with every occurrence of `variant` that sits inside a longer word
 * blanked out, offsets unchanged. The shared position finder matches substrings;
 * this keeps "Smile" inside "Smiley" from being where the brand was placed.
 */
function maskInnerOccurrences(foldedAnswer: string, foldedVariant: string): string {
  let masked = foldedAnswer;
  let index = masked.indexOf(foldedVariant);
  while (index !== -1) {
    const before = masked.slice(0, index).match(/[\p{L}\p{N}]$/u);
    const after = masked.slice(index + foldedVariant.length).match(/^[\p{L}\p{N}]/u);
    if (before !== null || after !== null) {
      masked =
        masked.slice(0, index) +
        '\u00b7'.repeat(foldedVariant.length) +
        masked.slice(index + foldedVariant.length);
    }
    index = masked.indexOf(foldedVariant, index + foldedVariant.length);
  }
  return masked;
}

interface BrandReading {
  readonly mentioned: boolean;
  readonly position: number | null;
  readonly positionKind: 'list' | 'prose' | null;
}

function readBrand(input: ParseAnswerInput, answer: string): BrandReading {
  const matched = brandVariants(input.brand).filter((variant) => textNames(answer, variant));
  const [primary] = matched;
  if (primary === undefined) return { mentioned: false, position: null, positionKind: null };
  const masked = maskInnerOccurrences(foldForMatching(answer), foldForMatching(primary));
  const place = geoAnswerPosition({ answer: masked, brand: primary });
  if (place === null) return { mentioned: true, position: null, positionKind: null };
  return place.kind === 'list'
    ? { mentioned: true, position: place.rank, positionKind: 'list' }
    : { mentioned: true, position: null, positionKind: 'prose' };
}

// ---------------------------------------------------------------------------
// Competitors
// ---------------------------------------------------------------------------

function trackedMentions(input: ParseAnswerInput, answer: string): readonly StoredCompetitor[] {
  const question = input.question ?? '';
  const tracked = input.trackedCompetitors
    .map(normalizedName)
    .filter((name) => name !== '' && !textNames(question, name));
  const { competitorsMentioned } = shareOfVoiceMentions({
    answer,
    brand: normalizedName(input.brand.name),
    competitors: tracked,
  });
  return tracked
    .filter((name) => competitorsMentioned.has(name))
    .map((name) => ({ name, source: 'tracked', domain: null }));
}

function isBrandItself(
  business: { readonly name: string; readonly domain: string | null },
  brand: ParseBrand,
): boolean {
  const brandDomain = registrableDomain(brand.domain);
  const businessDomain = business.domain === null ? null : registrableDomain(business.domain);
  if (brandDomain !== null && businessDomain === brandDomain) return true;
  return [brand.name, ...brand.aliases].some(
    (own) => own.trim() !== '' && textNames(normalizedName(business.name), normalizedName(own)),
  );
}

/** The part of a domain a person would call the name: `dentcare` for `dentcare.com.ua`. */
function domainLabel(domain: string | null): string | null {
  if (domain === null) return null;
  const registrable = registrableDomain(domain);
  return registrable === null ? null : (registrable.split('.')[0] ?? null);
}

function extractedBusinesses(
  input: ParseAnswerInput,
  tracked: readonly StoredCompetitor[],
): readonly StoredCompetitor[] {
  const extracted = input.extracted;
  if (extracted === undefined || extracted.fallback) return [];
  const trackedKeys = new Set(input.trackedCompetitors.map(nameKey));
  const result: StoredCompetitor[] = [];
  for (const raw of extracted.businesses) {
    const name = normalizedName(raw.name);
    // A model that names a business only by its site gives the site as the name.
    const domain = raw.domain ?? (looksLikeDomain(name) ? name : null);
    const business = { name, domain: domain === null ? null : hostOf(domain) };
    if (name === '' || isBrandItself(business, input.brand)) continue;
    const label = domainLabel(business.domain);
    const trackedName = [...trackedKeys].find(
      (key) => key === nameKey(name) || (label !== null && key === nameKey(label)),
    );
    // A business the customer already tracks keeps its own spelling and stays tracked.
    if (trackedName !== undefined) {
      const already = tracked.find((entry) => nameKey(entry.name) === trackedName);
      if (already !== undefined) {
        // Same business, now with its site: the merge keeps the first spelling and adds the domain.
        if (business.domain !== null) result.push({ ...already, domain: business.domain });
        continue;
      }
      const own = input.trackedCompetitors.find((candidate) => nameKey(candidate) === trackedName);
      if (own === undefined || textNames(input.question ?? '', own)) continue;
      result.push({ name: normalizedName(own), source: 'tracked', domain: business.domain });
      continue;
    }
    result.push({ name, source: 'extracted', domain: business.domain });
  }
  return result;
}

function mergeCompetitors(lists: readonly (readonly StoredCompetitor[])[]): StoredCompetitor[] {
  const seen = new Map<string, number>();
  const merged: StoredCompetitor[] = [];
  for (const competitor of lists.flat()) {
    const key = nameKey(competitor.name);
    if (key === '') continue;
    const index = seen.get(key);
    if (index === undefined) {
      seen.set(key, merged.length);
      merged.push(competitor);
    } else if (merged[index]?.domain === null && competitor.domain !== null) {
      merged[index] = { ...merged[index], domain: competitor.domain } as StoredCompetitor;
    }
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Citations
// ---------------------------------------------------------------------------

function storedCitations(citations: ParseAnswerInput['citations']): {
  readonly kept: readonly StoredCitation[];
  readonly domains: readonly string[];
} {
  const seen = new Set<string>();
  const kept: StoredCitation[] = [];
  const domains = new Set<string>();
  for (const citation of citations) {
    const key = citation.url.split('#')[0] ?? citation.url;
    if (seen.has(key) || !/^https?:\/\//iu.test(citation.url)) continue;
    const domain = registrableDomain(citation.url);
    if (domain === null) continue;
    seen.add(key);
    const title = citation.title?.trim() ?? '';
    kept.push({ url: citation.url, title: title === '' ? null : title, domain });
    domains.add(domain);
  }
  return { kept, domains: [...domains] };
}

// ---------------------------------------------------------------------------

export function parseAnswer(input: ParseAnswerInput): ParsedAnswer {
  const answer = withPlainApostrophes(input.text);
  const brand = readBrand(input, answer);
  const tracked = trackedMentions(input, answer);
  const cited = storedCitations(input.citations);
  // An extraction that fell back found nothing; its lists are not trusted.
  const extractedDomains = (
    input.extracted?.fallback === false ? input.extracted.sourceDomains : []
  )
    .map(registrableDomain)
    .filter((domain): domain is string => domain !== null);
  return {
    brandMentioned: brand.mentioned,
    position: brand.position,
    positionKind: brand.positionKind,
    competitors: mergeCompetitors([tracked, extractedBusinesses(input, tracked)]),
    citations: cited.kept,
    sourceDomains: [...new Set([...cited.domains, ...extractedDomains])],
  };
}
