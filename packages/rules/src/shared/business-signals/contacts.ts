// Ways a customer can reach the business: phone, email, a contact form, a chat
// widget, a messenger. A presence check, deliberately liberal and separate from
// `telephoneValues` (SEO-ADV-001), which wants a number it can compare.

import type { PageSnapshot } from '@fluxradar/crawler';
import type { HTMLElement } from 'node-html-parser';

import { parsePage } from '../../seo/dom.js';
import { isContactForm } from './contact-form.js';
import { CHROME_SELECTOR, type SitePages } from './site-pages.js';
import {
  MAX_ITEMS_PER_FACT,
  type ContactChannel,
  type ContactChannelItem,
  type MessengerItem,
} from './types.js';

/** Phone shapes written as plain text; each is bounded so a longer number is not cut into one. */
const PHONES: readonly RegExp[] = [
  // Ukraine, national: 067 123 45 67, (067) 123-45-67, +38 (067) …
  /(?<![\d+])(?:\+?3?8)?[\s(-]*0\d{2}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}(?!\d)/u,
  // Ukraine, international: +380 67 123 45 67, +380 (67) 123-45-67
  /(?<![\d+])\+380[\s(-]*\d{2}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}(?!\d)/u,
  // Ukraine, toll-free: 0 800 123 456
  /(?<![\d+])0[\s-]?800[\s-]?\d{3}[\s-]?\d{3}(?!\d)/u,
  // Russia and Kazakhstan: +7 (495) 123-45-67, 8 (800) 555-35-35
  /(?<![\d+])(?:\+7|8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}(?!\d)/u,
  // North America: (555) 123-4567, +1 555 123 4567
  /(?<![\d+])(?:\+1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)/u,
  // Any other international number written with its +country code: +44 20 7946 0958
  /(?<![\d+])\+\d{1,3}(?:[\s().-]*\d){8,12}(?![\d])/u,
];
const EMAIL = /[\p{L}\d._%+-]+@[\p{L}\d.-]+\.([\p{L}]{2,})/gu;
/** `logo@2x.png` is a retina image name, not an address. */
const FILE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'webp',
  'avif',
  'ico',
  'css',
  'js',
  'pdf',
  'mp4',
]);

export function isEmailText(text: string): boolean {
  return [...text.matchAll(EMAIL)].some(
    (match) => !FILE_EXTENSIONS.has((match[1] ?? '').toLowerCase()),
  );
}
/** Leaf-ish text blocks; a whole section would join digits from unrelated lines. */
const TEXT_BLOCKS = 'p, li, dd, td, span, div, a, address, strong, b, small';
const MAX_BLOCK_CHARS = 300;

const CHAT_WIDGETS: readonly { readonly name: string; readonly host: RegExp }[] = [
  { name: 'JivoChat', host: /(?:^|\.)(?:jivosite\.com|jivo\.ru|jivo\.chat)$/i },
  { name: 'Binotel', host: /(?:^|\.)binotel\.(?:com|ua)$/i },
  { name: 'tawk.to', host: /(?:^|\.)tawk\.to$/i },
  { name: 'Crisp', host: /(?:^|\.)crisp\.chat$/i },
  { name: 'Tidio', host: /(?:^|\.)tidio(?:chat)?\.co(?:m)?$/i },
  { name: 'Intercom', host: /(?:^|\.)(?:intercom\.io|intercomcdn\.com)$/i },
  { name: 'HelpCrunch', host: /(?:^|\.)helpcrunch\.com$/i },
];
/** Hostnames written into scripts, `src` or inline loader snippets alike. */
const SCRIPT_HOST = /(?:https?:)?\/\/([a-z0-9.-]+\.[a-z]{2,})/gi;

/**
 * Markup longer than this cannot hold a short block of text worth reading;
 * skipping it before `.text` keeps a product grid from being serialised once
 * per wrapper around it.
 */
export const MAX_BLOCK_SOURCE_CHARS = 4000;

function blocks(root: HTMLElement): readonly string[] {
  return root
    .querySelectorAll(TEXT_BLOCKS)
    .filter((element) => element.range[1] - element.range[0] <= MAX_BLOCK_SOURCE_CHARS)
    .map((element) => element.text.replace(/\s+/g, ' ').trim())
    .filter((text) => text !== '' && text.length <= MAX_BLOCK_CHARS);
}

/** Each page's texts and hrefs are read once: phone and email both ask for them. */
const textsCache = new WeakMap<PageSnapshot, readonly string[]>();
const hrefsCache = new WeakMap<PageSnapshot, readonly string[]>();

/**
 * Where plain-text contacts count: the header and footer of every page, and the
 * whole of the homepage and contact pages. Body copy elsewhere is too likely to
 * hold an order number that reads like a phone.
 */
function contactTexts(page: PageSnapshot, site: SitePages): readonly string[] {
  const cached = textsCache.get(page);
  if (cached !== undefined) return cached;
  const root = parsePage(page);
  const texts =
    page === site.homepage || site.isContactPage(page)
      ? blocks(root)
      : root.querySelectorAll(CHROME_SELECTOR).flatMap(blocks);
  textsCache.set(page, texts);
  return texts;
}

function pageHrefs(page: PageSnapshot): readonly string[] {
  const cached = hrefsCache.get(page);
  if (cached !== undefined) return cached;
  const hrefs = parsePage(page)
    .querySelectorAll('a[href]')
    .map((anchor) => (anchor.getAttribute('href') ?? '').trim());
  hrefsCache.set(page, hrefs);
  return hrefs;
}

function hasHref(page: PageSnapshot, pattern: RegExp): boolean {
  return pageHrefs(page).some((href) => pattern.test(href));
}

export function isPhoneText(text: string): boolean {
  return PHONES.some((pattern) => pattern.test(text));
}

function hasPhone(page: PageSnapshot, site: SitePages): boolean {
  return hasHref(page, /^tel:/i) || contactTexts(page, site).some(isPhoneText);
}

function hasEmail(page: PageSnapshot, site: SitePages): boolean {
  const root = parsePage(page);
  return (
    hasHref(page, /^mailto:|\/cdn-cgi\/l\/email-protection/i) ||
    root.querySelector('[data-cfemail]') !== null ||
    contactTexts(page, site).some(isEmailText)
  );
}

function hasContactForm(page: PageSnapshot): boolean {
  return parsePage(page).querySelectorAll('form').some(isContactForm);
}

function chatWidget(page: PageSnapshot): string | null {
  const scripts = parsePage(page).querySelectorAll('script');
  const hosts = scripts.flatMap((script) => [
    ...`${script.getAttribute('src') ?? ''} ${script.text}`.matchAll(SCRIPT_HOST),
  ]);
  const names = hosts.flatMap((match) =>
    CHAT_WIDGETS.filter((widget) => widget.host.test(match[1] ?? '')).map((widget) => widget.name),
  );
  return names[0] ?? null;
}

function pageChannels(page: PageSnapshot, site: SitePages): readonly ContactChannelItem[] {
  const pageUrl = page.finalUrl;
  const found = (channel: ContactChannel, present: boolean): ContactChannelItem[] =>
    present ? [{ channel, pageUrl }] : [];
  const widget = chatWidget(page);
  return [
    ...found('phone', hasPhone(page, site)),
    ...found('email', hasEmail(page, site)),
    ...found('contact-form', hasContactForm(page)),
    ...(widget === null ? [] : [{ channel: 'chat-widget' as const, detail: widget, pageUrl }]),
  ];
}

/** One item per channel kind (per messenger for messengers), first page seen. */
export function contactChannelItems(
  site: SitePages,
  messengers: readonly MessengerItem[],
): readonly ContactChannelItem[] {
  const all = [
    ...site.pages.flatMap((page) => pageChannels(page, site)),
    ...messengers.map((item) => ({
      channel: 'messenger' as const,
      detail: item.messenger,
      pageUrl: item.pageUrl,
    })),
  ];
  const seen = new Set<string>();
  return all
    .filter((item) => {
      const key = `${item.channel}:${item.detail ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_ITEMS_PER_FACT);
}
