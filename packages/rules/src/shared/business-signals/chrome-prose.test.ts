// SEO-SOCIAL-002 and the page chrome: which links are icons and which are
// words in a sentence, and which header or footer is the page's own.

import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { runSeoRule, siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';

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

describe('review 4: a worded link in a footer sentence is not an icon', () => {
  it('raises no SEO-SOCIAL-002 for a disclaimer that names the network', () => {
    const page = shopPage({
      footer:
        '<p>This site is not a part of the <a href="https://www.facebook.com/">Facebook</a> website or Facebook Inc.</p>',
    });
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(page))).toEqual([]);
  });

  it('still raises it for list items and text-less icons in the footer', () => {
    const list = shopPage({
      footer: '<ul><li><a href="https://www.facebook.com/wix">Facebook</a></li></ul>',
    });
    const icon = shopPage({
      footer: '<p>Ми в мережі: <a href="https://www.instagram.com/"><svg></svg></a></p>',
    });
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(list))).toHaveLength(1);
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(icon))).toHaveLength(1);
  });
});

describe('review 5: labelled rows of worded links in a footer are still judged', () => {
  it.each([
    [
      '<div class="social">Ми в соцмережах: <a href="https://www.facebook.com/"><i class="fa fa-facebook"></i> Facebook</a> <a href="https://www.instagram.com/"><i class="fa fa-instagram"></i> Instagram</a></div>',
      2,
    ],
    [
      '<p>Follow us: <a href="https://facebook.com/">Facebook</a> | <a href="https://instagram.com/">Instagram</a></p>',
      2,
    ],
    ['<ul><li>Facebook: <a href="https://facebook.com/">наша сторінка</a></li></ul>', 1],
    [
      '<p>This site is not a part of the <a href="https://www.facebook.com/">Facebook</a> website or Facebook Inc.</p>',
      0,
    ],
  ])('%s gives %i findings', (footer, count) => {
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(shopPage({ footer })))).toHaveLength(count);
  });
});

describe('SEO-SOCIAL-002 reads the sentence inside an inline wrapper', () => {
  it.each([
    '<p><span style="color:#999">This site is not a part of the <a href="https://www.facebook.com/">Facebook</a> website or Facebook Inc.</span></p>',
    '<small>This site is not a part of the <a href="https://www.facebook.com/">Facebook</a> website or Facebook Inc.</small>',
    '<div class="disclaimer"><p><em>FACEBOOK is a trademark of <a href="https://www.facebook.com/">FACEBOOK, Inc.</a></em></p></div>',
  ])('raises nothing for the disclaimer %s', (footer) => {
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(shopPage({ footer })))).toEqual([]);
  });

  it.each([
    [
      'Shopify Dawn',
      '<ul class="list-social list-unstyled" role="list"><li class="list-social__item"><a href="https://facebook.com/shopify" class="link list-social__link"><svg></svg><span class="visually-hidden">Facebook</span></a></li><li class="list-social__item"><a href="https://instagram.com/shopify" class="link list-social__link"><svg></svg><span class="visually-hidden">Instagram</span></a></li></ul>',
      2,
    ],
    [
      'Horoshop',
      '<div class="footer__social"><a class="social-icon" href="https://www.facebook.com/"></a><a class="social-icon" href="https://www.instagram.com/"></a></div>',
      2,
    ],
    [
      'Elementor',
      '<div class="elementor-social-icons-wrapper elementor-grid"><span class="elementor-grid-item"><a class="elementor-icon elementor-social-icon elementor-social-icon-facebook" href="https://www.facebook.com/"><span class="elementor-screen-only">Facebook</span><i class="fab fa-facebook"></i></a></span></div>',
      1,
    ],
    [
      'WordPress social menu',
      '<nav class="social-navigation" aria-label="Social Links Menu"><ul class="social-links-menu"><li class="menu-item"><a href="https://www.facebook.com/wordpress"><span class="screen-reader-text">Facebook</span><svg></svg></a></li><li class="menu-item"><a href="https://twitter.com/wordpress"><span class="screen-reader-text">Twitter</span><svg></svg></a></li></ul></nav>',
      2,
    ],
    [
      'Wix placeholders',
      '<ul class="social-bar"><li><a href="https://www.facebook.com/wix"><img alt="Facebook"></a></li><li><a href="https://www.twitter.com/wix"><img alt="Twitter"></a></li></ul>',
      2,
    ],
  ])('still fires in a %s footer', (_theme, footer, count) => {
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(shopPage({ footer })))).toHaveLength(count);
  });

  it('still fires for a Tilda row of placeholder icons', () => {
    const body =
      '<div class="t-sociallinks"><ul class="t-sociallinks__wrapper"><li><a href="https://www.instagram.com/"><svg></svg></a></li><li><a href="https://www.facebook.com/"><svg></svg></a></li></ul></div>';
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(shopPage({ body })))).toHaveLength(2);
  });
});

const DISCLAIMERS = [
  '<p><span style="color:#999">This site is not a part of the <a href="https://www.facebook.com/">Facebook</a> website or Facebook Inc.</span></p>',
  '<small>This site is not a part of the <a href="https://www.facebook.com/">Facebook</a> website or Facebook Inc.</small>',
  '<div class="disclaimer"><p><em>FACEBOOK is a trademark of <a href="https://www.facebook.com/">FACEBOOK, Inc.</a></em></p></div>',
];

describe('review 7: SEO-SOCIAL-002 on the contact page reads prose too', () => {
  it.each(DISCLAIMERS)('raises nothing for a contact-page footer disclaimer %s', (footer) => {
    const contacts = siteContext({
      pages: [
        { path: '/', html: PLAIN },
        { path: '/contacts', html: shopPage({ body: '<h1>Контакти</h1>', footer }), depth: 1 },
      ],
    });
    expect(runSeoRule('SEO-SOCIAL-002', contacts)).toEqual([]);
  });

  it.each(DISCLAIMERS)('raises nothing for a contact-page body disclaimer %s', (body) => {
    const contacts = siteContext({
      pages: [
        { path: '/', html: PLAIN },
        { path: '/contacts', html: shopPage({ body: `<h1>Контакти</h1>${body}` }), depth: 1 },
      ],
    });
    expect(runSeoRule('SEO-SOCIAL-002', contacts)).toEqual([]);
  });
});

describe('review 7: a header or footer nested in content is not chrome', () => {
  it('does not take a quote footer for the site footer', () => {
    const body =
      '<blockquote class="blockquote"><p>Найкращі букети в місті, рекомендую всім друзям!</p><footer class="blockquote-footer"><a href="https://instagram.com/olena.k">@olena.k</a></footer></blockquote>';
    expect(businessSignalsOf(threePages('/vidhuky', body)).socialProfiles.status).not.toBe('found');
  });

  it('does not take a section header for the site header', () => {
    const body =
      '<section><header><h2>Гість</h2><a href="https://instagram.com/guest.x">@guest.x</a></header></section>';
    expect(businessSignalsOf(threePages('/blog/x', body)).socialProfiles.status).not.toBe('found');
  });

  it('raises no SEO-SOCIAL-002 for an article footer link', () => {
    const body =
      '<article><p>Текст статті про весняні букети.</p><footer><a href="https://www.facebook.com/">Facebook</a></footer></article>';
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(shopPage({ body })))).toEqual([]);
  });

  it('still reads the real page footer', () => {
    const page = shopPage({ footer: '<a href="https://www.facebook.com/wix">Facebook</a>' });
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(page))).toHaveLength(1);
  });
});

describe('review 7: disclaimer variants in a footer', () => {
  it.each([
    '<p>This site is not a part of the <u><a href="https://www.facebook.com/">Facebook</a></u> website or Facebook Inc.</p>',
    '<p><span>This site is not a part of the</span> <a href="https://www.facebook.com/">Facebook</a> <span>website or Facebook Inc.</span></p>',
    '<p>This site is not a part of the <a href="https://www.facebook.com/"><img alt="Facebook"></a> website.</p>',
  ])('raises nothing for %s', (footer) => {
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(shopPage({ footer })))).toEqual([]);
  });
});
