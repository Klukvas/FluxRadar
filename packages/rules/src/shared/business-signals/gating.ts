// When an absence may be claimed. "We did not find X" is only true of pages we
// actually read; a page we know about but did not read, a homepage we could not
// read, or links that scripts would have built all turn it into "not checked".

import { isHostInScope } from '@fluxradar/crawler';

import type { SiteContext } from '../../engine/types.js';
import { hostnameOf } from '../../seo/crawl-scope.js';
import { parsePage } from '../../seo/dom.js';
import { crawlKey } from '../../seo/site-index.js';
import { resolveHref } from './link-classifier.js';
import type { SitePages } from './site-pages.js';
import type { NotCheckedReason } from './types.js';

/** Whether a URL (by its path) or the text of a link to it names what we look for. */
export type Vocabulary = (pathname: string, anchorText: string) => boolean;

const SPA_MOUNT = '#app, #root, #__next, #__nuxt, [ng-version], [data-reactroot], [data-v-app]';
const CHROME_LANDMARKS = 'header, footer, [role="banner"], [role="contentinfo"]';
/** Scripts that inject social icons or contact buttons after load. */
const WIDGET_SCRIPT =
  /(?:elfsight\.com|sociablekit\.com|addthis\.com|sharethis\.com|commoninja\.com|usocial\.pro|getbutton\.io|whatshelp\.io)/i;

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    // Not a URL: nothing to read a path from.
    return '';
  }
}

/** Addresses the crawl knew about but holds no readable page for. */
function unreadAddresses(ctx: SiteContext, site: SitePages): readonly string[] {
  const { crawl } = ctx;
  const readablePages = new Set(site.pages);
  return [
    ...crawl.blockedByRobots,
    ...crawl.skippedOverLimit,
    ...crawl.errors.map((error) => error.url),
    ...crawl.pendingQueue.map((entry) => entry.url),
    ...crawl.pages.filter((page) => !readablePages.has(page)).map((page) => page.requestedUrl),
  ];
}

/**
 * Whether a page matching the vocabulary exists that we did not read: one the
 * crawl knew and could not read, or an in-scope link it never followed.
 */
const unreadCache = new WeakMap<SitePages, Map<Vocabulary, boolean>>();

export function hasUnreadCandidate(
  ctx: SiteContext,
  site: SitePages,
  vocabulary: Vocabulary,
): boolean {
  const memo = unreadCache.get(site) ?? new Map<Vocabulary, boolean>();
  unreadCache.set(site, memo);
  const cached = memo.get(vocabulary);
  if (cached !== undefined) return cached;
  const answer = findUnreadCandidate(ctx, site, vocabulary);
  memo.set(vocabulary, answer);
  return answer;
}

function findUnreadCandidate(ctx: SiteContext, site: SitePages, vocabulary: Vocabulary): boolean {
  const { scope } = ctx.crawl;
  const originHost = hostnameOf(scope.origin);
  if (unreadAddresses(ctx, site).some((url) => vocabulary(pathOf(url), ''))) return true;
  // Vocabulary first, on the parsed path alone: only the few links that name a
  // contact page or a blog are worth normalising and looking up.
  const named = site.anchors.filter((anchor) => {
    const url = resolveHref(anchor.href, anchor.page.finalUrl);
    return url !== null && /^https?:$/.test(url.protocol) && vocabulary(url.pathname, anchor.text);
  });
  if (named.length === 0) return false;
  const readKeys = new Set(
    site.pages.flatMap((page) =>
      [page.normalizedUrl, crawlKey(page.finalUrl, page.finalUrl, scope)].filter(
        (key): key is string => key !== null,
      ),
    ),
  );
  return named.some((anchor) => {
    const key = crawlKey(anchor.href, anchor.page.finalUrl, scope);
    if (key === null || readKeys.has(key)) return false;
    const host = hostnameOf(key);
    return (
      host !== null &&
      originHost !== null &&
      isHostInScope(host, originHost, scope.includeSubdomains, ctx.crawl.siteTwinHostname)
    );
  });
}

/**
 * Whether the homepage's links are likely built by scripts that never ran.
 *
 * Only asked when the crawl did not render: an app shell without a header or
 * footer in its HTML, or a widget script known to inject social or contact
 * buttons, means the static HTML cannot show their absence.
 */
export function chromeBuiltByScripts(ctx: SiteContext, site: SitePages): boolean {
  if (ctx.crawl.rendering.status === 'Rendered' || site.homepage === null) return false;
  const root = parsePage(site.homepage);
  const appShell =
    root.querySelector(SPA_MOUNT) !== null && root.querySelector(CHROME_LANDMARKS) === null;
  const widget = root
    .querySelectorAll('script')
    .some((script) => WIDGET_SCRIPT.test(`${script.getAttribute('src') ?? ''} ${script.text}`));
  return appShell || widget;
}

/** The reason an absence cannot be claimed, or null when "not found" is true of what we read. */
export function absenceBlocker(
  ctx: SiteContext,
  site: SitePages,
  options: {
    readonly vocabulary: Vocabulary;
    readonly needsSeveralPages?: boolean;
    readonly scriptSensitive?: boolean;
  },
): NotCheckedReason | null {
  if (!site.homepageReadable) return 'homepage-unreadable';
  if (options.needsSeveralPages === true && site.pages.length <= 1) return 'single-page';
  if (hasUnreadCandidate(ctx, site, options.vocabulary)) return 'unread-candidates';
  if (options.scriptSensitive === true && chromeBuiltByScripts(ctx, site)) return 'not-rendered';
  return null;
}
