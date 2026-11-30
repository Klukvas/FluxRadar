import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { siteContext } from '../../testing/fixture-harness.js';
import { blogPathKind } from './blog.js';
import { datesInText } from './dates.js';
import { businessSignalsOf } from './index.js';

const NAV =
  '<nav><a href="/">Головна</a><a href="/novynky">Новинки</a><a href="/about">Про нас</a></nav>';

describe('blogPathKind', () => {
  it.each([
    ['/blog', 'listing'],
    ['/uk/blog/', 'listing'],
    ['/de/blog', 'listing'],
    ['/pl/blog/wiosna', 'article'],
    ['/blog.html', 'listing'],
    ['/statti.html', 'listing'],
    ['/blog/page/2', 'listing'],
    ['/news/2024', 'listing'],
    ['/news/2024/03', 'listing'],
    ['/news/2024/03/opening', 'article'],
    ['/blogs/news', 'listing'],
    ['/blogs/news/spring-bouquets', 'article'],
    ['/news/opening', 'article'],
    ['/statti/yak-doglyadaty', 'article'],
    ['/post/spring', 'article'],
    ['/posts/spring', 'article'],
    ['/tpost/abc123-spring', 'article'],
    ['/novynky', null],
    ['/novinki', null],
    ['/new', null],
    ['/akcii', null],
  ])('%s → %s', (path, kind) => {
    expect(blogPathKind(path)).toBe(kind);
  });
});

describe('datesInText', () => {
  it('reads Ukrainian full and abbreviated months', () => {
    expect(datesInText('12 березня 2024 · 5 лют. 2025')).toEqual(['2024-03-12', '2025-02-05']);
  });

  it('reads English, numeric and ISO forms and drops impossible days', () => {
    expect(datesInText('March 3, 2024; 31.04.2024; 2023-11-30')).toEqual([
      '2024-03-03',
      '2023-11-30',
    ]);
  });
});

function site(pages: readonly { readonly path: string; readonly html: string }[]) {
  return siteContext({
    pages: pages.map((page, index) => ({ ...page, depth: index === 0 ? 0 : 1 })),
  });
}

describe('blog fact', () => {
  it('(a) does not call an RSS feed, one post and /novynky a blog', () => {
    const post = shopPage({
      header: NAV,
      head: '<meta property="og:type" content="article"><link rel="alternate" type="application/rss+xml" href="/feed/">',
      body: '<article><h1>Hello world</h1><p>Опубліковано: 12.03.2024</p></article>',
    });
    const home = shopPage({
      header: NAV,
      head: '<link rel="alternate" type="application/rss+xml" href="/feed/">',
      body: '<a href="/2024/03/hello-world/">Hello world</a>',
    });
    const ctx = site([
      { path: '/', html: home },
      { path: '/novynky', html: shopPage({ header: NAV }) },
      { path: '/about', html: shopPage({ header: NAV }) },
      { path: '/2024/03/hello-world/', html: post },
    ]);
    expect(businessSignalsOf(ctx).blog).toEqual({ status: 'not-found' });
  });

  it('(b) finds an on-site blog and the newest parseable date on its listing', () => {
    const header = `${NAV}<a href="/blog">Блог</a>`;
    const listing = shopPage({
      header,
      body:
        '<ul><li><a href="/blog/spring">Весняні букети</a> <span>12 березня 2024</span></li>' +
        '<li><a href="/blog/winter">Зимові букети</a> <span>5 лют. 2025</span></li></ul>',
    });
    const ctx = site([
      { path: '/', html: shopPage({ header }) },
      { path: '/blog', html: listing },
      { path: '/blog/spring', html: shopPage({ header }) },
      { path: '/blog/winter', html: shopPage({ header }) },
    ]);
    expect(businessSignalsOf(ctx).blog).toEqual({
      status: 'on-site',
      listingUrl: 'https://fixture.test/blog',
      articleCount: 2,
      newestDate: '2025-02-05',
    });
  });

  it('finds a news archive whose posts sit under dated paths', () => {
    const listing = shopPage({
      header: NAV,
      body: '<a href="/news/2024/03/opening">Відкриття</a><a href="/news/2024/04/spring">Весна</a>',
    });
    const ctx = site([
      { path: '/', html: shopPage({ header: NAV }) },
      { path: '/news', html: listing },
    ]);
    expect(businessSignalsOf(ctx).blog).toMatchObject({ status: 'on-site', articleCount: 2 });
  });

  it('finds a blog from two read articles when no listing was read', () => {
    // Review 2: /, /blog/a and /blog/b gave "not found".
    const ctx = site([
      { path: '/', html: shopPage({}) },
      { path: '/blog/a', html: shopPage({}) },
      { path: '/blog/b', html: shopPage({}) },
    ]);
    expect(businessSignalsOf(ctx).blog).toEqual({
      status: 'on-site',
      listingUrl: 'https://fixture.test/blog',
      articleCount: 2,
      newestDate: null,
    });
  });

  it('leaves the listing unknown when the articles share no listing address', () => {
    const ctx = site([
      { path: '/', html: shopPage({}) },
      { path: '/post/a', html: shopPage({}) },
      { path: '/post/b', html: shopPage({}) },
    ]);
    expect(businessSignalsOf(ctx).blog).toMatchObject({ status: 'on-site', listingUrl: null });
  });

  it('(c) reports a nav "Блог" link to a subdomain as an external blog', () => {
    const header = `${NAV}<a href="https://blog.fixture.test/">Блог</a>`;
    const ctx = site([
      { path: '/', html: shopPage({ header }) },
      { path: '/about', html: shopPage({ header }) },
    ]);
    expect(businessSignalsOf(ctx).blog).toEqual({
      status: 'external',
      url: 'https://blog.fixture.test/',
      pageUrl: 'https://fixture.test/',
    });
  });

  it('accepts a Medium publication but not one Medium article', () => {
    const withLink = (href: string) =>
      site([
        { path: '/', html: shopPage({ footer: `<a href="${href}">News</a>` }) },
        { path: '/about', html: shopPage({}) },
      ]);
    expect(businessSignalsOf(withLink('https://medium.com/@lileya')).blog).toMatchObject({
      status: 'external',
    });
    expect(businessSignalsOf(withLink('https://medium.com/@lileya/spring-123abc')).blog).toEqual({
      status: 'not-found',
    });
  });

  it('(d) does not claim absence from a one-page crawl', () => {
    expect(businessSignalsOf(homeContext(shopPage({}))).blog).toEqual({
      status: 'not-checked',
      reason: 'single-page',
    });
  });

  it('does not claim absence while a blog-like page went unread', () => {
    const ctx = siteContext({
      pages: [
        { path: '/', html: shopPage({ header: NAV }) },
        { path: '/about', html: shopPage({ header: NAV }), depth: 1 },
      ],
      skippedOverLimit: ['https://fixture.test/statti'],
    });
    expect(businessSignalsOf(ctx).blog).toEqual({
      status: 'not-checked',
      reason: 'unread-candidates',
    });
  });

  it('does not call an unread nav "Корисне" page a blog', () => {
    const header = `${NAV}<a href="/korysna-info">Корисне</a>`;
    const ctx = site([
      { path: '/', html: shopPage({ header }) },
      { path: '/about', html: shopPage({ header }) },
    ]);
    expect(businessSignalsOf(ctx).blog).toEqual({
      status: 'not-checked',
      reason: 'unread-candidates',
    });
  });

  it('does not call a read "Новини та акції" page with no articles a blog', () => {
    const header = `${NAV}<a href="/akcii">Новини та акції</a>`;
    const ctx = site([
      { path: '/', html: shopPage({ header }) },
      { path: '/akcii', html: shopPage({ header, body: '<p>Знижка 20% на троянди</p>' }) },
    ]);
    expect(businessSignalsOf(ctx).blog).toEqual({ status: 'not-found' });
  });

  it('counts a read nav listing that links to its articles', () => {
    const header = `${NAV}<a href="/korysna-info">Корисне</a>`;
    const listing = shopPage({ header, body: '<a href="/korysna-info/yak-doglyadaty">Догляд</a>' });
    const ctx = site([
      { path: '/', html: shopPage({ header }) },
      { path: '/korysna-info', html: listing },
    ]);
    expect(businessSignalsOf(ctx).blog).toEqual({
      status: 'on-site',
      listingUrl: 'https://fixture.test/korysna-info',
      articleCount: 1,
      newestDate: null,
    });
  });
});
