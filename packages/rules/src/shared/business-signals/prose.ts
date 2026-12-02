// Whether a worded link sits inside a sentence, read in bounded steps.
//
// The sentence around a link is not always the block's own text: a footer
// disclaimer wraps it in `<span style>`, `<small>` or `<em>`, so the words
// around the link belong to the wrapper. The loose text is collected at every
// level of the climb through inline wrappers, up to and including the block.

import type { HTMLElement, Node } from 'node-html-parser';
import { TextNode } from 'node-html-parser';

import {
  childIndex,
  INLINE_TAGS,
  MAX_LOOSE_TEXT_CHARS,
  MAX_SIBLINGS,
  tagOf,
} from './anchor-facts.js';

/** A short inline sibling — "<span>This site is not a part of the</span>" — is read as text. */
const MAX_INLINE_SIBLING_CHARS = 200;
/** How much text on each side is enough to tell a label from a sentence. */
const MAX_SIDE_CHARS = 200;
const MAX_INLINE_LEVELS = 3;
const NETWORK_WORDS =
  'instagram|facebook|tiktok|youtube|linkedin|twitter|telegram|pinterest|threads|viber|whatsapp';
/** Network names, separators and spaces: what a label row puts between its links. */
const LABEL_NOISE = new RegExp(`(?:${NETWORK_WORDS}|[|·•/,;–—\\-]|\\s)+`, 'giu');

export interface TextAround {
  /** Loose text before the link, outermost wrapper first. */
  readonly before: string;
  /** Loose text after the link, innermost wrapper first. */
  readonly after: string;
}

/** Text nodes and short inline elements; links and blocks are not part of the run. */
function runTextOf(nodes: readonly Node[]): string {
  return nodes
    .map((node) => {
      if (node instanceof TextNode) return node.text;
      const short = node.range[1] - node.range[0] <= MAX_INLINE_SIBLING_CHARS;
      return INLINE_TAGS.has(tagOf(node)) && short ? node.text : '';
    })
    .join(' ');
}

/** The loose text around the link at each level, through inline wrappers and the block itself. */
export function textAround(anchor: HTMLElement): TextAround {
  let item: HTMLElement = anchor;
  let before = '';
  let after = '';
  for (let level = 0; level <= MAX_INLINE_LEVELS; level += 1) {
    const parent = item.parentNode;
    if (parent === null || parent.tagName == null) break;
    // At most MAX_SIBLINGS on each side: a parent holding thousands of links
    // must not make every one of them read all the others.
    const siblings = parent.childNodes;
    const index = childIndex(parent, item);
    before =
      `${runTextOf(siblings.slice(Math.max(0, index - MAX_SIBLINGS), index))} ${before}`.slice(
        -MAX_SIDE_CHARS,
      );
    after = `${after} ${runTextOf(siblings.slice(index + 1, index + 1 + MAX_SIBLINGS))}`.slice(
      0,
      MAX_SIDE_CHARS,
    );
    if (!INLINE_TAGS.has(tagOf(parent))) break;
    item = parent;
  }
  return { before: before.trim(), after: after.trim() };
}

/** Any running text beside a worded link, labels included: the strict reading for third-party risk. */
export function isInRunningText(around: TextAround, text: string): boolean {
  if (text === '') return false;
  return `${around.before}${around.after}`.replace(/\s+/g, '').length > MAX_LOOSE_TEXT_CHARS;
}

/** A label of at most this many characters before a link: "WhatsApp:", «Телефон:». */
const MAX_LABEL_CHARS = 30;

/**
 * A link that a short colon-ended label introduces and nothing follows —
 * "<p>WhatsApp: <a>+380…</a></p>", "Telegram: <a>@shop</a>" — a contact line,
 * not a sentence.
 */
export function isLabelledLine(around: TextAround): boolean {
  const before = around.before.replace(/\s+/g, ' ').trim();
  const after = around.after.replace(/[\s.,;!]+/g, '');
  return before.length <= MAX_LABEL_CHARS && before.endsWith(':') && after === '';
}

/**
 * Whether a worded link sits inside a sentence: "This site is not a part of the
 * <a>Facebook</a> website". A label row is not one — "Follow us: <a>Facebook</a>
 * | <a>Instagram</a>", «Facebook: <a>наша сторінка</a>»: text before the links
 * that ends in a colon, separators, and the network names are labels. The link
 * is prose when real sentence text follows it, or when the text before it is
 * not such a label.
 */
export function isInProse(around: TextAround, text: string, inIconRow: boolean): boolean {
  // A text-less link is judged too, unless it is one of a row of icons:
  // "<a><img alt=Facebook></a> website" sits in a sentence all the same.
  if (text === '' && inIconRow) return false;
  const before = around.before.replace(LABEL_NOISE, ' ').trim();
  const after = around.after.replace(LABEL_NOISE, '').trim();
  return after !== '' || (before !== '' && !before.endsWith(':'));
}
