// Review 6: the attribution model. "Found" comes only from the site chrome and
// from the homepage body when the page presents the link as its own; an inner
// page's body never produces "found". Every input here is the reviewer's.

import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import type { BusinessSignals } from './types.js';

const PLAIN = shopPage({});

function threePages(path: string, body: string, home = PLAIN) {
  return siteContext({
    pages: [
      { path: '/', html: home },
      { path: '/about', html: PLAIN, depth: 1 },
      { path, html: shopPage({ body }), depth: 1 },
    ],
  });
}

function profileUrls(signals: BusinessSignals): readonly string[] {
  return signals.socialProfiles.status === 'found'
    ? signals.socialProfiles.items.map((item) => item.url)
    : [];
}

describe('what still gives "found"', () => {
  it('a footer list on every page of a four-page site', () => {
    const page = shopPage({
      footer: '<ul><li><a href="https://instagram.com/shop">Instagram</a></li></ul>',
    });
    const ctx = siteContext({
      pages: ['/', '/a', '/b', '/c'].map((path, index) => ({
        path,
        html: page,
        depth: index === 0 ? 0 : 1,
      })),
    });
    expect(profileUrls(businessSignalsOf(ctx))).toEqual(['https://instagram.com/shop']);
  });

  it('a Tilda single icon block on the homepage', () => {
    const body =
      '<div class="t-sociallinks"><ul class="t-sociallinks__wrapper" aria-label="Соц. мережі"><li class="t-sociallinks__item_instagram"><a href="https://www.instagram.com/salon/" aria-label="instagram"><svg></svg></a></li></ul></div>';
    expect(profileUrls(businessSignalsOf(homeContext(shopPage({ body }))))).toEqual([
      'https://www.instagram.com/salon/',
    ]);
  });

  it('«Наша сторінка у Facebook» on the contact page', () => {
    const ctx = threePages(
      '/contacts',
      '<p>Наша сторінка у Facebook: <a href="https://facebook.com/shop">Shop</a></p>',
    );
    expect(profileUrls(businessSignalsOf(ctx))).toEqual(['https://facebook.com/shop']);
  });

  it('an Elementor social-icons widget in the homepage body', () => {
    const body =
      '<div class="elementor-widget-social-icons"><div class="elementor-social-icons-wrapper elementor-grid"><span class="elementor-grid-item"><a class="elementor-icon elementor-social-icon elementor-social-icon-instagram" href="https://www.instagram.com/salon/"><i class="fab fa-instagram"></i></a></span></div></div>';
    expect(businessSignalsOf(homeContext(shopPage({ body }))).socialProfiles.status).toBe('found');
  });

  // Review 8: plain homepage markup is no longer interpreted. These four gave
  // "found" from headings and phrases; they now give "not checked".
  it.each([
    '<section><h2>Ми в соцмережах</h2><p><a href="https://instagram.com/salon">Наш профіль</a></p></section>',
    '<h2>Слідкуйте за нами</h2><ul><li><a href="https://instagram.com/salon">@salon</a></li></ul>',
    '<p>Ми у Facebook: <a href="https://facebook.com/salon">Shop</a></p>',
    '<aside><p>Слідкуйте за нами в Instagram</p><a href="https://instagram.com/salon"><img src="/ig.png"></a></aside>',
  ])('the plain homepage body gives "not checked": %s', (body) => {
    expect(businessSignalsOf(homeContext(shopPage({ body }))).socialProfiles).toEqual({
      status: 'not-checked',
      reason: 'unattributed-links',
    });
  });
});

const UNATTRIBUTED = { status: 'not-checked', reason: 'unattributed-links' } as const;
const OWNER_BLOCK =
  '<div class="social-icons"><a href="https://instagram.com/shop"><svg></svg></a><a href="https://facebook.com/shop"><svg></svg></a></div>';

describe('review 7: the homepage body counts one presented group only', () => {
  it.each([
    '<section><h2>Наші майстри</h2><div class="master"><h3>Олена</h3><div class="master-social"><a href="https://instagram.com/olena.nails"><svg></svg></a></div></div><div class="master"><h3>Іра</h3><div class="master-social"><a href="https://instagram.com/ira.brows"><svg></svg></a></div></div></section>',
    '<h2>Наша команда</h2><div class="card"><h3>Олег</h3><div class="social"><a href="https://instagram.com/oleg.x">IG</a></div></div>',
    '<h2>Наші лікарі</h2><div class="doctor"><h3>Др. Іванова</h3><div class="links"><a href="https://instagram.com/dr.ivanova"><i></i></a><a href="https://facebook.com/dr.ivanova"><i></i></a></div></div>',
    '<h2>Що кажуть про нас</h2><div class="slide"><p>Супер!</p><a class="slide__instagram" href="https://instagram.com/olena.k">@olena.k</a></div>',
    `<div class="brands"><a href="https://instagram.com/brand.a"><img src="/a.png"></a><a href="https://facebook.com/brand.b"><img src="/b.png"></a></div>${OWNER_BLOCK}`,
    `<div class="instagram-feed"><a href="https://instagram.com/p/Cabc/"><img src="/p.png"></a><a href="https://instagram.com/other.account/"><img src="/o.png"></a></div>${OWNER_BLOCK}`,
    '<p>Ми в Instagram знайшли чудову художницю <a href="https://instagram.com/artist.x">@artist.x</a></p>',
    '<p>Find us at the market with <a href="https://instagram.com/market.org">@market.org</a></p>',
  ])('does not give "found" for %s', (body) => {
    expect(businessSignalsOf(homeContext(shopPage({ body }))).socialProfiles.status).not.toBe(
      'found',
    );
  });

  // Review 8: a plain icon strip is not a builder widget; both now give "not checked".
  it('does not count a brands strip even when it is the only group', () => {
    const body =
      '<div class="brands"><a href="https://instagram.com/brand.a"><img src="/a.png"></a><a href="https://facebook.com/brand.b"><img src="/b.png"></a></div>';
    expect(businessSignalsOf(homeContext(shopPage({ body }))).socialProfiles).toEqual(UNATTRIBUTED);
  });

  it('does not count a plain owner icon block either', () => {
    expect(businessSignalsOf(homeContext(shopPage({ body: OWNER_BLOCK }))).socialProfiles).toEqual(
      UNATTRIBUTED,
    );
  });
});

function fivePages(path: string, html: string) {
  return siteContext({
    pages: [
      { path: '/', html: PLAIN },
      ...['/a', '/b', '/c'].map((other) => ({ path: other, html: PLAIN, depth: 1 })),
      { path, html, depth: 1 },
    ],
  });
}

const WP_CONTACT = (content: string) =>
  `<!doctype html><html lang="uk"><head><title>Контакти</title></head><body><main><article id="post-12" class="post-12 page type-page status-publish hentry"><header class="entry-header"><h1>Контакти</h1></header><div class="entry-content"><p>Приходьте до нас у будь-який день, ми працюємо для вас і завжди раді гостям нашого салону.</p>${content}</div></article></main></body></html>`;

describe('review 7: <article> on WordPress contact and about pages', () => {
  it('finds «Наша сторінка у Facebook» on a WordPress contact page', () => {
    const page = WP_CONTACT(
      '<p>Наша сторінка у Facebook: <a href="https://www.facebook.com/shop">facebook.com/shop</a></p>',
    );
    expect(profileUrls(businessSignalsOf(fivePages('/contacts', page)))).toEqual([
      'https://www.facebook.com/shop',
    ]);
  });

  it('finds a social-links block on a WordPress contact page', () => {
    const page = WP_CONTACT(
      '<ul class="wp-block-social-links"><li class="wp-social-link wp-social-link-instagram wp-block-social-link"><a href="https://instagram.com/shop" class="wp-block-social-link-anchor"><svg></svg><span class="wp-block-social-link-label screen-reader-text">Instagram</span></a></li><li class="wp-social-link wp-social-link-facebook wp-block-social-link"><a href="https://facebook.com/shop" class="wp-block-social-link-anchor"><svg></svg><span class="wp-block-social-link-label screen-reader-text">Facebook</span></a></li></ul>',
    );
    expect(profileUrls(businessSignalsOf(fivePages('/contacts', page)))).toEqual([
      'https://instagram.com/shop',
      'https://facebook.com/shop',
    ]);
  });

  it('finds a plain «Instagram:» line inside an article on the contact page', () => {
    const page = shopPage({
      body: '<main><article><h1>Контакти</h1><p>Instagram: <a href="https://instagram.com/shop">@shop</a></p></article></main>',
    });
    expect(profileUrls(businessSignalsOf(fivePages('/contacts', page)))).toEqual([
      'https://instagram.com/shop',
    ]);
  });

  it('says "not checked" for «Ми в Instagram» inside an About article, never "not found"', () => {
    const page = shopPage({
      body: '<article class="page type-page"><p>Ми в Instagram: <a href="https://instagram.com/shop">@shop</a></p></article>',
    });
    expect(businessSignalsOf(fivePages('/about', page)).socialProfiles).toEqual(UNATTRIBUTED);
  });

  it('does not pick between two Instagram profiles on the contact page', () => {
    const page = shopPage({
      body: '<h1>Контакти</h1><p>Instagram: <a href="https://instagram.com/shop">@shop</a></p><p>Менеджер: <a href="https://instagram.com/manager.olga">@manager.olga</a></p>',
    });
    expect(businessSignalsOf(fivePages('/contacts', page)).socialProfiles).toEqual(UNATTRIBUTED);
  });
});

describe('review 7: an owner link on /about blocks "not found"', () => {
  it.each([
    '<p>Instagram: <a href="https://instagram.com/shop">@shop</a></p>',
    '<h2>Наші контакти</h2><ul><li><a href="https://instagram.com/shop">Instagram</a></li><li><a href="https://facebook.com/shop">Facebook</a></li></ul>',
    '<p>Більше фото: <a href="https://instagram.com/shop">instagram.com/shop</a></p>',
  ])('%s gives not checked', (body) => {
    expect(businessSignalsOf(threePages('/about-us', body)).socialProfiles).toEqual(UNATTRIBUTED);
  });
});

describe('review 7: class words need word boundaries', () => {
  it('keeps an owner footer whose classes only contain those words inside others', () => {
    const page = shopPage({
      footer:
        '<div class="steam"><div class="waterproof remember clientside preview"><a href="https://instagram.com/shop">Instagram</a></div></div>',
    });
    expect(profileUrls(businessSignalsOf(homeContext(page)))).toEqual([
      'https://instagram.com/shop',
    ]);
  });
});

const TILDA_ICONS = (links: string) =>
  `<div class="t-sociallinks"><ul class="t-sociallinks__wrapper" aria-label="Соц. мережі">${links}</ul></div>`;
const TILDA_ITEM = (href: string) =>
  `<li class="t-sociallinks__item"><a href="${href}" aria-label="social"><svg></svg></a></li>`;
const ELEMENTOR_WIDGET = (hrefs: readonly string[]) =>
  `<div class="elementor-widget elementor-widget-social-icons"><div class="elementor-social-icons-wrapper elementor-grid">${hrefs
    .map(
      (href) =>
        `<span class="elementor-grid-item"><a class="elementor-icon elementor-social-icon" href="${href}"><i></i></a></span>`,
    )
    .join('')}</div></div>`;

/** A page with no header or footer elements: what Tilda and Elementor builders serve. */
function builderPage(content: string): string {
  return `<!doctype html><html lang="uk"><head><title>Салон</title></head><body>${content}<div class="t-rec"><h1>Салон краси</h1><p>Манікюр, педикюр і догляд за волоссям у центрі міста, щодня з ранку до вечора.</p></div></body></html>`;
}

describe('review 8: builder social widgets on the homepage', () => {
  const ig = 'https://www.instagram.com/salon/';
  const fb = 'https://www.facebook.com/salon';

  it('finds a Tilda one-pager with the same widget in the menu and the footer block', () => {
    const icons = TILDA_ICONS(TILDA_ITEM(ig) + TILDA_ITEM(fb));
    const page = builderPage(
      `<div class="t-rec t-menu">${icons}</div><div class="t-rec t-footer">${icons}</div>`,
    );
    expect(profileUrls(businessSignalsOf(homeContext(page)))).toEqual([ig, fb]);
  });

  it('finds an Elementor header and footer template holding the same widget', () => {
    const page = builderPage(
      `<div data-elementor-type="header">${ELEMENTOR_WIDGET([ig, fb])}</div><div data-elementor-type="footer">${ELEMENTOR_WIDGET([ig])}</div>`,
    );
    expect(profileUrls(businessSignalsOf(homeContext(page)))).toEqual([ig, fb]);
  });

  it('finds a WordPress social-links block on the homepage', () => {
    const body = `<ul class="wp-block-social-links"><li class="wp-social-link wp-social-link-instagram"><a href="${ig}"><svg></svg></a></li></ul>`;
    expect(profileUrls(businessSignalsOf(homeContext(shopPage({ body }))))).toEqual([ig]);
  });

  it('finds a Wix social bar', () => {
    const body = `<div data-testid="linkBar"><ul aria-label="Social Bar"><li data-testid="linkBarItem"><a href="${ig}"><img alt="Instagram"></a></li></ul></div>`;
    expect(profileUrls(businessSignalsOf(homeContext(shopPage({ body }))))).toEqual([ig]);
  });

  it('does not trust widgets that disagree on the profiles', () => {
    const page = builderPage(
      TILDA_ICONS(TILDA_ITEM(ig)) + TILDA_ICONS(TILDA_ITEM('https://www.facebook.com/other')),
    );
    expect(businessSignalsOf(homeContext(page)).socialProfiles).toEqual(UNATTRIBUTED);
  });

  it('does not trust widgets that link two accounts on one network', () => {
    const page = builderPage(
      TILDA_ICONS(TILDA_ITEM(ig) + TILDA_ITEM('https://instagram.com/other')),
    );
    expect(businessSignalsOf(homeContext(page)).socialProfiles).toEqual(UNATTRIBUTED);
  });

  it('does not count a Tilda T527 team card under «Наша команда» (real nested markup)', () => {
    // The section title sits inside `.t-section__container > .t-col`, before the
    // container of cards; the card's `.t-name` is the person. More in people.test.ts.
    const page = builderPage(
      `<div class="t-rec"><div class="t527"><div class="t-section__container t-container"><div class="t-col t-col_12"><div class="t-section__title t-title t-title_xs">Наша команда</div></div></div><div class="t-container"><div class="t527__col t-col t-col_4"><div class="t527__itemwrapper"><div class="t527__wrappercenter"><div class="t-name t-name_xl">Олена</div><div class="t-descr">Флорист</div>${TILDA_ICONS(TILDA_ITEM('https://instagram.com/olena.personal'))}</div></div></div></div></div></div>`,
    );
    expect(businessSignalsOf(homeContext(page)).socialProfiles.status).not.toBe('found');
  });
});

describe('review 8: plain markup that only looks like the owner\'s is "not checked"', () => {
  it('two identical plain icon rows in div.header and div.contacts', () => {
    const row =
      '<a href="https://instagram.com/shop"><svg></svg></a><a href="https://facebook.com/shop"><svg></svg></a>';
    const body = `<div class="header">${row}</div><div class="contacts">${row}</div>`;
    expect(businessSignalsOf(homeContext(shopPage({ body }))).socialProfiles).toEqual(UNATTRIBUTED);
  });
});

const TEAM = (name: boolean) =>
  `<section><div class="container"><h2>Наша команда</h2><div class="row"><div class="col-md-4">${name ? '<h4>Андрій</h4>' : ''}<p>Директор</p><ul class="list-inline social-links"><li><a href="https://www.instagram.com/andriy.personal/"><i></i></a></li><li><a href="https://www.linkedin.com/in/andriy/"><i></i></a></li></ul></div><div class="col-md-4"><h4>Оля</h4></div></div></div></section>`;

describe('review 8: people and proof blocks on the homepage', () => {
  it.each([true, false])('a team section (name heading: %s) is not found', (name) => {
    expect(
      businessSignalsOf(homeContext(shopPage({ body: TEAM(name) }))).socialProfiles.status,
    ).not.toBe('found');
  });

  it('lists only the owner footer row beside a team section', () => {
    const page = shopPage({
      body: TEAM(true),
      footer:
        '<ul class="social"><li><a href="https://instagram.com/shop"><svg></svg></a></li><li><a href="https://facebook.com/shop"><svg></svg></a></li></ul>',
    });
    expect(profileUrls(businessSignalsOf(homeContext(page)))).toEqual([
      'https://instagram.com/shop',
      'https://facebook.com/shop',
    ]);
  });

  it('does not count a testimonial slider', () => {
    const body =
      '<h2>Що кажуть про нас</h2><div class="swiper"><div class="swiper-wrapper"><div class="swiper-slide"><div class="who"><a class="instagram" href="https://instagram.com/olena.k">@olena.k</a></div></div></div></div>';
    expect(businessSignalsOf(homeContext(shopPage({ body }))).socialProfiles.status).not.toBe(
      'found',
    );
  });
});

describe('review 8: the repeat rule skips post bodies and sentences', () => {
  it('does not count a photographer credited in three posts', () => {
    const post = shopPage({
      body: '<article class="post"><p>Фото: <a href="https://instagram.com/photo.guy">@photo.guy</a></p></article>',
    });
    const ctx = siteContext({
      pages: [
        { path: '/', html: PLAIN },
        { path: '/blog/a', html: post, depth: 1 },
        { path: '/blog/b', html: post, depth: 1 },
        { path: '/blog/c', html: post, depth: 1 },
        { path: '/about', html: PLAIN, depth: 1 },
      ],
    });
    expect(businessSignalsOf(ctx).socialProfiles.status).not.toBe('found');
  });
});

describe('review 8: real page footers and headers', () => {
  it.each([
    [
      'Shopify Dawn',
      '<footer class="footer"><ul class="list-social list-unstyled" role="list"><li class="list-social__item"><a href="https://instagram.com/shop" class="link list-social__link"><svg></svg><span class="visually-hidden">Instagram</span></a></li></ul></footer>',
    ],
    [
      'Horoshop',
      '<footer class="footer"><div class="footer__social"><a class="social-icon" href="https://instagram.com/shop"></a><a class="social-icon" href="https://facebook.com/shop"></a></div></footer>',
    ],
    [
      'WooCommerce Storefront',
      '<footer id="colophon" class="site-footer" role="contentinfo"><div class="col-full"><nav class="footer-navigation"><ul id="menu-social" class="menu"><li class="menu-item"><a href="https://instagram.com/shop">Instagram</a></li></ul></nav></div></footer>',
    ],
    [
      'Wix',
      '<footer id="SITE_FOOTER"><div data-testid="linkBar"><ul aria-label="Social Bar"><li data-testid="linkBarItem"><a href="https://instagram.com/shop"><img alt="Instagram"></a></li></ul></div></footer>',
    ],
    [
      'Astra',
      '<footer class="site-footer" id="colophon"><div class="ast-builder-grid-row"><div class="site-footer-focus-item" data-section="section-fb-social-icons-1"><div class="ast-footer-social-1-wrap ast-footer-social-wrap"><div class="footer-social-inner-wrap element-social-inner-wrap social-show-label-false"><a href="https://instagram.com/shop" aria-label="Instagram" class="ast-builder-social-element ast-inline-flex ast-instagram footer-social-item"><span class="ahfb-svg-iconset"><svg></svg></span></a></div></div></div></div></footer>',
    ],
  ])('%s footer is found', (_theme, footer) => {
    const html = `<!doctype html><html lang="uk"><head><title>Shop</title></head><body><header><a href="/">Shop</a></header><main><h1>Квіти з доставкою</h1><p>Ми доставляємо свіжі букети по всьому місту щодня, складаємо композиції під подію і допомагаємо обрати подарунок для близьких людей.</p></main>${footer}</body></html>`;
    expect(profileUrls(businessSignalsOf(homeContext(html)))).toContain(
      'https://instagram.com/shop',
    );
  });
});
