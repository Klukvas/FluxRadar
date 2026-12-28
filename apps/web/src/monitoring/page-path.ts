// The page of the customer's own site an item is about, as a readable path.
//
// The card shows it whole; a button's name and an announcement cut it shorter and point at the
// card's line. The query string is left out unless the list has two queries under one path. The
// API's actions/page-path.ts writes the same for the digest and the PDF.

import type { ActionItemView } from './actions-api';

/** Button names, announcements and the API's titles. */
export const NAME_PATH_LENGTH = 120;
/** The card line and the draft dialog: the whole address of any real page. */
export const LINE_PATH_LENGTH = 300;
/**
 * Control, bidi and other invisible characters, and white space. The two joiners (U+200C,
 * U+200D) stay: an emoji made of several, and some scripts, need them.
 */
const UNPRINTABLE_RUN = /(?:(?![\u200C\u200D])[\p{Cc}\p{Cf}\s])+/gu;

type PageItem = Pick<ActionItemView, 'kind' | 'params'>;

export interface PagePathOptions {
  readonly maxLength?: number;
  /** Paths that are shown with their query, from `pathsNeedingQuery`. */
  readonly queryPaths?: ReadonlySet<string>;
}

function pageUrlOf(item: PageItem): string | null {
  const url =
    item.kind === 'fix-health'
      ? item.params.url
      : item.kind === 'fix-scan-issue'
        ? item.params.targetUrl
        : undefined;
  return typeof url === 'string' ? url : null;
}

function readable(text: string): string {
  let decoded = text;
  try {
    decoded = decodeURI(text);
  } catch {
    // Not a valid encoding: it is shown as it is.
  }
  return decoded.replace(UNPRINTABLE_RUN, ' ').trim();
}

function partsOf(url: string): { readonly path: string; readonly query: string } {
  try {
    const { pathname, search } = new URL(url);
    return { path: readable(pathname), query: readable(search) };
  } catch {
    // Not an absolute address: everything before its query is the path.
    const [address = ''] = url.split('#', 1);
    const at = address.indexOf('?');
    return at === -1
      ? { path: readable(address), query: '' }
      : { path: readable(address.slice(0, at)), query: readable(address.slice(at)) };
  }
}

/** A long path is cut in the middle, between characters, never inside one. */
function cutMiddle(path: string, maxLength: number): string {
  const characters = Array.from(path);
  if (characters.length <= maxLength) return path;
  const headLength = Math.floor(maxLength / 3);
  const head = characters.slice(0, headLength).join('');
  const tail = characters.slice(headLength + 1 - maxLength).join('');
  return `${head}…${tail}`;
}

/** The paths under which the list has more than one query: without it those pages read alike. */
export function pathsNeedingQuery(items: readonly PageItem[]): ReadonlySet<string> {
  const queries = new Map<string, Set<string>>();
  for (const item of items) {
    const url = pageUrlOf(item);
    if (url === null) continue;
    const { path, query } = partsOf(url);
    queries.set(path, (queries.get(path) ?? new Set<string>()).add(query));
  }
  return new Set([...queries].filter(([, found]) => found.size > 1).map(([path]) => path));
}

/** The item's page as it is shown, or null when the item is not about one page. */
export function pageOf(item: PageItem, options: PagePathOptions = {}): string | null {
  const url = pageUrlOf(item);
  if (url === null) return null;
  const { path, query } = partsOf(url);
  const shown = options.queryPaths?.has(path) === true ? `${path}${query}` : path;
  return shown === '' ? null : cutMiddle(shown, options.maxLength ?? NAME_PATH_LENGTH);
}
