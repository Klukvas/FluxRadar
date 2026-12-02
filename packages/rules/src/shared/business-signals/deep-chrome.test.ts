// Review 12: deep page chrome and div footers. The page's own footer is
// proven by the landmark reader, so a long wrapper chain under it is not a
// doubt; a body chat button whose heading climb ran out is. Tilda and theme
// div footers bound the heading climb like a <footer>.

import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { runSeoRule, siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import type { BusinessSignals } from './types.js';

const FILLER =
  '<main><h1>Квіти</h1><p>Свіжі букети з доставкою по місту щодня, композиції під подію і подарунки для близьких людей.</p></main>';

function profileUrls(signals: BusinessSignals): readonly string[] {
  return signals.socialProfiles.status === 'found'
    ? signals.socialProfiles.items.map((item) => item.url)
    : [];
}

function nest(depth: number, inner: string, className = 'comp'): string {
  return Array.from({ length: depth }).reduce<string>(
    (html, _unused, index) => `<div class="${className}-${index}">${html}</div>`,
    inner,
  );
}

function page(body: string): string {
  return `<!doctype html><html lang="uk"><head><title>Shop</title></head><body>${FILLER}${body}</body></html>`;
}

function samePages(html: string, count = 3) {
  return siteContext({
    pages: Array.from({ length: count }, (_unused, index) => ({
      path: index === 0 ? '/' : `/p${index}`,
      html,
      depth: index === 0 ? 0 : 1,
    })),
  });
}

describe('a body chat button under a team heading the climb cannot reach', () => {
  it('does not list a WhatsApp button 18 wrappers below «Наша команда»', () => {
    const body = `<section><h2>Наша команда</h2>${nest(18, '<a href="https://wa.me/380501112233"><svg></svg></a>', 'level')}</section>`;
    expect(businessSignalsOf(homeContext(shopPage({ body }))).messengers.status).not.toBe('found');
  });
});

const WIX_BAR = (href: string) =>
  `<div data-testid="linkBar"><ul aria-label="Social Bar"><li data-testid="linkBarItem"><a href="${href}"><img alt="Instagram"></a></li></ul></div>`;

describe('deep wrappers inside the page footer', () => {
  it.each([13, 20])('finds a Wix social bar %i wrappers deep in the footer', (depth) => {
    const html = page(
      `<footer id="SITE_FOOTER">${nest(depth, WIX_BAR('https://instagram.com/flowers.kyiv'))}</footer>`,
    );
    expect(profileUrls(businessSignalsOf(homeContext(html)))).toEqual([
      'https://instagram.com/flowers.kyiv',
    ]);
  });

  it.each([14, 18])('finds a Dawn social list %i wrappers deep in the footer', (depth) => {
    const list =
      '<ul class="list-social list-unstyled" role="list"><li class="list-social__item"><a href="https://instagram.com/flowers.kyiv" class="link list-social__link"><svg></svg><span class="visually-hidden">Instagram</span></a></li></ul>';
    const html = page(`<footer class="footer">${nest(depth, list, 'footer__wrap')}</footer>`);
    expect(profileUrls(businessSignalsOf(homeContext(html)))).toEqual([
      'https://instagram.com/flowers.kyiv',
    ]);
  });

  it('still raises SEO-SOCIAL-002 on a Wix placeholder 20 wrappers deep', () => {
    const html = page(
      `<footer id="SITE_FOOTER">${nest(20, WIX_BAR('https://www.facebook.com/wix'))}</footer>`,
    );
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(html))).toHaveLength(1);
  });
});

describe('div footers bound the heading climb', () => {
  const icons =
    '<div class="social"><a href="https://instagram.com/shop"><svg></svg></a><a href="https://facebook.com/shop"><svg></svg></a></div>';
  const reviews = '<h2>Відгуки</h2><div class="slider"><p>Чудово!</p></div>';

  it.each([
    `<div id="t-footer" class="t-records">${icons}</div>`,
    `<div class="footer-area">${icons}</div>`,
    `<div class="footer-section">${icons}</div>`,
  ])('finds the icons in %s after a reviews section', (footer) => {
    expect(profileUrls(businessSignalsOf(samePages(page(`${reviews}${footer}`))))).toEqual([
      'https://instagram.com/shop',
      'https://facebook.com/shop',
    ]);
  });
});
