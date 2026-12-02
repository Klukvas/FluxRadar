// Inner pages: a blog post, a review page, a team page. Their bodies never give
// "found"; a link that may be the owner's only turns "not found" into "not
// checked".

import { describe, expect, it } from 'vitest';

import { shopPage } from '../../testing/business-signal-pages.js';
import { siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import type { BusinessSignals } from './types.js';

const PLAIN = shopPage({});
const UNATTRIBUTED = { status: 'not-checked', reason: 'unattributed-links' } as const;

function threePages(path: string, body: string, home = PLAIN) {
  return siteContext({
    pages: [
      { path: '/', html: home },
      { path: '/about', html: PLAIN, depth: 1 },
      { path, html: shopPage({ body }), depth: 1 },
    ],
  });
}

describe('inner-page body links never give "found"', () => {
  it.each([
    [
      '/blog/d',
      '<p>Слідкуйте за роботами декораторки в Instagram: <a href="https://instagram.com/decor.kyiv/">@decor.kyiv</a></p>',
    ],
    [
      '/blog/e',
      '<p>Підписуйтесь на фотографа цієї зйомки <a href="https://instagram.com/photo.guy/">@photo.guy</a>, він знімає весілля.</p>',
    ],
    [
      '/blog/k',
      '<p>Следите за её работами: <a href="https://instagram.com/artist.ru/">@artist.ru</a></p>',
    ],
    [
      '/blog/f',
      '<p>You can follow Usha on Instagram <a href="https://instagram.com/usha/">@usha</a> for more.</p>',
    ],
    [
      '/blog/g',
      '<p>You will find useful ideas on <a href="https://instagram.com/someone/">her Instagram</a>.</p>',
    ],
    [
      '/reviews',
      '<section><h2>Відгуки наших клієнтів з Instagram</h2><div class="review"><p>Дуже гарний букет!</p><a href="https://instagram.com/olena.k/">@olena.k</a></div></section>',
    ],
    [
      '/reviews',
      '<div class="review"><p>Наша клієнтка в Instagram залишила відгук: дуже гарно!</p><a href="https://instagram.com/client1/">Марія</a></div>',
    ],
    [
      '/partners',
      '<p>Наш партнер у Instagram — <a href="https://instagram.com/partner/">@partner</a></p>',
    ],
    [
      '/blog/m',
      '<h2>Наші улюблені акаунти</h2><ul><li><a href="https://instagram.com/acc1/">@acc1</a></li><li><a href="https://instagram.com/acc2/">@acc2</a></li></ul>',
    ],
    [
      '/team',
      '<div class="member"><h3>Олена, флористка</h3><ul class="member-links"><li><a href="https://instagram.com/olena.florist"><i></i></a></li><li><a href="https://facebook.com/olena.personal"><i></i></a></li></ul></div>',
    ],
    [
      '/blog/h',
      '<article><p>text</p><div class="author-box"><a href="https://instagram.com/guest.writer"><svg></svg></a><a href="https://x.com/guestwriter"><svg></svg></a></div></article>',
    ],
    [
      '/reviews',
      '<div class="social-proof"><a href="https://instagram.com/client2">Ірина</a></div>',
    ],
    [
      '/partners',
      '<ul class="partners-social"><li><a href="https://instagram.com/partner1">P1</a></li><li><a href="https://facebook.com/partner2">P2</a></li></ul>',
    ],
  ])('%s: %s', (path, body) => {
    expect(businessSignalsOf(threePages(path, body)).socialProfiles.status).not.toBe('found');
  });

  it('does not take a homepage review section for the owner profile', () => {
    const home = shopPage({
      body: '<section><h2>Що кажуть наші клієнти</h2><div class="review"><p>Чудово!</p><a href="https://instagram.com/reviewer">@reviewer</a></div></section>',
    });
    const signals = businessSignalsOf(threePages('/blog', '<p>Новини</p>', home));
    expect(signals.socialProfiles.status).not.toBe('found');
  });
});

describe("a blogger's link page in a post is not the site's", () => {
  it.each([
    ['/blog/i', '<p><a href="https://linktr.ee/blogger">Linktree блогерки Марії</a></p>'],
    [
      '/blog/j',
      '<p><span>Більше порад у блогерки: <a href="https://linktr.ee/blogger">linktr.ee/blogger</a></span></p>',
    ],
  ])('%s adds no hub and leaves messengers not found', (path, body) => {
    const signals = businessSignalsOf(threePages(path, body));
    expect(signals.socialHubs).toEqual([]);
    expect(signals.messengers).toEqual({ status: 'not-found' });
  });
});

describe('review 4: attribution on every page read', () => {
  // Review 6 changed the model: an inner page's body never produces "found".
  // The owner's «Ми в Instagram» on /about now only blocks "not found".
  it('does not claim absence beside an owner-introduced inner-page profile', () => {
    const about = shopPage({
      body: '<p>Ми в Instagram: <a href="https://instagram.com/shop">@shop</a></p>',
    });
    const article = shopPage({
      body: '<article><h2>5 акаунтів в Instagram для натхнення</h2><p>Дивіться роботи <a href="https://instagram.com/florist_anna">@florist_anna</a> — вона працює з сухоцвітами.</p></article>',
    });
    const ctx = siteContext({
      pages: [
        { path: '/', html: PLAIN },
        { path: '/about', html: about, depth: 1 },
        { path: '/blog/inspiration', html: article, depth: 1 },
      ],
    });
    expect(businessSignalsOf(ctx).socialProfiles).toEqual(UNATTRIBUTED);
  });
});

describe('review 5: inner pages need the owner pointing at a network', () => {
  const threePages = (path: string, body: string, home = PLAIN) =>
    siteContext({
      pages: [
        { path: '/', html: home },
        { path: '/about', html: PLAIN, depth: 1 },
        { path, html: shopPage({ body }), depth: 1 },
      ],
    });
  const notOwned = (signals: BusinessSignals) =>
    signals.socialProfiles.status === 'not-found' ||
    (signals.socialProfiles.status === 'not-checked' &&
      signals.socialProfiles.reason === 'unattributed-links');

  it.each([
    [
      '/blog/a',
      '<p>Ми в захваті від робіт декораторки <a href="https://www.instagram.com/decor.kyiv/">@decor.kyiv</a>, яка оформила залу.</p>',
    ],
    [
      '/blog/b',
      '<p>Букет створила наша флористка разом із фотографом <a href="https://www.instagram.com/photo.guy/">Іваном</a>.</p>',
    ],
    [
      '/reviews',
      '<div class="review"><p>Наш улюблений магазин квітів!</p><a href="https://www.instagram.com/happy.client/">Олена К.</a></div>',
    ],
    [
      '/blog/c',
      '<p>Мы в восторге от съёмки <a href="https://www.instagram.com/studio.x/">studio.x</a></p>',
    ],
    [
      '/partners',
      '<section><h2>Наші партнери</h2><ul><li><a href="https://instagram.com/partner1">Partner One</a></li><li><a href="https://instagram.com/partner2">Partner Two</a></li></ul></section>',
    ],
    [
      '/blog/y',
      '<p>Дивіться роботи майстрині <a href="https://instagram.com/artist" title="Instagram">тут</a> у цій статті.</p>',
    ],
    ['/blog/q', '<div class="author-social"><a href="https://x.com/guestauthor">X</a></div>'],
    [
      '/blog/r',
      '<article><div class="social"><a href="https://instagram.com/guest.writer">Instagram</a></div></article>',
    ],
  ])('does not count the third-party profile on %s', (path, body) => {
    expect(notOwned(businessSignalsOf(threePages(path, body)))).toBe(true);
  });

  it('lists only the business profile beside a blog post about a client', () => {
    const home = shopPage({
      footer: '<a href="https://instagram.com/shop" aria-label="Instagram"><svg></svg></a>',
    });
    const ctx = threePages(
      '/blog/a',
      '<p>Ми в захваті від робіт декораторки <a href="https://www.instagram.com/decor.kyiv/">@decor.kyiv</a>, яка оформила залу.</p>',
      home,
    );
    const signals = businessSignalsOf(ctx);
    expect(
      signals.socialProfiles.status === 'found'
        ? signals.socialProfiles.items.map((item) => item.url)
        : [],
    ).toEqual(['https://instagram.com/shop']);
  });

  it.each([
    '<p>Наша сторінка у Facebook: <a href="https://facebook.com/shop">Shop</a></p>',
    '<p>Наш профіль: <a href="https://instagram.com/shop">@shop</a></p>',
    '<div class="footer-social"><a href="https://instagram.com/shop">Instagram</a></div>',
  ])('turns an owner link on an inner page into "not checked", not "found": %s', (body) => {
    expect(businessSignalsOf(threePages('/about-us', body)).socialProfiles).toEqual(UNATTRIBUTED);
  });
});

describe("review 5: a hub in an article is not the site's link page", () => {
  it("ignores a blogger's Linktree in a sentence", () => {
    const ctx = siteContext({
      pages: [
        { path: '/', html: PLAIN },
        {
          path: '/blog/l',
          html: shopPage({
            body: '<p>Більше порад у блогерки: <a href="https://linktr.ee/blogger">linktr.ee/blogger</a></p>',
          }),
          depth: 1,
        },
      ],
    });
    const signals = businessSignalsOf(ctx);
    expect(signals.socialHubs).toEqual([]);
    expect(signals.messengers).toEqual({ status: 'not-found' });
  });
});
