// Which pages the facts are read from, and every raw link on them with where it
// sits. Raw `a[href]` rather than the crawler's link list: that one keeps only
// http(s) links, and `viber://`, `tg://`, `mailto:` and `tel:` are exactly the
// channels this block is about.
//
// Computed once per crawl (WeakMap on the crawl result) and shared by the facts
// block and SEO-SOCIAL-002. The costly placement facts — credit line, icon row,
// builder widget, the people blocks and headings above — are read only for
// links that point at a network, a hub or a messenger; a product grid's
// hundreds of links get the cheap ones only.

import type { CrawlResult, PageSnapshot } from '@fluxradar/crawler';
import type { HTMLElement } from 'node-html-parser';

import type { SiteContext } from '../../engine/types.js';
import { isSuccessfulHtmlPage } from '../../engine/types.js';
import { leftCrawlScope } from '../../seo/crawl-scope.js';
import { parsePage } from '../../seo/dom.js';
import { entryPageUrls } from '../../seo/site-index.js';
import { readable } from '../local-business.js';
import { ancestorContext, builderWidgetOf, iconRowNetworks } from './anchor-context.js';
import { headingsAbove } from './headings.js';
import { isPersonHeading } from './person-words.js';
import { isInProse, isInRunningText, isLabelledLine, textAround } from './prose.js';
import { isDeveloperCredit, landmarkReader, type Landmarks } from './anchor-facts.js';
import { classifyLink, mayBeOffSiteChannel, type LinkClass } from './link-classifier.js';

/** Header and footer of a page, by element or by landmark role. */
export const CHROME_SELECTOR = 'header, footer, [role="banner"], [role="contentinfo"]';

const CONTACT_SEGMENT =
  /^(?:contacts?|contact[-_]us|kontakt[yi]?|kontakte|contactos|контакт[иы]?|zvyazok|svyaz)(?:\.html?|\.php)?$/iu;
const CONTACT_HEADING =
  /^(?:наші\s+|наши\s+|our\s+)?(?:контакти|контакты|contacts?|contact\s+us|зв['’ʼ]яжіться\s+з\s+нами|свяжитесь\s+с\s+нами)(?![\p{L}])/iu;
/** The repeat rule needs enough pages for "half" to mean a shared template. */
const MIN_PAGES_FOR_REPEAT_RULE = 3;
const MIN_REPEAT_PAGES = 2;
/** Anchor text beyond this is a card or a paragraph, not a label. */
const MAX_ANCHOR_TEXT_CHARS = 120;
/**
 * An ordinary link keeps its text only when it is short enough to be a menu
 * label ("Блог", "Контакти") — the only thing the facts read from it.
 */
const MAX_LABEL_CHARS = 40;

/** Every link on a page read, kept lean: a crawl can hold hundreds of thousands. */
export interface PageLink {
  readonly href: string;
  /** Menu-label text; empty when the link's text is longer than a label. */
  readonly text: string;
  readonly page: PageSnapshot;
  /** Inside a header, footer or navigation landmark. */
  readonly inNavigation: boolean;
}

/** A link to a network, a link hub or a messenger, with where it sits. */
export interface PageAnchor extends PageLink {
  readonly link: Exclude<LinkClass, { readonly type: 'other' }>;
  /** Inside the page's own header or footer landmark. */
  readonly inChrome: boolean;
  /** In a row of text-less icons to two or more different networks (SEO-SOCIAL-002 evidence). */
  readonly inIconRow: boolean;
  /** A worded link inside a sentence, such as a disclaimer that names a network. */
  readonly inProse: boolean;
  /** A worded link with any running text of its block beside it, labels included. */
  readonly inRunningText: boolean;
  /** Under a review, team, partner, client or author block, by class or by any heading above. */
  readonly inPersonContext: boolean;
  /** Person context comes from a heading alone, not from a class: the detector may be wrong. */
  readonly personByHeadingOnly: boolean;
  /** The heading climb ran out of levels: a team heading may sit higher than it read. */
  readonly headingsExhausted: boolean;
  /** A short colon-ended label introduces the link and nothing follows: a contact line. */
  readonly labelledLine: boolean;
  /** The nearest heading is a card's person name (Tilda `.t-name`): a team or manager card. */
  readonly inPersonCard: boolean;
  /** Inside an `<article>`: a WordPress page or a blog post body. */
  readonly inArticle: boolean;
  /** Source offset of the builder social widget the link sits in; null outside one. */
  readonly widget: number | null;
  /** A "website by Studio X" link: the studio's, not the owner's. */
  readonly developerCredit: boolean;
}

export interface SitePages {
  /** The entry page the scan started from (or its redirect target); null when not a page. */
  readonly homepage: PageSnapshot | null;
  readonly homepageReadable: boolean;
  /** Readable in-scope HTML pages, in crawl order. */
  readonly pages: readonly PageSnapshot[];
  readonly anchors: readonly PageLink[];
  /** The network, hub and messenger links among them. */
  readonly channels: readonly PageAnchor[];
  readonly isContactPage: (page: PageSnapshot) => boolean;
  readonly isRead: (page: PageSnapshot) => boolean;
}

const cache = new WeakMap<CrawlResult, SitePages>();

export function sitePages(ctx: SiteContext): SitePages {
  const cached = cache.get(ctx.crawl);
  if (cached !== undefined) return cached;
  const inScope = ctx.crawl.pages.filter(
    (page) => isSuccessfulHtmlPage(page) && !leftCrawlScope(page, ctx.crawl),
  );
  const pages = inScope.filter(readable);
  const homepage = homepageOf(ctx, inScope);
  const contactPages = new Set(pages.filter(contactPage));
  const readPages = new Set(pages);
  const links = pages.map(linksOf);
  const result: SitePages = {
    homepage,
    homepageReadable: homepage !== null && readPages.has(homepage),
    pages,
    anchors: links.flatMap((page) => page.links),
    channels: links.flatMap((page) => page.channels),
    isContactPage: (page) => contactPages.has(page),
    isRead: (page) => readPages.has(page),
  };
  cache.set(ctx.crawl, result);
  return result;
}

/**
 * The entry page only — by its address or the address it redirected to. Any
 * other page standing in for it would let an inner page vouch for a homepage
 * that answered 500.
 */
function homepageOf(ctx: SiteContext, inScope: readonly PageSnapshot[]): PageSnapshot | null {
  const entry = entryPageUrls(ctx);
  return inScope.find((page) => entry.has(page.normalizedUrl)) ?? null;
}

/** A path segment that names a contact page: `/kontakty`, `/en/contact-us`, not `/contact-lenses`. */
export function isContactPath(pathname: string): boolean {
  return pathname.split('/').some((segment) => CONTACT_SEGMENT.test(decodedSegment(segment)));
}

function decodedSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    // A malformed escape is still a segment; compare it as written.
    return segment;
  }
}

function contactPage(page: PageSnapshot): boolean {
  const heading = parsePage(page).querySelector('h1')?.text.replace(/\s+/g, ' ').trim() ?? '';
  return isContactPath(new URL(page.finalUrl).pathname) || CONTACT_HEADING.test(heading);
}

interface PageLinks {
  readonly links: readonly PageLink[];
  readonly channels: readonly PageAnchor[];
}

function channelAnchor(
  element: HTMLElement,
  base: PageLink,
  link: PageAnchor['link'],
  place: Landmarks,
): PageAnchor {
  const text = element.text.replace(/\s+/g, ' ').trim().slice(0, MAX_ANCHOR_TEXT_CHARS);
  const around = textAround(element);
  const context = ancestorContext(element);
  const headings = headingsAbove(element, place.inChrome);
  const personHeading = isPersonHeading(headings.text);
  const inIconRow = iconRowNetworks(element, text, base.page.finalUrl) >= 2;
  return {
    ...base,
    text,
    link,
    inChrome: place.inChrome,
    inIconRow,
    inProse: isInProse(around, text, inIconRow),
    inRunningText: isInRunningText(around, text),
    inPersonContext: context.personLabel || personHeading,
    personByHeadingOnly: personHeading && !context.personLabel,
    headingsExhausted: headings.exhausted,
    labelledLine: isLabelledLine(around),
    inPersonCard: headings.personCard,
    inArticle: context.inArticle,
    widget: builderWidgetOf(element)?.range[0] ?? null,
    developerCredit: isDeveloperCredit(element, text, place.inHeader),
  };
}

/**
 * The page's links. Placement facts are read only for links that point at a
 * network, hub or messenger: a catalog page's product links get the lean record.
 */
function linksOf(page: PageSnapshot): PageLinks {
  const landmarks = landmarkReader();
  const links: PageLink[] = [];
  const channels: PageAnchor[] = [];
  for (const element of parsePage(page).querySelectorAll('a[href]')) {
    const href = (element.getAttribute('href') ?? '').trim();
    if (href === '' || href.startsWith('#')) continue;
    const label = element.text.replace(/\s+/g, ' ').trim();
    const place = landmarks(element);
    const base: PageLink = {
      href,
      text: label.length <= MAX_LABEL_CHARS ? label : '',
      page,
      inNavigation: place.inNavigation,
    };
    links.push(base); // local accumulators, returned frozen as readonly arrays
    const link = mayBeOffSiteChannel(href) ? classifyLink(href, page.finalUrl) : null;
    if (link !== null && link.type !== 'other')
      channels.push(channelAnchor(element, base, link, place));
  }
  return { links, channels };
}

/**
 * Evidence a link is site chrome that its own page carries: a header or footer
 * landmark, a contact page, or an icon row. A finding raised on it depends on
 * that one snapshot only, which is what SEO-SOCIAL-002 needs. A worded link
 * inside a footer sentence ("not a part of the Facebook website") is prose,
 * not an icon; a text-less icon or a list item stays chrome.
 */
export function hasPageChromeEvidence(anchor: PageAnchor, site: SitePages): boolean {
  return (
    !anchor.developerCredit &&
    (((anchor.inChrome || site.isContactPage(anchor.page)) && !anchor.inProse) || anchor.inIconRow)
  );
}

const chromeCache = new WeakMap<SitePages, readonly PageAnchor[]>();

/** Under a people or proof block, or on a person's card. */
export function isPersonLink(anchor: PageAnchor): boolean {
  return anchor.inPersonContext || anchor.inPersonCard;
}

/**
 * Channel links that belong to the site chrome: a header or footer landmark,
 * the contact page, or the same href on at least half of the pages read once
 * the crawl has three pages or more. Developer credits never count.
 */
export function chromeAnchors(site: SitePages): readonly PageAnchor[] {
  const cached = chromeCache.get(site);
  if (cached !== undefined) return cached;
  const repeated = repeatedHrefs(site);
  // The facts block's chrome: the page's own header and footer, the contact
  // page outside sentences, and the same link on half the pages outside any
  // post body or sentence. A worded footer link in a sentence ("Designed by
  // Studio. Instagram") still counts as a landmark — only the scored rule
  // needs the stricter reading. Links under a review, team, partner or author
  // block, or on a person's card, never count as the business's own.
  const chrome = site.channels.filter(
    (anchor) =>
      !anchor.developerCredit &&
      !isPersonLink(anchor) &&
      !anchor.headingsExhausted &&
      (anchor.inChrome ||
        (site.isContactPage(anchor.page) && !anchor.inProse) ||
        (repeated.has(anchor.href) && !anchor.inArticle && !anchor.inRunningText)),
  );
  chromeCache.set(site, chrome);
  return chrome;
}

const repeatedCache = new WeakMap<SitePages, ReadonlySet<string>>();

/** Hrefs on at least half of the pages read (three pages or more), computed once per crawl. */
export function repeatedHrefs(site: SitePages): ReadonlySet<string> {
  const cached = repeatedCache.get(site);
  if (cached !== undefined) return cached;
  const result = computeRepeatedHrefs(site);
  repeatedCache.set(site, result);
  return result;
}

function computeRepeatedHrefs(site: SitePages): ReadonlySet<string> {
  if (site.pages.length < MIN_PAGES_FOR_REPEAT_RULE) return new Set();
  const threshold = Math.max(MIN_REPEAT_PAGES, Math.ceil(site.pages.length / 2));
  const pagesPerHref = new Map<string, Set<PageSnapshot>>();
  for (const anchor of site.channels) {
    pagesPerHref.set(anchor.href, (pagesPerHref.get(anchor.href) ?? new Set()).add(anchor.page));
  }
  return new Set(
    [...pagesPerHref].filter(([, pages]) => pages.size >= threshold).map(([href]) => href),
  );
}
