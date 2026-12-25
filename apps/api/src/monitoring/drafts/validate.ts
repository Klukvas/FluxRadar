// What a draft must be before it is stored, one rule set per kind.
//
// A draft is text the customer pastes onto their own site, so it must never state a fact they
// did not give: a FAQ answer may carry a number, a price, a phone, an email or an address only
// when that value is in the input, and anything else must be a `[placeholder]`. A schema draft
// may only use the allowed types, link to the site itself or to the directory profiles the site
// already links to, and leave out ratings, reviews and contact data the profile does not hold.
// An llms.txt draft is plain markdown that links only to the site. An answer that fails is
// stored nowhere.

import type { MonitoringMarketLanguage } from '@fluxradar/contracts';
import { z } from 'zod';

import { matchesQuestionLanguage } from '../questions/language.ts';
import { registrableDomain } from '../runs/answer-parse.ts';
import {
  FAQ_ANSWER_MAX_LENGTH,
  FAQ_MAX_ITEMS,
  FAQ_MIN_ITEMS,
  FAQ_QUESTION_MAX_LENGTH,
} from './prompts.ts';

export type DraftCheck<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problems: readonly string[] };

/** The most a schema or llms.txt draft may weigh: 8 KiB. */
export const MAX_DRAFT_BYTES = 8 * 1024;

/**
 * The most a FAQ draft's JSON-LD may weigh. Eight items of 200 + 700 characters are 7,200
 * characters, up to 3 bytes each in UTF-8 (Cyrillic is 2): about 22 KB with the structure, so the
 * 8 KiB of the other drafts would refuse the largest valid answer after it was paid for.
 */
export const MAX_FAQ_JSON_LD_BYTES = 24 * 1024;

export interface FaqItem {
  readonly q: string;
  readonly a: string;
}

const faqAnswerSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        q: z.string().trim().min(1).max(FAQ_QUESTION_MAX_LENGTH),
        a: z.string().trim().min(1).max(FAQ_ANSWER_MAX_LENGTH),
      }),
    )
    .min(FAQ_MIN_ITEMS)
    .max(FAQ_MAX_ITEMS),
});

// ---------------------------------------------------------------------------
// Facts that must come from the input
// ---------------------------------------------------------------------------

/**
 * `[price]`, `[години роботи]`: a missing fact named for the customer to fill in. Only words:
 * a bracket holding a digit, a sign or a dot (`[500 UAH]`, `[info@rival.com]`) is a fact in
 * disguise and goes through every check like any other text, and so is a bracket that holds a
 * currency word next to another word (`[price in USD]`): see `withoutPlaceholders`.
 */
const PLACEHOLDER = /\[[\p{L}\p{M} '’,/–—()-]{1,60}\]/gu;
/** What the redaction step leaves behind; never part of an answer for a customer's site. */
const REDACTION_MARKER = /\[redacted/iu;
/** `rival[.]com`, `info[at]rival.com`: a dot or an at-sign spelled to slip past the checks. */
const OBFUSCATED_DOT = /\s*[[(]\s*(?:\.|dot|крапка|точка)\s*[\])]\s*/giu;
const OBFUSCATED_AT = /\s*[[(]\s*(?:@|at|собака|собачк\p{L}*|равлик\p{L}*)\s*[\])]\s*/giu;
/**
 * Characters a reader never sees, whatever their category: zero-width and bidi marks, the soft
 * hyphen, variation selectors, the Hangul fillers, tag characters. They split a digit run or a
 * domain unseen (`\p{Cf}` alone misses the fillers and the variation selectors). The Braille blank
 * (U+2800) is not default-ignorable but draws as a blank, so it is listed by hand.
 */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;
/**
 * An emoji with its variation selectors and zero-width joiners: the one place where invisible
 * characters are part of what is shown (a family, a flag with a presentation selector).
 */
const EMOJI_SEQUENCE =
  /\p{Extended_Pictographic}[\uFE0E\uFE0F]?(?:\u200D\p{Extended_Pictographic}[\uFE0E\uFE0F]?)*/gu;
const KEPT_OR_INVISIBLE = new RegExp(`(${EMOJI_SEQUENCE.source})|${INVISIBLE.source}`, 'gu');
/** The ideographic and the halfwidth full stop: read as a dot by a browser's address bar. */
const IDEOGRAPHIC_FULL_STOPS = /[\u3002\uFF61]/gu;
const NUMERO_SIGN = '№';
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const URL_LIKE = /\b(?:https?:\/\/|www\.)[^\s<>"'()\]]+/giu;
/**
 * A bare domain: labels in any script, then a Latin or punycode top level, or one of the
 * Cyrillic ones. Other Cyrillic words after a dot (`м.Київ`) are not domains.
 */
const BARE_DOMAIN =
  /(?<![\p{L}\p{N}_-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+(?:xn--[a-z0-9-]{2,59}|[a-z]{2,24}|укр|рф|бел|срб|қаз)(?![\p{L}\p{N}-])/giu;
const PHONE = /\+?\p{Nd}[\p{Nd}\s().-]{5,}\p{Nd}/gu;
const DIGITS = /\p{Nd}+/gu;
const CURRENCY_SIGN = /[$€£₴₽¥₸]|\bzł/giu;
const CURRENCY_WORD =
  /(?<!\p{L})(?:usd|eur|uah|pln|gbp|rub|грн|гривн\p{L}*|гривен\p{L}*|руб|рубл(?!ен)\p{L}*|злот\p{L}*|dollar\p{L}*|долар\p{L}*|доллар\p{L}*|euros?|євро|евро|hryvni\p{L}*|zlot\p{L}*)(?!\p{L})/giu;
const HTML_TAG = /<\/?[a-z!?][^>]*>?/iu;

function matchesOf(text: string, pattern: RegExp): readonly string[] {
  return [...text.matchAll(pattern)].map((match) => match[0]);
}

function digitsOnly(text: string): string {
  return text.replace(/\P{Nd}+/gu, '');
}

/**
 * A copy to CHECK, never to store: invisible characters dropped first (so they cannot hide a
 * look-alike from the compatibility folding), then compatibility forms folded (fullwidth digits,
 * ligatures) and ideographic full stops read as dots, so a look-alike is read as what it is.
 * The numero sign stays: NFKC would turn it into "No", and a clinic's "№1" is a name.
 */
function normalised(text: string): string {
  return text
    .replace(INVISIBLE, '')
    .split(NUMERO_SIGN)
    .map((part) => part.normalize('NFKC'))
    .join(NUMERO_SIGN)
    .replace(IDEOGRAPHIC_FULL_STOPS, '.');
}

/**
 * The text to STORE: what the model wrote, with the invisible characters taken out except inside an
 * emoji, and nothing else changed. A visible compatibility form (`м²`, `…`, `™`) stays as written;
 * the checks read a normalised copy of it instead.
 */
function stored(text: string): string {
  return text.replace(KEPT_OR_INVISIBLE, (_match, emoji: string | undefined) => emoji ?? '');
}

/** A bracket of words holds a fact, not a gap to fill, when it names a currency next to another word. */
function isFactBracket(bracket: string): boolean {
  const inner = bracket.slice(1, -1);
  const words = inner.split(/[\s/–—,()-]+/u).filter((word) => word !== '');
  return words.length > 1 && matchesOf(inner, CURRENCY_WORD).length > 0;
}

/** The text with its placeholders blanked; a bracket that is a fact in disguise is left in. */
function withoutPlaceholders(text: string): string {
  return text.replace(PLACEHOLDER, (bracket) => (isFactBracket(bracket) ? bracket : ' '));
}

function unobfuscated(text: string): string {
  return text.replace(OBFUSCATED_DOT, '.').replace(OBFUSCATED_AT, '@');
}

/** A normalised URL for comparison: lower case, no scheme, no `www.`, no trailing slash or dot. */
function urlKey(url: string): string {
  return url
    .toLowerCase()
    .replace(/^https?:\/\//u, '')
    .replace(/^www\./u, '')
    .replace(/[/.,;:!?]+$/u, '');
}

interface InputFacts {
  readonly lower: string;
  readonly digitRuns: ReadonlySet<string>;
  readonly phoneDigits: readonly string[];
  readonly urlKeys: readonly string[];
}

function inputFacts(rawInputText: string): InputFacts {
  const inputText = normalised(rawInputText);
  const lower = inputText.toLowerCase();
  return {
    lower,
    digitRuns: new Set(matchesOf(inputText, DIGITS)),
    phoneDigits: matchesOf(inputText, PHONE).map(digitsOnly),
    urlKeys: [...matchesOf(inputText, URL_LIKE), ...matchesOf(inputText, BARE_DOMAIN)].map(urlKey),
  };
}

function urlInInput(found: string, facts: InputFacts): boolean {
  const key = urlKey(found);
  return key === '' || facts.urlKeys.some((known) => known === key || known.startsWith(`${key}/`));
}

/** What in `text` states a fact the input does not hold; placeholders are allowed. */
export function offInputFacts(rawText: string, inputText: string): readonly string[] {
  const facts = inputFacts(inputText);
  const text = unobfuscated(normalised(rawText));
  const stripped = withoutPlaceholders(text);
  const problems: string[] = [];
  if (REDACTION_MARKER.test(text)) problems.push('contains a redaction marker');
  for (const email of matchesOf(stripped, EMAIL)) {
    if (!facts.lower.includes(email.toLowerCase()))
      problems.push(`email not in the input: ${email}`);
  }
  const withoutEmails = stripped.replace(EMAIL, ' ');
  for (const url of [
    ...matchesOf(withoutEmails, URL_LIKE),
    ...matchesOf(withoutEmails, BARE_DOMAIN),
  ]) {
    if (!urlInInput(url, facts)) problems.push(`address not in the input: ${url}`);
  }
  for (const phone of matchesOf(withoutEmails, PHONE)) {
    const digits = digitsOnly(phone);
    if (!facts.phoneDigits.some((known) => known.includes(digits))) {
      problems.push(`phone number not in the input: ${phone}`);
    }
  }
  for (const run of matchesOf(withoutEmails, DIGITS)) {
    if (!facts.digitRuns.has(run)) problems.push(`number not in the input: ${run}`);
  }
  for (const currency of [
    ...matchesOf(stripped, CURRENCY_SIGN),
    ...matchesOf(stripped, CURRENCY_WORD),
  ]) {
    if (!facts.lower.includes(currency.toLowerCase())) {
      problems.push(`currency not in the input: ${currency}`);
    }
  }
  return [...new Set(problems)];
}

// ---------------------------------------------------------------------------
// FAQ
// ---------------------------------------------------------------------------

export interface FaqCheckContext {
  /** Every fact the model was given (`faqInputText`). */
  readonly inputText: string;
  readonly language: MonitoringMarketLanguage;
  /** Names that may appear in any script (the brand, the domain): left out of the language check. */
  readonly names: readonly string[];
}

function jsonPayload(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
  return JSON.parse(fenced?.[1] ?? trimmed) as unknown;
}

function withoutNames(text: string, names: readonly string[]): string {
  return names
    .map(normalised)
    .filter((name) => name.trim() !== '')
    .reduce((rest, name) => rest.split(name).join(' '), withoutPlaceholders(text));
}

function itemProblems(item: FaqItem, index: number, context: FaqCheckContext): readonly string[] {
  // Checked as a normalised copy; the item itself is stored as written.
  const text = normalised(`${item.q}\n${item.a}`);
  const problems = offInputFacts(text, context.inputText).map(
    (problem) => `item ${String(index + 1)}: ${problem}`,
  );
  if (HTML_TAG.test(text)) problems.push(`item ${String(index + 1)}: contains markup`);
  if (!matchesQuestionLanguage(withoutNames(text, context.names), context.language)) {
    problems.push(`item ${String(index + 1)}: not written in ${context.language}`);
  }
  return problems;
}

export function validateFaqAnswer(
  rawText: string,
  context: FaqCheckContext,
): DraftCheck<readonly FaqItem[]> {
  let payload: unknown;
  try {
    payload = jsonPayload(rawText);
  } catch {
    return { ok: false, problems: ['the answer is not JSON'] };
  }
  const parsed = faqAnswerSchema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, problems: parsed.error.issues.map((issue) => issue.message) };
  }
  // The caps held for the text as written, and taking characters out only shortens it.
  const items = parsed.data.items.map((item) => ({
    q: stored(item.q).trim(),
    a: stored(item.a).trim(),
  }));
  if (items.some((item) => item.q === '' || item.a === '')) {
    return { ok: false, problems: ['an item has no visible text'] };
  }
  const problems = items.flatMap((item, index) => itemProblems(item, index, context));
  return problems.length === 0 ? { ok: true, value: items } : { ok: false, problems };
}

// ---------------------------------------------------------------------------
// Schema (JSON-LD)
// ---------------------------------------------------------------------------

/** LocalBusiness and the niche templates' subtypes of it, Organization, Service and FAQPage. */
export const SCHEMA_TOP_TYPES: readonly string[] = [
  'LocalBusiness',
  'Dentist',
  'LegalService',
  'RealEstateAgent',
  'Store',
  'BeautySalon',
  'AutoRepair',
  'Organization',
  'Service',
  'FAQPage',
];
const SCHEMA_NESTED_TYPES: readonly string[] = [
  ...SCHEMA_TOP_TYPES,
  'Question',
  'Answer',
  'City',
  'Place',
  'AdministrativeArea',
];
/** Never written unless the value comes from the customer's profile. */
export const SCHEMA_FORBIDDEN_PROPERTIES: readonly string[] = [
  'aggregateRating',
  'review',
  'telephone',
  'address',
  'geo',
  'openingHours',
  'priceRange',
];

export interface SchemaCheckContext {
  /** The site's own domain or home URL. */
  readonly siteUrl: string;
  /** The directory profile URLs the health check saw the site link to: the only `sameAs` allowed. */
  readonly directoryUrls: readonly string[];
  /** Every value of the customer's profile, for the forbidden properties. */
  readonly inputValues: readonly string[];
}

const schemaRootSchema = z.looseObject({
  '@context': z.literal('https://schema.org'),
  '@type': z.enum(SCHEMA_TOP_TYPES as [string, ...string[]]),
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringLeaves(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value)];
  if (Array.isArray(value)) return value.flatMap(stringLeaves);
  if (isPlainObject(value)) return Object.values(value).flatMap(stringLeaves);
  return [];
}

function urlProblem(value: string, key: string, context: SchemaCheckContext): string | null {
  if (!/^https?:\/\//iu.test(value)) return null;
  const own = registrableDomain(context.siteUrl);
  if (own !== null && registrableDomain(value) === own) return null;
  if (key === 'sameAs' && context.directoryUrls.includes(value)) return null;
  return `${key}: address outside the site and its directory profiles: ${value}`;
}

function forbiddenProblem(key: string, value: unknown, context: SchemaCheckContext): string | null {
  if (!SCHEMA_FORBIDDEN_PROPERTIES.includes(key)) return null;
  const leaves = stringLeaves(value);
  const fromInput = leaves.length > 0 && leaves.every((leaf) => context.inputValues.includes(leaf));
  return fromInput ? null : `${key}: not from the profile`;
}

function walkSchema(value: unknown, key: string, context: SchemaCheckContext): readonly string[] {
  if (typeof value === 'string') {
    const problem = urlProblem(value, key, context);
    return problem === null ? [] : [problem];
  }
  if (Array.isArray(value)) return value.flatMap((entry) => walkSchema(entry, key, context));
  if (!isPlainObject(value)) return [];
  const problems: string[] = [];
  const type = value['@type'];
  if (type !== undefined && (typeof type !== 'string' || !SCHEMA_NESTED_TYPES.includes(type))) {
    problems.push(`@type not allowed: ${String(type)}`);
  }
  for (const [name, child] of Object.entries(value)) {
    // The vocabulary's own address, checked by the root schema.
    if (name === '@context') continue;
    const forbidden = forbiddenProblem(name, child, context);
    if (forbidden !== null) problems.push(forbidden);
    else problems.push(...walkSchema(child, name, context));
  }
  return problems;
}

export interface SchemaDraftOptions {
  /** The size limit, in bytes of the JSON text; the 8 KiB of a free draft by default. */
  readonly maxBytes?: number;
}

export function validateSchemaDraft(
  value: unknown,
  context: SchemaCheckContext,
  options: SchemaDraftOptions = {},
): DraftCheck<Record<string, unknown>> {
  const maxBytes = options.maxBytes ?? MAX_DRAFT_BYTES;
  const root = schemaRootSchema.safeParse(value);
  if (!root.success || !isPlainObject(value)) {
    return { ok: false, problems: ['not one JSON-LD object of an allowed type'] };
  }
  const problems = [...walkSchema(value, '', context)];
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > maxBytes) {
    problems.push(`larger than ${String(maxBytes / 1024)} KiB`);
  }
  return problems.length === 0 ? { ok: true, value } : { ok: false, problems };
}

// ---------------------------------------------------------------------------
// llms.txt
// ---------------------------------------------------------------------------

const MARKDOWN_LINK = /\]\(([^)\s]+)\)/gu;

export function validateLlmsTxt(
  text: string,
  context: { readonly brand: string; readonly siteUrl: string },
): DraftCheck<string> {
  const problems: string[] = [];
  const firstLine = text.split('\n', 1)[0] ?? '';
  if (firstLine !== `# ${context.brand}` || context.brand.trim() === '') {
    problems.push('the first line is not the brand heading');
  }
  if (HTML_TAG.test(text)) problems.push('contains markup');
  if (Buffer.byteLength(text, 'utf8') > MAX_DRAFT_BYTES) problems.push('larger than 8 KiB');
  const own = registrableDomain(context.siteUrl);
  const links = [
    ...[...text.matchAll(MARKDOWN_LINK)].map((match) => match[1] ?? ''),
    ...matchesOf(text.replace(MARKDOWN_LINK, ' '), URL_LIKE),
  ];
  for (const link of links) {
    if (own === null || registrableDomain(link) !== own) {
      problems.push(`link outside the site: ${link}`);
    }
  }
  return problems.length === 0 ? { ok: true, value: text } : { ok: false, problems };
}
