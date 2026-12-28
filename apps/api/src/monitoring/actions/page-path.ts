// The page of the customer's own site a finding is about, as a readable path: what titles carry
// into the digest and the PDF. The web's monitoring/page-path.ts does the same for its list, and
// action-copy.parity.test.ts keeps the two together.
//
// The query string is never part of it: it can hold a token or an address, and these titles
// leave the app.

/** Long enough for real addresses, short enough that a title stays whole in the digest and PDF. */
export const MAX_PAGE_TEXT = 120;
const PAGE_TEXT_HEAD = 40;
/**
 * Control, bidi and other invisible characters, and white space. The two joiners (U+200C,
 * U+200D) stay: an emoji made of several, and some scripts, need them.
 */
const UNPRINTABLE_RUN = /(?:(?![\u200C\u200D])[\p{Cc}\p{Cf}\s])+/gu;

function rawPathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    // Not an absolute address: everything before its query is shown as it is.
    return url.split(/[?#]/, 1)[0] ?? '';
  }
}

function decoded(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

/** A long path is cut in the middle, between characters, never inside one. */
function cutMiddle(path: string): string {
  const characters = Array.from(path);
  if (characters.length <= MAX_PAGE_TEXT) return path;
  const head = characters.slice(0, PAGE_TEXT_HEAD).join('');
  const tail = characters.slice(PAGE_TEXT_HEAD + 1 - MAX_PAGE_TEXT).join('');
  return `${head}…${tail}`;
}

export function pagePathOf(url: string | number | undefined): string | null {
  if (typeof url !== 'string') return null;
  const path = decoded(rawPathOf(url)).replace(UNPRINTABLE_RUN, ' ').trim();
  return path === '' ? null : cutMiddle(path);
}
