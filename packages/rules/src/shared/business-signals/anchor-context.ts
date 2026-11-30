// What surrounds an off-site channel link: the row of icons it belongs to, the
// builder social widget it sits in, the people or proof blocks above it. Read
// only for network, hub and messenger links, and in bounded steps: direct
// children of one group, a fixed number of ancestor levels, a fixed number of
// siblings per level.

import type { HTMLElement } from 'node-html-parser';
import { HTMLElement as Element, TextNode } from 'node-html-parser';

import { MAX_LOOSE_TEXT_CHARS, tagOf } from './anchor-facts.js';
import { classifyLink } from './link-classifier.js';

const MAX_GROUP_CHILDREN = 30;
const MAX_CONTEXT_ANCESTORS = 8;

/**
 * Classes and aria-labels of blocks whose links point at people other than the
 * business: reviews, testimonials, team members, masters, doctors, partners,
 * clients, an article's author or guest. The short English words need a word
 * start and end, so `preview`, `waterproof`, `steam`, `remember` and
 * `clientside` are not read as them.
 */
const PERSON_OR_PROOF_LABEL =
  /(?:(?<![a-z])(?:reviews?|team|members?|clients?|masters?|doctors?|experts?|trainers?)(?![a-z])|(?<![a-z])proof|команд|author|автор|guest|byline|writer|staff|testimonial|відгук|отзыв|partner|партнер|клієнт|клиент)/iu;

/**
 * Builder social widgets, recognised by their platform markup:
 * Tilda `.t-sociallinks`; Elementor `.elementor-social-icons-wrapper` and
 * `.elementor-widget-social-icons`; WordPress `.wp-block-social-links`; Wix's
 * social bar, `data-testid="linkBar"` or the list `aria-label="Social Bar"`.
 */
const WIDGET_CLASS =
  /(?<![\w-])(?:t-sociallinks|elementor-social-icons-wrapper|elementor-widget-social-icons|wp-block-social-links)(?![\w-])/u;

function labelOf(element: HTMLElement | null): string {
  if (element === null || element.tagName == null) return '';
  return `${element.getAttribute('class') ?? ''} ${element.getAttribute('aria-label') ?? ''}`;
}

function isWidgetRoot(element: HTMLElement): boolean {
  const raw = element.rawAttrs;
  if (raw.includes('class') && WIDGET_CLASS.test(element.getAttribute('class') ?? '')) return true;
  if (raw.includes('linkBar') && element.getAttribute('data-testid') === 'linkBar') return true;
  return raw.includes('Social Bar') && element.getAttribute('aria-label') === 'Social Bar';
}

/** The builder social widget the link sits in, or null. */
export function builderWidgetOf(anchor: HTMLElement): HTMLElement | null {
  let current = anchor.parentNode;
  for (let level = 0; current !== null && level < MAX_CONTEXT_ANCESTORS; level += 1) {
    if (current.tagName == null) return null;
    if (isWidgetRoot(current)) return current;
    current = current.parentNode;
  }
  return null;
}

function looseText(element: HTMLElement): number {
  return element.childNodes
    .filter((node): node is TextNode => node instanceof TextNode)
    .reduce((length, node) => length + node.text.trim().length, 0);
}

/** The links a group holds as its own items: direct children, or the links directly in its `li`s. */
function groupLinks(group: HTMLElement): readonly HTMLElement[] {
  return group.childNodes.flatMap((child): HTMLElement[] => {
    if (!(child instanceof Element)) return [];
    if (tagOf(child) === 'a') return [child];
    if (tagOf(child) !== 'li') return [];
    return child.childNodes.filter(
      (node): node is HTMLElement => node instanceof Element && tagOf(node) === 'a',
    );
  });
}

/**
 * How many different networks the row of text-less links around a text-less
 * link names, counted over the group's own items only — never a nested reviews
 * block further down — and only when no prose runs between them.
 */
export function iconRowNetworks(anchor: HTMLElement, text: string, pageUrl: string): number {
  if (text !== '') return 0;
  const parent = anchor.parentNode;
  if (parent === null || parent.childNodes.length > MAX_GROUP_CHILDREN) return 0;
  const group = tagOf(parent) === 'li' ? parent.parentNode : parent;
  if (group === null || group.childNodes.length > MAX_GROUP_CHILDREN) return 0;
  if (looseText(parent) > MAX_LOOSE_TEXT_CHARS || looseText(group) > MAX_LOOSE_TEXT_CHARS) return 0;
  const networks = groupLinks(group)
    .filter((link) => link.text.trim() === '')
    .flatMap((link) => {
      const kind = classifyLink(link.getAttribute('href') ?? '', pageUrl);
      return kind.type === 'social' ? [kind.network] : [];
    });
  return new Set(networks).size;
}

export interface AncestorContext {
  /** An ancestor's class or aria-label names a review, team, partner, client or author block. */
  readonly personLabel: boolean;
  /** Inside an `<article>`: a WordPress page or a blog post body. */
  readonly inArticle: boolean;
}

export function ancestorContext(anchor: HTMLElement): AncestorContext {
  let personLabel = false;
  let inArticle = false;
  let current: HTMLElement | null = anchor;
  for (let level = 0; current !== null && level < MAX_CONTEXT_ANCESTORS; level += 1) {
    if (current.tagName == null) break;
    if (tagOf(current) === 'article') inArticle = true;
    const labelled = /class|aria-label/.test(current.rawAttrs);
    if (labelled && PERSON_OR_PROOF_LABEL.test(labelOf(current))) personLabel = true;
    current = current.parentNode;
  }
  return { personLabel, inArticle };
}
