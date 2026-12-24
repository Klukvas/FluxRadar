// What a monthly PDF may print from data the customer did not write (D-C13, D-C63).
//
// Names that came out of assistant answers (competitors, directories, cited domains) are printed
// with their counts, at most about 80 characters each, with control and bidirectional-override
// characters removed so a name cannot reorder or hide the text around it. Cited URLs are printed
// as text, never as links: http(s) only, at most 200 characters, at most 20. A URL that breaks a
// rule is left out rather than cut, because half an address is a different address.

export const ENTITY_NAME_MAX = 80;
export const CITED_URL_MAX_LENGTH = 200;
export const CITED_URLS_MAX = 20;
export const COMPETITORS_MAX = 10;
export const CITED_DOMAINS_MAX = 20;
export const QUESTIONS_MAX = 50;
/** Question texts and action titles are the customer's own words or ours: a wider cap. */
export const LONG_TEXT_MAX = 200;

// Control characters (C0, DEL, C1) and the bidirectional marks, embeddings, overrides and isolates.
const UNSAFE_CLASS =
  '[\\u0000-\\u001f\\u007f-\\u009f\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]';
const UNSAFE_CHARACTERS = new RegExp(UNSAFE_CLASS, 'gu');
const HAS_UNSAFE_CHARACTER = new RegExp(UNSAFE_CLASS, 'u');

/** `value` without control or bidi characters, whitespace collapsed, at most `max` characters. */
export function cleanText(value: string, max: number = ENTITY_NAME_MAX): string {
  const cleaned = value.replace(UNSAFE_CHARACTERS, ' ').replace(/\s+/gu, ' ').trim();
  const characters = [...cleaned];
  if (characters.length <= max) return cleaned;
  return `${characters
    .slice(0, max - 1)
    .join('')
    .trimEnd()}…`;
}

/** The address as plain text when it may be printed; null when it breaks a rule. */
export function printableUrl(raw: string): string | null {
  if (raw.length > CITED_URL_MAX_LENGTH || HAS_UNSAFE_CHARACTER.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return url.href.length <= CITED_URL_MAX_LENGTH ? url.href : null;
}

/** The first `max` printable, distinct URLs, in the order given. */
export function printableUrls(raws: readonly string[], max: number = CITED_URLS_MAX): string[] {
  const urls: string[] = [];
  for (const raw of raws) {
    const url = printableUrl(raw);
    if (url !== null && !urls.includes(url)) urls.push(url);
    if (urls.length >= max) break;
  }
  return urls;
}
