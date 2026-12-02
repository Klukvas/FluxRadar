// Where one link sits in its page, read in bounded steps.
//
// Everything here runs per anchor, and a catalog page has hundreds of them, so
// nothing may serialise an ancestor's whole subtree: `.text` on a product grid
// is the grid, and doing it once per card made the extractor quadratic and ran
// a 1000-page crawl out of memory. Ancestor walks are bounded by depth, siblings
// are read as text nodes, and a block's text is taken only when its source
// range is short.

import type { Node } from 'node-html-parser';
import { HTMLElement, TextNode } from 'node-html-parser';

const CHROME_TAGS = new Set(['header', 'footer']);
const CHROME_ROLES = new Set(['banner', 'contentinfo']);
const HEADER_TAGS = new Set(['header']);
/** Inline wrappers a sentence runs through: shared by the credit, prose and icon-row reads. */
export const INLINE_TAGS: ReadonlySet<string> = new Set([
  'span',
  'small',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'mark',
  'label',
  'abbr',
  'font',
  'sup',
  'sub',
]);
/** Separators such as "|" or "·" between links are not prose. */
export const MAX_LOOSE_TEXT_CHARS = 3;

/**
 * A "website by Studio X" phrase. Stems are tied to the word "site", so
 * "Створено з любов’ю у Києві" — the owner's own sign-off — is not one, and
 * start at a word boundary, so "handmade by us" is not "made by".
 */
const DEVELOPER_CREDIT = new RegExp(
  `(?<![\\p{L}])(?:${[
    'розробк\\p{L}*\\s+сайт',
    'створенн\\p{L}*\\s+сайт',
    'сайт\\s+(?:створено|створив|розроблено|розробила?)',
    'разработк\\p{L}*\\s+сайт',
    'создани\\p{L}*\\s+сайт',
    'сайт\\s+(?:создан|разработан)',
    'made\\s+by',
    'powered\\s+by',
    'developed\\s+by',
    '(?:web)?site\\s+by',
    'design(?:ed)?\\s+by',
  ].join('|')})`,
  'iu',
);
/** After the phrase, only a studio name may stand before the link: "— Studio X". */
const CREDIT_BEFORE_LINK = new RegExp(`(?:${DEVELOPER_CREDIT.source})[^.!?©|•·]{0,40}$`, 'iu');
/** A sentence break ends the run: "Designed by Studio. Instagram" is the owner's link. */
const RUN_BREAK = /[.!?©|•·]\s*$/u;

const MAX_ANCESTOR_LEVELS = 4;
const MAX_PRECEDING_CHARS = 200;

export interface Landmarks {
  readonly inChrome: boolean;
  readonly inHeader: boolean;
  readonly inNavigation: boolean;
  /** Under a blockquote, article, section, aside or main. */
  readonly inSectioning: boolean;
}

/**
 * Elements whose own `<header>` or `<footer>` belongs to a quote, a post or a
 * section, not to the page: a blockquote's footer names the person quoted.
 */
const SECTIONING_TAGS = new Set(['blockquote', 'article', 'section', 'aside', 'main']);

const NO_LANDMARK: Landmarks = {
  inChrome: false,
  inHeader: false,
  inNavigation: false,
  inSectioning: false,
};

/** Landmark flags per element, memoised: ancestors are shared by every link below them. */
export function landmarkReader(): (element: HTMLElement) => Landmarks {
  const memo = new Map<HTMLElement, Landmarks>();
  const read = (element: HTMLElement | null): Landmarks => {
    if (element === null || element.tagName == null) return NO_LANDMARK;
    const cached = memo.get(element);
    if (cached !== undefined) return cached;
    const parent = read(element.parentNode);
    const tag = element.tagName.toLowerCase();
    // Read the role only when the raw attributes mention one: parsing every
    // ancestor's attributes fills node-html-parser's per-element cache.
    const role = element.rawAttrs.includes('role') ? (element.getAttribute('role') ?? '') : '';
    // Only the page's own header and footer are chrome: one nested in a quote,
    // a post or a section speaks for that, not for the business.
    const pageLevel = !parent.inSectioning;
    const chrome = pageLevel && (CHROME_TAGS.has(tag) || CHROME_ROLES.has(role));
    const header = pageLevel && (HEADER_TAGS.has(tag) || role === 'banner');
    const flags = {
      inChrome: parent.inChrome || chrome,
      inHeader: parent.inHeader || header,
      inNavigation: parent.inNavigation || chrome || tag === 'nav' || role === 'navigation',
      inSectioning: parent.inSectioning || SECTIONING_TAGS.has(tag),
    };
    memo.set(element, flags);
    return flags;
  };
  return read;
}

/** How many siblings on each side any walk may read: a page can hold thousands. */
export const MAX_SIBLINGS = 40;

const indexCache = new WeakMap<HTMLElement, ReadonlyMap<Node, number>>();

/** A child's position in its parent, from a per-parent index built once. */
export function childIndex(parent: HTMLElement, child: Node): number {
  let index = indexCache.get(parent);
  if (index === undefined) {
    index = new Map(parent.childNodes.map((node, position) => [node, position] as const));
    indexCache.set(parent, index);
  }
  return index.get(child) ?? -1;
}

export function tagOf(node: Node): string {
  return node instanceof HTMLElement ? (node.tagName?.toLowerCase() ?? '') : '';
}

/** Text right before the link in its own inline run, stopping at another link or a block. */
function precedingRun(anchor: HTMLElement): string {
  let text = '';
  let current: HTMLElement = anchor;
  for (let level = 0; level < MAX_ANCESTOR_LEVELS; level += 1) {
    const parent = current.parentNode;
    if (parent === null) return text;
    const siblings = parent.childNodes;
    const start = childIndex(parent, current);
    for (let index = start - 1; index >= 0 && start - index <= MAX_SIBLINGS; index -= 1) {
      const sibling = siblings[index];
      if (sibling === undefined) break;
      const tag = tagOf(sibling);
      if (sibling instanceof TextNode) text = `${sibling.text}${text}`;
      else if (INLINE_TAGS.has(tag) && sibling.range[1] - sibling.range[0] <= MAX_PRECEDING_CHARS)
        text = `${sibling.text}${text}`;
      else if (tag !== '') return text;
      if (text.length > MAX_PRECEDING_CHARS) return text.slice(-MAX_PRECEDING_CHARS);
    }
    if (!INLINE_TAGS.has(tagOf(parent))) return text;
    current = parent;
  }
  return text;
}

/**
 * A developer's credit link: the phrase is in the link itself (text, title,
 * aria-label), or right before it in the same run with no other link or
 * sentence break between — "Розробка сайту — <a>Studio X</a>" — and the link
 * has words of its own. A text-less icon is never a credit this way. A header is
 * never a credit: a studio advertising "розробка сайтів" there is talking about
 * its own business.
 */
export function isDeveloperCredit(anchor: HTMLElement, text: string, inHeader: boolean): boolean {
  const label = `${text} ${anchor.getAttribute('title') ?? ''} ${anchor.getAttribute('aria-label') ?? ''}`;
  if (DEVELOPER_CREDIT.test(label)) return true;
  // A credit names the studio in words; an icon after the phrase is the owner's row.
  if (inHeader || text === '') return false;
  const before = precedingRun(anchor).replace(/\s+/g, ' ');
  return !RUN_BREAK.test(before) && CREDIT_BEFORE_LINK.test(before.trimEnd());
}
