// The headings above a link, read in bounded steps.
//
// Builders wrap their headings: Tilda's section title sits two divs inside the
// block before the cards; Elementor's sits six levels inside the previous
// `section.elementor-section`. So a preceding sibling is read for a heading
// inside it as well — up to six levels down, only when it is small, once.
//
// Inside the page's header and footer only the link's own ancestor chain is
// read, and only its nearest heading: a neighbouring column's «Бренди» or
// "Reviews" is not the heading of the owner's icons.

import type { HTMLElement, Node } from 'node-html-parser';
import { HTMLElement as Element, TextNode } from 'node-html-parser';

import { childIndex, MAX_SIBLINGS, tagOf } from './anchor-facts.js';
import { isOwnerSectionHeading, looksLikePersonName } from './person-words.js';

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
/**
 * Title blocks: Tilda's `t-title`, `t-section__title`, `t-name`;
 * `widget-title`, `footer-title`, `section-heading`.
 */
const TITLE_CLASS =
  /(?:^|\s)(?:t-name|t-title|t-section__title|(?:[\w-]+[-_])?title|(?:[\w-]+[-_])?heading)(?:\s|$)/u;
/** A card's person name: Tilda's T527 `t527__persname`, or any `persname` class. */
const PERSON_NAME_CLASS = /persname/u;
const TILDA_NAME_CLASS = /(?:^|\s)t-name(?:\s|$)/u;
const SECTION_TAGS = new Set(['section', 'article', 'aside']);
const LANDMARK_TAGS = new Set(['header', 'footer', 'body', 'main']);
/**
 * A header or footer built from divs, by a whole class token: `footer`,
 * `site-footer`, `t-footer`, `footer__inner`, `Footer`, `pageFooter`,
 * `elementor-location-footer`. Never a component's own part: Bootstrap's
 * `card-footer`, `card-header`, a slider's `slide-header`.
 */
const CHROME_CLASS =
  /(?:^|\s)(?:(?:site|page|main|global|t|l)[-_])?(?:footer|header)(?:[-_]{1,2}(?:inner|wrap(?:per)?|container|top|bottom|main|content|widgets?|area|section))?(?:\s|$)|(?:^|\s)(?:site|page|main|global)(?:footer|header)(?:\s|$)|(?:^|\s)elementor-location-(?:footer|header)(?:\s|$)/iu;
/** WordPress's `#colophon` and `#masthead`, and plain `#footer` / `#site-header`. */
const CHROME_ID = /^(?:colophon|masthead|t-footer|t-header|(?:site-|page-)?(?:footer|header))$/iu;
/** Source size of a sibling worth searching inside for a heading. */
const MAX_DESCENT_SOURCE_CHARS = 4000;
const MAX_HEADING_CHARS = 240;
const MAX_HEADING_SIBLINGS = 3;
/**
 * How far up the heading climb goes. A climb that runs out before reaching
 * the page body or its header or footer is reported (`exhausted`): the link
 * may sit under a team heading it never saw, so it is not trusted.
 */
const MAX_LEVELS = 16;
const MAX_DESCENT = 6;

function className(element: HTMLElement): string {
  return element.rawAttrs.includes('class') ? (element.getAttribute('class') ?? '') : '';
}

/** A `<p>` whose only content is one `<strong>`: a heading typed as bold text. */
function isStrongOnlyParagraph(node: HTMLElement): boolean {
  if (tagOf(node) !== 'p') return false;
  const elements = node.childNodes.filter((child) => child instanceof Element);
  const loose = node.childNodes.some(
    (child) => child instanceof TextNode && child.text.trim() !== '',
  );
  return elements.length === 1 && tagOf(elements[0] as Node) === 'strong' && !loose;
}

function isHeadingElement(node: HTMLElement): boolean {
  if (HEADING_TAGS.has(tagOf(node))) return true;
  const raw = node.rawAttrs;
  if (
    (raw.includes('title') || raw.includes('t-name') || raw.includes('heading')) &&
    TITLE_CLASS.test(className(node))
  )
    return true;
  return node.childNodes.length <= 3 && isStrongOnlyParagraph(node);
}

function isHeading(node: unknown): node is HTMLElement {
  return node instanceof Element && isHeadingElement(node);
}

const withinCache = new WeakMap<HTMLElement, HTMLElement | null>();

/** The element itself if it is a heading, else the first heading a few levels inside a small element. */
function headingWithin(element: HTMLElement): HTMLElement | null {
  if (isHeadingElement(element)) return element;
  const cached = withinCache.get(element);
  if (cached !== undefined) return cached;
  let found: HTMLElement | null = null;
  if (element.range[1] - element.range[0] <= MAX_DESCENT_SOURCE_CHARS) {
    let level: readonly HTMLElement[] = [element];
    for (let depth = 0; depth < MAX_DESCENT && found === null && level.length > 0; depth += 1) {
      const children = level.flatMap((node) =>
        node.childNodes.filter((child): child is HTMLElement => child instanceof Element),
      );
      found = children.find(isHeading) ?? null;
      level = children;
    }
  }
  withinCache.set(element, found);
  return found;
}

/** A heading's words, read until there are enough: an inline SVG inside it costs nothing. */
function headingText(element: HTMLElement): string {
  const parts: string[] = [];
  let length = 0;
  const visit = (node: Node): void => {
    if (length > MAX_HEADING_CHARS) return;
    if (node instanceof TextNode) {
      parts.push(node.text);
      length += node.text.length;
      return;
    }
    if (!(node instanceof Element) || ['svg', 'script', 'style'].includes(tagOf(node))) return;
    node.childNodes.forEach(visit);
  };
  visit(element);
  return parts.join('').replace(/\s+/g, ' ').trim().slice(0, MAX_HEADING_CHARS);
}

/**
 * The nearest heading before `current`, a bounded way back. With `descend`,
 * also a heading inside a preceding sibling wrapper.
 */
function headingBefore(
  parent: HTMLElement,
  current: HTMLElement,
  descend: boolean,
): HTMLElement | null {
  const siblings = parent.childNodes;
  const start = childIndex(parent, current);
  let elementsSeen = 0;
  for (let index = start - 1; index >= 0 && start - index <= MAX_SIBLINGS; index -= 1) {
    const node = siblings[index];
    if (!(node instanceof Element)) continue;
    const heading = descend ? headingWithin(node) : isHeadingElement(node) ? node : null;
    if (heading !== null) return heading;
    elementsSeen += 1;
    if (elementsSeen >= MAX_HEADING_SIBLINGS) return null;
  }
  return null;
}

const sectionHeadings = new WeakMap<HTMLElement, HTMLElement | null>();

/** A section's own heading among its first children, found once per section. */
function sectionHeading(section: HTMLElement): HTMLElement | null {
  const cached = sectionHeadings.get(section);
  if (cached !== undefined) return cached;
  const heading = section.childNodes.slice(0, MAX_SIBLINGS).find(isHeading) ?? null;
  sectionHeadings.set(section, heading);
  return heading;
}

/** The page's header or footer, as a landmark or as a div named after one. */
function boundsChrome(element: HTMLElement): boolean {
  if (LANDMARK_TAGS.has(tagOf(element))) return true;
  const raw = element.rawAttrs.toLowerCase();
  const named = ['footer', 'header', 'colophon', 'masthead'].some((word) => raw.includes(word));
  if (!named) return false;
  return CHROME_CLASS.test(className(element)) || CHROME_ID.test(element.getAttribute('id') ?? '');
}

export interface HeadingsAbove {
  /** Every heading met climbing from the link, nearest first, joined. */
  readonly text: string;
  /**
   * The nearest heading is a card's person name: a `persname` class, or a
   * Tilda `.t-name` whose words read as a name («Олег Петренко», not «Контакти»).
   */
  readonly personCard: boolean;
  /** The climb ran out of levels before the page body or its header or footer. */
  readonly exhausted: boolean;
}

function isPersonName(heading: HTMLElement): boolean {
  const name = className(heading);
  if (PERSON_NAME_CLASS.test(name)) return true;
  return TILDA_NAME_CLASS.test(name) && looksLikePersonName(headingText(heading));
}

/**
 * Every heading met climbing from the link, nearest first: a card's "Олег",
 * then the section's "Наша команда". One per level — the nearest preceding
 * heading, in or inside a sibling, or a section's own heading — up to sixteen
 * levels, stopping at the page's header or footer. In the chrome
 * (`inChrome`), only the link's own ancestor chain and its nearest heading.
 */
export function headingsAbove(anchor: HTMLElement, inChrome: boolean): HeadingsAbove {
  const found: HTMLElement[] = [];
  let current: HTMLElement = anchor;
  let finished = false;
  for (let level = 0; level < MAX_LEVELS && !finished; level += 1) {
    const parent = current.parentNode;
    if (parent === null || parent.tagName == null) {
      finished = true;
      break;
    }
    // Once a nearer heading names the block as contacts or social links —
    // «Контакти», «Слідкуйте за нами» — farther sections are read only by
    // their own headings, never searched inside: they speak for other blocks.
    const shielded = found.some((heading) => isOwnerSectionHeading(headingText(heading)));
    const heading =
      headingBefore(parent, current, !inChrome && !shielded) ??
      (SECTION_TAGS.has(tagOf(parent)) ? sectionHeading(parent) : null);
    if (heading !== null && heading !== current) found.push(heading);
    // The page's header and footer bound what speaks for their links: a
    // partners section printed above the footer is not the footer's heading.
    finished = boundsChrome(parent) || (inChrome && found.length > 0);
    current = parent;
  }
  const [nearest] = found;
  return {
    text: found.map(headingText).join(' · '),
    personCard: nearest !== undefined && isPersonName(nearest),
    // In the page's own header or footer the landmark is already proven; the
    // climb is only about headings there, so running out is not a doubt.
    exhausted: !finished && !inChrome,
  };
}
