// Review 10: headings over a link. Elementor's real nesting puts a section's
// heading six levels away; a div footer bounds the climb like a <footer>; in
// the chrome only the link's own column heading counts; a Tilda `.t-name` is a
// person only when it reads as a name; and the people vocabulary is wider.

import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import type { BusinessSignals } from './types.js';

const UNATTRIBUTED = { status: 'not-checked', reason: 'unattributed-links' } as const;
const PLAIN = shopPage({});

function profileUrls(signals: BusinessSignals): readonly string[] {
  return signals.socialProfiles.status === 'found'
    ? signals.socialProfiles.items.map((item) => item.url)
    : [];
}

function threePages(home: string) {
  return siteContext({
    pages: [
      { path: '/', html: home },
      { path: '/about', html: PLAIN, depth: 1 },
      { path: '/price', html: PLAIN, depth: 1 },
    ],
  });
}

const HEADING = (text: string, tag = 'h2') =>
  `<div class="elementor-element elementor-widget elementor-widget-heading"><div class="elementor-widget-container"><${tag} class="elementor-heading-title">${text}</${tag}></div></div>`;
const ICONS = (hrefs: readonly string[]) =>
  `<div class="elementor-element elementor-widget elementor-widget-social-icons"><div class="elementor-widget-container"><div class="elementor-social-icons-wrapper elementor-grid">${hrefs
    .map(
      (href) =>
        `<span class="elementor-grid-item"><a class="elementor-icon elementor-social-icon" href="${href}"><i></i></a></span>`,
    )
    .join('')}</div></div></div>`;
const SECTION = (widgets: string, inner = false) =>
  `<section class="elementor-section ${inner ? 'elementor-inner-section' : 'elementor-top-section'}"><div class="elementor-container"><div class="elementor-column"><div class="elementor-widget-wrap">${widgets}</div></div></div></section>`;
const CARD = (name: string, hrefs: readonly string[]) =>
  `<div class="elementor-element elementor-widget elementor-widget-image"><div class="elementor-widget-container"><img src="/p.jpg"></div></div>${HEADING(name, 'h3')}<div class="elementor-element elementor-widget elementor-widget-text-editor"><div class="elementor-widget-container"><p>Барбер з 2015 року.</p></div></div>${ICONS(hrefs)}`;

describe('Elementor real nesting', () => {
  it.each(['Наша команда', 'Наш партнер', 'Відгуки', 'Our Team'])(
    'does not list a card in the section after «%s»',
    (heading) => {
      const body = `${SECTION(HEADING(heading))}${SECTION(CARD('Олег', ['https://instagram.com/oleg_barber']))}`;
      expect(businessSignalsOf(threePages(shopPage({ body }))).socialProfiles.status).not.toBe(
        'found',
      );
    },
  );

  it('does not list a card in an inner section under the same top section', () => {
    const body = SECTION(
      `${HEADING('Наша команда')}${SECTION(CARD('Олег', ['https://instagram.com/oleg_barber']), true)}`,
    );
    expect(businessSignalsOf(threePages(shopPage({ body }))).socialProfiles.status).not.toBe(
      'found',
    );
  });

  it('lists only the business footer beside a partner card', () => {
    const page = shopPage({
      body: `${SECTION(HEADING('Наш партнер'))}${SECTION(CARD('Studio X', ['https://facebook.com/partner.x']))}`,
      footer: '<a href="https://instagram.com/flowers.kyiv">Instagram</a>',
    });
    expect(profileUrls(businessSignalsOf(threePages(page)))).toEqual([
      'https://instagram.com/flowers.kyiv',
    ]);
  });

  it('reads a heading whose inline SVG makes its source long', () => {
    const svg = `<svg viewBox="0 0 10 10">${'<path d="M0 0L10 10"></path>'.repeat(80)}</svg>`;
    const body = `${SECTION(HEADING(`${svg}Наша команда`))}${SECTION(CARD('Олег', ['https://instagram.com/oleg_barber']))}`;
    expect(businessSignalsOf(threePages(shopPage({ body }))).socialProfiles.status).not.toBe(
      'found',
    );
  });
});

/** A page with no <footer> element: its footer is a div. */
function divFooterPage(before: string): string {
  return `<!doctype html><html lang="uk"><head><title>Shop</title></head><body><main><h1>Квіти</h1><p>Свіжі букети з доставкою по місту щодня, композиції під подію і подарунки для близьких людей.</p></main>${before}<div class="footer"><div class="social"><a href="https://instagram.com/shop"><svg></svg></a><a href="https://facebook.com/shop"><svg></svg></a></div></div></body></html>`;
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

describe('a heading before a div footer', () => {
  it('finds the footer icons after a reviews slider', () => {
    const page = divFooterPage('<h2>Відгуки</h2><div class="slider"><p>Чудово!</p></div>');
    expect(profileUrls(businessSignalsOf(samePages(page)))).toEqual([
      'https://instagram.com/shop',
      'https://facebook.com/shop',
    ]);
  });

  it('finds the footer icons after a partners section on three pages', () => {
    const page = divFooterPage(
      '<section class="partners"><h2>Наші партнери</h2><p>Partner logos</p></section>',
    );
    expect(businessSignalsOf(samePages(page)).socialProfiles.status).toBe('found');
  });

  it('never gives "not found" on a one-page landing with a partners section', () => {
    const page = divFooterPage(
      '<section class="partners"><h2>Наші партнери</h2><p>Partner logos</p></section>',
    );
    expect(businessSignalsOf(homeContext(page)).socialProfiles.status).not.toBe('not-found');
  });

  it('turns a heading-only people match on repeated icons into "not checked"', () => {
    const html = `<!doctype html><html lang="uk"><head><title>Shop</title></head><body><main><h1>Квіти</h1><p>Свіжі букети з доставкою по місту щодня, композиції під подію і подарунки для близьких людей.</p></main><h2>Наші партнери</h2><div class="icons"><a href="https://instagram.com/shop"><svg></svg></a><a href="https://facebook.com/shop"><svg></svg></a></div></body></html>`;
    expect(businessSignalsOf(samePages(html)).socialProfiles).toEqual(UNATTRIBUTED);
  });
});

describe('a footer column heading next to the icons', () => {
  it.each([
    'Бренди',
    'Для клієнтів',
    'Клієнти',
    'Brands',
    'Reviews',
    'Recommended',
    'Our partners',
    'Майстер-класи',
  ])('finds the own icons beside a «%s» column', (heading) => {
    const footer = `<div class="col"><h4>${heading}</h4><ul><li>Пункт</li></ul></div><div class="col"><div class="social"><a href="https://instagram.com/shop"><svg></svg></a><a href="https://facebook.com/shop"><svg></svg></a></div></div>`;
    expect(businessSignalsOf(samePages(shopPage({ footer }))).socialProfiles.status).toBe('found');
  });
});

const TILDA_TITLE = (text: string) => `<div class="t554__title t-name t-name_md">${text}</div>`;
const TILDA_ICONS = (hrefs: readonly string[]) =>
  `<div class="t-sociallinks"><ul class="t-sociallinks__wrapper">${hrefs
    .map((href) => `<li class="t-sociallinks__item"><a href="${href}"><svg></svg></a></li>`)
    .join('')}</ul></div>`;

describe('a Tilda .t-name is a person only when it reads as a name', () => {
  it.each(['Контакти', 'Ми в соцмережах'])('a «%s» block title keeps the widget', (title) => {
    const body = `<div class="t-rec">${TILDA_TITLE(title)}${TILDA_ICONS([
      'https://instagram.com/shop',
      'https://t.me/shop_ua',
      'viber://chat?number=%2B380671234567',
    ])}</div>`;
    const signals = businessSignalsOf(homeContext(shopPage({ body })));
    expect(profileUrls(signals)).toEqual(['https://instagram.com/shop', 'https://t.me/shop_ua']);
    expect(signals.messengers.status).toBe('found');
  });

  it('a «Напишіть нам» title keeps the chat widget', () => {
    const body = `<div class="t-rec">${TILDA_TITLE('Напишіть нам')}${TILDA_ICONS([
      'https://wa.me/380671234567',
      'https://t.me/shop_ua',
    ])}</div>`;
    expect(businessSignalsOf(homeContext(shopPage({ body }))).messengers.status).toBe('found');
  });
});

describe('people vocabulary on a single-card widget', () => {
  it.each([
    'Meet our stylists',
    'Our Stylists',
    'The Team',
    'Team',
    'Meet the Barbers',
    'What people say',
    'Наш колектив',
    'Наші барбери',
    'Наші стилісти',
    'Наші викладачі',
    'Наш партнёр',
    'Наши партнёры',
  ])('does not list the card under «%s»', (heading) => {
    const body = `<h2>${heading}</h2>${ICONS(['https://instagram.com/person.x'])}`;
    expect(businessSignalsOf(threePages(shopPage({ body }))).socialProfiles.status).not.toBe(
      'found',
    );
  });

  it.each(['<p class="section-heading">Наша команда</p>', '<p><strong>Наша команда</strong></p>'])(
    'reads %s as a heading',
    (heading) => {
      const body = `${heading}${ICONS(['https://instagram.com/person.x'])}`;
      expect(businessSignalsOf(threePages(shopPage({ body }))).socialProfiles.status).not.toBe(
        'found',
      );
    },
  );
});

describe('the contact page with two profiles on one network', () => {
  const contactSite = (body: string) =>
    siteContext({
      pages: [
        { path: '/', html: PLAIN },
        { path: '/contacts', html: shopPage({ body: `<h1>Контакти</h1>${body}` }), depth: 1 },
      ],
    });
  const card = (name: string, links: string) =>
    `<div class="card"><h3>${name}</h3><p>${links}</p></div>`;

  it.each([
    `<h2>Наші барбери</h2>${card('Олег', '<a href="https://instagram.com/oleg">IG</a> <a href="https://facebook.com/oleg">FB</a>')}${card('Ігор', '<a href="https://instagram.com/igor">IG</a>')}`,
    `${card('Олег', '<a href="https://instagram.com/oleg">IG</a> <a href="https://facebook.com/oleg">FB</a>')}${card('Ігор', '<a href="https://instagram.com/igor">IG</a>')}`,
  ])('does not list facebook.com/oleg: %s', (body) => {
    expect(profileUrls(businessSignalsOf(contactSite(body)))).not.toContain(
      'https://facebook.com/oleg',
    );
  });
});
