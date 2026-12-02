// Whether the site runs a blog, and where. A blog is a listing page plus at
// least two article pages, or a header/footer/nav link to an in-scope listing.
// An RSS link alone is not one: every WordPress install has a feed. No staleness
// judgement here — the newest date found is reported as a plain fact.

import type { PageSnapshot } from '@fluxradar/crawler';
import { isHostInScope } from '@fluxradar/crawler';

import { articleFacts } from '../../content/content-trust.js';
import { visibleText } from '../../content/visible-text.js';
import type { SiteContext } from '../../engine/types.js';
import { hostnameOf } from '../../seo/crawl-scope.js';
import { metaContent, parsePage } from '../../seo/dom.js';
import { crawlKey } from '../../seo/site-index.js';
import { schemaNodes, strings } from '../local-business.js';
import { datesInText, machineDate, newest } from './dates.js';
import { absenceBlocker, type Vocabulary } from './gating.js';
import { classifyLink, resolveHref } from './link-classifier.js';
import type { PageLink, SitePages } from './site-pages.js';
import { MAX_STORED_URL_CHARS, type BlogFact } from './types.js';

/** Optional locale prefix (`/uk/`, `/de/`, `/en-gb/`), a blog section, optional `.html`. */
const BLOG_PREFIX =
  /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(blogs?|news|novyny|novosti|statti|stati|articles|korysne|poradi|journal|posts?|tpost)(?:\.html?|\.php)?(?:\/|$)/i;
const LISTING_SUBPATH = /^(?:page|category|categories|tag|tags)$/i;
const BLOG_ANCHOR =
  /(?<![\p{L}\d])(?:блог|статті|статьи|новини|новости|корисне|поради|журнал|blog|news|articles|journal)(?![\p{L}\d])/iu;
const MAX_ANCHOR_CHARS = 30;
function pathSegments(url: URL): readonly string[] {
  return url.pathname.split('/').filter((segment) => segment !== '');
}

/**
 * A Medium or Substack home, not one post on it: `medium.com/@shop`,
 * `medium.com/shop-pub`, `shop.medium.com/`, `shop.substack.com/`,
 * `substack.com/@shop`.
 */
function isPublicationRoot(url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const segments = pathSegments(url);
  if (host === 'medium.com') return segments.length === 1;
  if (host === 'substack.com') return segments.length === 1 && (segments[0] ?? '').startsWith('@');
  if (host.endsWith('.medium.com') || host.endsWith('.substack.com')) return segments.length === 0;
  return false;
}

type BlogPathKind = 'listing' | 'article' | null;

/** The blog section an article path sits in: `/uk/blog/a` → `/uk/blog`. */
function blogSection(pathname: string): string {
  return (BLOG_PREFIX.exec(pathname)?.[0] ?? pathname).replace(/\/+$/, '');
}

export function blogPathKind(pathname: string): BlogPathKind {
  const match = BLOG_PREFIX.exec(pathname);
  if (match === null) return null;
  const section = (match[1] ?? '').toLowerCase();
  const rest = pathname
    .slice(match[0].length)
    .split('/')
    .filter((segment) => segment !== '');
  if (section === 'post' || section === 'tpost') return rest.length > 0 ? 'article' : null;
  if (section === 'blogs') return rest.length <= 1 ? 'listing' : 'article';
  // `/news/2024` and `/news/2024/03` are archives; `/news/2024/03/slug` is a post.
  const archive = rest.length > 0 && rest.every((segment) => /^\d+$/.test(segment));
  return rest.length === 0 || archive || LISTING_SUBPATH.test(rest[0] ?? '')
    ? 'listing'
    : 'article';
}

function isBlogAnchorText(text: string): boolean {
  return text.length <= MAX_ANCHOR_CHARS && BLOG_ANCHOR.test(text);
}

export const blogVocabulary: Vocabulary = (pathname, anchorText) =>
  blogPathKind(pathname) !== null || isBlogAnchorText(anchorText);

function pathOf(page: PageSnapshot): string {
  return new URL(page.finalUrl).pathname;
}

function inScope(ctx: SiteContext, url: URL): boolean {
  const originHost = hostnameOf(ctx.crawl.scope.origin);
  return (
    originHost !== null &&
    isHostInScope(
      url.hostname,
      originHost,
      ctx.crawl.scope.includeSubdomains,
      ctx.crawl.siteTwinHostname,
    )
  );
}

function navBlogAnchors(site: SitePages): readonly PageLink[] {
  return site.anchors.filter((anchor) => anchor.inNavigation && isBlogAnchorText(anchor.text));
}

/** A nav "Blog" link that leaves the site: a subdomain, Medium, Substack, a Telegram channel. */
function externalBlog(ctx: SiteContext, site: SitePages): BlogFact | null {
  const siteHost = (hostnameOf(ctx.crawl.scope.origin) ?? '').replace(/^www\./, '');
  const anchor = navBlogAnchors(site).find((candidate) => {
    const url = resolveHref(candidate.href, candidate.page.finalUrl);
    if (url === null || !/^https?:$/.test(url.protocol) || inScope(ctx, url)) return false;
    if (url.href.length > MAX_STORED_URL_CHARS) return false;
    const link = classifyLink(candidate.href, candidate.page.finalUrl);
    return (
      url.hostname.endsWith(`.${siteHost}`) ||
      isPublicationRoot(url) ||
      (link.type === 'social' && link.network === 'telegram' && link.kind === 'profile')
    );
  });
  if (anchor === undefined) return null;
  const url = resolveHref(anchor.href, anchor.page.finalUrl)?.href ?? anchor.href;
  return { status: 'external', url, pageUrl: anchor.page.finalUrl };
}

/** Dates a listing shows beside its posts, and the dates article pages declare. */
function publicationDates(listings: readonly PageSnapshot[], articles: readonly PageSnapshot[]) {
  const listed = listings.flatMap((page) => [
    ...datesInText(visibleText(page)),
    ...parsePage(page)
      .querySelectorAll('time[datetime]')
      .flatMap((time) => machineDate(time.getAttribute('datetime') ?? '') ?? []),
  ]);
  const declared = articles.flatMap((page) => {
    const root = parsePage(page);
    const meta =
      root.querySelector('meta[property="article:published_time"]')?.getAttribute('content') ??
      metaContent(root, 'article:published_time') ??
      '';
    const schema = schemaNodes(page).flatMap((node) => strings(node['datePublished']));
    return [meta, ...schema].flatMap((value) => machineDate(value) ?? []);
  });
  return newest([...listed, ...declared]);
}

function linkKeys(site: SitePages, from: ReadonlySet<PageSnapshot>, ctx: SiteContext) {
  return new Set(
    site.anchors
      .filter((anchor) => from.has(anchor.page))
      .flatMap((anchor) => crawlKey(anchor.href, anchor.page.finalUrl, ctx.crawl.scope) ?? []),
  );
}

/** Article addresses a listing leads to: blog-shaped paths, paths under it, or article pages. */
function articleKeysFrom(
  site: SitePages,
  listings: readonly PageSnapshot[],
  ctx: SiteContext,
): ReadonlySet<string> {
  const linked = linkKeys(site, new Set(listings), ctx);
  const prefixes = listings.map((page) => `${pathOf(page).replace(/\/+$/, '')}/`);
  const underListing = (key: string): boolean => {
    const path = new URL(key).pathname;
    return blogPathKind(path) === 'article' || prefixes.some((prefix) => path.startsWith(prefix));
  };
  const readArticles = site.pages
    .filter((page) => linked.has(page.normalizedUrl) && articleFacts(page).article)
    .map((page) => page.normalizedUrl);
  return new Set([...[...linked].filter(underListing), ...readArticles]);
}

/** The read page a header/footer/nav "Блог" link leads to, if any. */
function navListingPage(ctx: SiteContext, site: SitePages): PageSnapshot | null {
  const keys = new Set(
    navBlogAnchors(site).flatMap((anchor) => {
      const url = resolveHref(anchor.href, anchor.page.finalUrl);
      // The front page is never the listing: "/#news" scrolls a one-page site.
      if (url === null || !/^https?:$/.test(url.protocol) || url.pathname === '/') return [];
      return inScope(ctx, url) ? (crawlKey(url.href, url.href, ctx.crawl.scope) ?? []) : [];
    }),
  );
  return site.pages.find((page) => keys.has(page.normalizedUrl)) ?? null;
}

/**
 * Two or more article pages read, but no listing among the pages read: still a
 * blog. The listing is the section the articles share (`/blog` for `/blog/a`
 * and `/blog/b`) when that is a listing address, else unknown.
 */
function articlesWithoutListing(articles: readonly PageSnapshot[]): BlogFact | null {
  const [first] = articles;
  if (first === undefined || articles.length < 2) return null;
  const sections = new Set(articles.map((page) => blogSection(pathOf(page))));
  const [section] = sections;
  const listingUrl =
    sections.size === 1 && section !== undefined && blogPathKind(section) === 'listing'
      ? new URL(section, first.finalUrl).href
      : null;
  return {
    status: 'on-site',
    listingUrl,
    articleCount: articles.length,
    newestDate: publicationDates([], articles),
  };
}

/**
 * A listing plus at least two articles; or a nav "Блог" page we read that links
 * to at least one article. A nav link alone, or one to a page of promotions,
 * is not a blog.
 */
function onSiteBlog(ctx: SiteContext, site: SitePages): BlogFact | null {
  const listings = site.pages.filter((page) => blogPathKind(pathOf(page)) === 'listing');
  const crawledArticles = site.pages.filter((page) => blogPathKind(pathOf(page)) === 'article');
  const keys = new Set([
    ...articleKeysFrom(site, listings, ctx),
    ...crawledArticles.map((page) => page.normalizedUrl),
  ]);
  const listing = listings[0];
  if (listing !== undefined && keys.size >= 2)
    return {
      status: 'on-site',
      listingUrl: listing.finalUrl,
      articleCount: keys.size,
      newestDate: publicationDates(listings, crawledArticles),
    };
  const navPage = navListingPage(ctx, site);
  const navArticles = navPage === null ? new Set<string>() : articleKeysFrom(site, [navPage], ctx);
  if (navPage === null || navArticles.size === 0) return articlesWithoutListing(crawledArticles);
  const articlePages = site.pages.filter((page) => navArticles.has(page.normalizedUrl));
  return {
    status: 'on-site',
    listingUrl: navPage.finalUrl,
    articleCount: navArticles.size,
    newestDate: publicationDates([navPage], articlePages),
  };
}

export function blogFact(ctx: SiteContext, site: SitePages): BlogFact {
  const found = onSiteBlog(ctx, site) ?? externalBlog(ctx, site);
  if (found !== null) return found;
  const blocker = absenceBlocker(ctx, site, {
    vocabulary: blogVocabulary,
    needsSeveralPages: true,
  });
  return blocker === null ? { status: 'not-found' } : { status: 'not-checked', reason: blocker };
}
