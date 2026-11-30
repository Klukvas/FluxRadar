// Review 11: three invariants, each pinned by the reviewer's inputs.
//   A — a guess from a heading never ends in a confident "not found".
//   B — a heading climb that runs out of levels does not vouch for a link.
//   C — a header or footer wrapper is a whole class token, never a
//       component's own `card-footer` or `slide-header`.

import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import { isPersonHeading } from './person-words.js';
import type { BusinessSignals } from './types.js';

const PLAIN = shopPage({});

function profileUrls(signals: BusinessSignals): readonly string[] {
  return signals.socialProfiles.status === 'found'
    ? signals.socialProfiles.items.map((item) => item.url)
    : [];
}

function fourPages(home: string, others: string = PLAIN) {
  return siteContext({
    pages: [
      { path: '/', html: home },
      { path: '/about', html: others, depth: 1 },
      { path: '/price', html: others === PLAIN ? PLAIN : others, depth: 1 },
      { path: '/delivery', html: others === PLAIN ? PLAIN : others, depth: 1 },
    ],
  });
}

const EL_HEADING = (text: string) =>
  `<div class="elementor-widget elementor-widget-heading"><div class="elementor-widget-container"><h2 class="elementor-heading-title">${text}</h2></div></div>`;
const EL_ICONS = (hrefs: readonly string[]) =>
  `<div class="elementor-widget elementor-widget-social-icons"><div class="elementor-widget-container"><div class="elementor-social-icons-wrapper elementor-grid">${hrefs
    .map(
      (href) =>
        `<span class="elementor-grid-item"><a class="elementor-icon elementor-social-icon" href="${href}"><i></i></a></span>`,
    )
    .join('')}</div></div></div>`;
const EL_SECTION = (widgets: string, inner = false) =>
  `<section class="elementor-section ${inner ? 'elementor-inner-section' : 'elementor-top-section'}"><div class="elementor-container"><div class="elementor-column"><div class="elementor-widget-wrap">${widgets}</div></div></div></section>`;
const OWN_ICONS = [
  'https://instagram.com/shop',
  'https://facebook.com/shop',
  'https://tiktok.com/@shop',
];

describe('A: a heading guess never gives "not found"', () => {
  it('finds a WordPress social block under «Слідкуйте за нами» after a reviews group', () => {
    const body =
      '<div class="wp-block-group"><h2 class="wp-block-heading">Відгуки</h2><p>Олена: чудово</p></div><div class="wp-block-group"><h2 class="wp-block-heading">Слідкуйте за нами</h2><ul class="wp-block-social-links"><li class="wp-social-link"><a href="https://instagram.com/shop"><svg></svg><span class="screen-reader-text">Instagram</span></a></li></ul></div>';
    expect(profileUrls(businessSignalsOf(fourPages(shopPage({ body }))))).toEqual([
      'https://instagram.com/shop',
    ]);
  });

  it.each(['Відгуки', 'Наша команда', 'Наші партнери'])(
    'finds an Elementor «Контакти» widget after a «%s» section',
    (heading) => {
      const neutral = EL_SECTION('<div class="elementor-widget"><p>Про нас</p></div>');
      for (const between of ['', `${neutral}${neutral}`]) {
        const body = `${EL_SECTION(EL_HEADING(heading))}${between}${EL_SECTION(
          `${EL_HEADING('Контакти')}${EL_ICONS(OWN_ICONS)}`,
        )}`;
        expect(businessSignalsOf(fourPages(shopPage({ body }))).socialProfiles.status).toBe(
          'found',
        );
      }
    },
  );

  it('never gives "not found" for a Tilda icon below a reviews section', () => {
    const body =
      '<div class="t-rec"><div class="t-section__title t-title">Відгуки</div><p>Олена: чудово</p></div><div class="t-rec"><div class="t-sociallinks"><ul class="t-sociallinks__wrapper"><li><a href="https://instagram.com/shop"><svg></svg></a></li></ul></div></div>';
    expect(businessSignalsOf(fourPages(shopPage({ body }))).socialProfiles.status).not.toBe(
      'not-found',
    );
  });

  it.each([
    'Барбершоп Олег',
    'The Stylist Salon',
    'Колектив',
    'Our Teachers Academy',
    'Our Offers',
    'Our Flowers & Planters',
  ])('never gives "not found" for one own icon under «%s»', (title) => {
    const icon = '<a href="https://instagram.com/shop"><svg></svg></a>';
    const asBody = `<h2>${title}</h2><div class="social">${icon}</div>`;
    const asTilda = `<div class="t-rec"><div class="t-name t-name_md">${title}</div><div class="t-sociallinks"><ul><li>${icon}</li></ul></div></div>`;
    for (const body of [asBody, asTilda]) {
      expect(businessSignalsOf(fourPages(shopPage({ body }))).socialProfiles.status).not.toBe(
        'not-found',
      );
    }
  });

  it('leaves a footer column «Бренди» over its own icons as "not checked", never "not found"', () => {
    const footer =
      '<div class="col"><h4>Бренди</h4><ul><li>Bosch</li></ul><div class="soc"><a href="https://instagram.com/shop"><svg></svg></a><a href="https://facebook.com/shop"><svg></svg></a></div></div>';
    const page = shopPage({ footer });
    expect(businessSignalsOf(fourPages(page, page)).socialProfiles.status).not.toBe('not-found');
  });
});

describe('B: an exhausted heading climb does not vouch for a link', () => {
  const card = EL_ICONS(['https://instagram.com/oleg_barber']);

  it.each(['Наша команда', 'Наш партнер', 'Відгуки', 'Our Team'])(
    'does not list an inner-section card after «%s», on one page and on four',
    (heading) => {
      const body = `${EL_SECTION(EL_HEADING(heading))}${EL_SECTION(EL_SECTION(card, true))}`;
      const page = shopPage({ body });
      for (const ctx of [homeContext(page), fourPages(page, page)]) {
        expect(profileUrls(businessSignalsOf(ctx))).not.toContain(
          'https://instagram.com/oleg_barber',
        );
      }
    },
  );

  it('does not list a card in old Elementor markup deeper than the climb', () => {
    const old = (widgets: string, inner = false) =>
      `<section class="elementor-section ${inner ? 'elementor-inner-section' : 'elementor-top-section'}"><div class="elementor-container"><div class="elementor-row"><div class="elementor-column"><div class="elementor-column-wrap"><div class="elementor-widget-wrap">${widgets}</div></div></div></div></div></section>`;
    const body = `${old(EL_HEADING('Наша команда'))}${old(old(card, true))}`;
    const signals = businessSignalsOf(homeContext(shopPage({ body })));
    expect(profileUrls(signals)).not.toContain('https://instagram.com/oleg_barber');
    expect(signals.socialProfiles.status).not.toBe('found');
  });
});

const TEAM_CARDS = (heading: string, part = 'card-footer') =>
  `<div class="container"><h2>${heading}</h2><div class="row"><div class="card"><div class="card-body"><h5 class="card-title">Олег</h5></div><div class="${part}"><a href="https://instagram.com/oleg_barber"><i></i></a><a href="https://facebook.com/oleg.barber"><i></i></a></div></div><div class="card"><div class="card-body"><h5 class="card-title">Анна</h5></div><div class="${part}"><a href="https://instagram.com/anna_style"><i></i></a></div></div></div></div>`;

describe('C: a component part is not the page header or footer', () => {
  const people = [
    'https://instagram.com/oleg_barber',
    'https://facebook.com/oleg.barber',
    'https://instagram.com/anna_style',
  ];
  const teamSite = (block: string, footer = '') => {
    const team = shopPage({ body: block, footer });
    const plain = shopPage({ footer });
    return siteContext({
      pages: [
        { path: '/', html: team },
        { path: '/about', html: team, depth: 1 },
        { path: '/price', html: plain, depth: 1 },
        { path: '/delivery', html: plain, depth: 1 },
      ],
    });
  };

  it.each([
    ['Наша команда', 'card-footer'],
    ['Our Team', 'card-footer'],
    ['Відгуки', 'card-footer'],
    ['Наша команда', 'card-header'],
  ])('does not list team cards under «%s» in .%s', (heading, part) => {
    const urls = profileUrls(businessSignalsOf(teamSite(TEAM_CARDS(heading, part))));
    expect(urls.filter((url) => people.includes(url))).toEqual([]);
  });

  it('does not list a reviewer icon in a sitewide slider .slide-header', () => {
    const slider =
      '<h2>Відгуки</h2><div class="slider"><div class="slide"><div class="slide-header"><a href="https://instagram.com/reviewer"><i></i></a></div><p>Чудово!</p></div></div>';
    const page = shopPage({ body: slider });
    expect(profileUrls(businessSignalsOf(fourPages(page, page)))).toEqual([]);
  });

  it('lists only the owner footer beside the team cards', () => {
    const footer = '<a href="https://instagram.com/flowers.kyiv">Instagram</a>';
    expect(profileUrls(businessSignalsOf(teamSite(TEAM_CARDS('Наша команда'), footer)))).toEqual([
      'https://instagram.com/flowers.kyiv',
    ]);
  });

  it.each(['class="Footer"', 'class="pageFooter"', 'id="colophon"', 'class="site-footer"'])(
    'still finds owner icons in a div footer with %s',
    (attribute) => {
      const html = `<!doctype html><html lang="uk"><head><title>Shop</title></head><body><main><h1>Квіти</h1><p>Свіжі букети з доставкою по місту щодня, композиції під подію і подарунки для близьких людей.</p></main><h2>Відгуки</h2><p>Чудово!</p><div ${attribute}><div class="social"><a href="https://instagram.com/shop"><svg></svg></a><a href="https://facebook.com/shop"><svg></svg></a></div></div></body></html>`;
      expect(profileUrls(businessSignalsOf(fourPages(html, html)))).toEqual([
        'https://instagram.com/shop',
        'https://facebook.com/shop',
      ]);
    },
  );
});

describe('person words are bounded', () => {
  it.each([
    'Our Offers',
    'Our Flowers',
    'Our Burgers',
    'Our Numbers',
    'Our Careers',
    'Our Centers',
    'Our Newsletters',
    'The Others',
    'Brands we carry',
    'Для клієнтів',
    'Барбершоп',
    'Стилістика',
  ])('«%s» is not a people heading', (heading) => {
    expect(isPersonHeading(heading)).toBe(false);
  });

  it.each(['Our Barbers', 'Meet the Stylists', 'Наші барбери', 'Наші стилісти', 'Наші клієнти'])(
    '«%s» is a people heading',
    (heading) => {
      expect(isPersonHeading(heading)).toBe(true);
    },
  );
});

describe('a labelled contact line is a chat, a sentence is not', () => {
  it.each([
    '<p>WhatsApp: <a href="https://wa.me/380671234567">+380 67 123 45 67</a></p>',
    '<p>Telegram: <a href="https://t.me/shop_ua">@shop_ua</a></p>',
  ])('%s is the business chat', (body) => {
    expect(businessSignalsOf(homeContext(shopPage({ body }))).messengers.status).toBe('found');
  });

  it('holds back a chat link in a sales sentence', () => {
    const body =
      '<p>Замовляйте через WhatsApp — <a href="https://wa.me/380671234567">пишіть нам</a>, відповімо за 5 хвилин.</p>';
    expect(businessSignalsOf(homeContext(shopPage({ body }))).messengers).toEqual({
      status: 'not-checked',
      reason: 'unattributed-links',
    });
  });
});
