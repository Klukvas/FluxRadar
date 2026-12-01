// Review 9: people and partner blocks. Builders wrap their headings, so a team
// section's title is read from inside the preceding wrapper; a card's person
// name marks the card; and a detector mistake in the chrome ends as "not
// checked", never as a confident "not found".

import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import type { BusinessSignals } from './types.js';

const UNATTRIBUTED = { status: 'not-checked', reason: 'unattributed-links' } as const;
const PLAIN = shopPage({});
const SOC =
  '<div class="social"><a href="https://instagram.com/shop"><svg></svg></a><a href="https://facebook.com/shop"><svg></svg></a></div>';

function profileUrls(signals: BusinessSignals): readonly string[] {
  return signals.socialProfiles.status === 'found'
    ? signals.socialProfiles.items.map((item) => item.url)
    : [];
}

function threePages(home: string, other = PLAIN, path = '/about') {
  return siteContext({
    pages: [
      { path: '/', html: home },
      { path, html: other, depth: 1 },
      { path: '/price', html: PLAIN, depth: 1 },
    ],
  });
}

/** Three pages with the same footer, as a real site serves. */
function footerSite(footer: string) {
  const page = shopPage({ footer });
  return siteContext({
    pages: ['/', '/a', '/b'].map((path, index) => ({
      path,
      html: page,
      depth: index === 0 ? 0 : 1,
    })),
  });
}

describe('a footer column heading never gives a confident "not found"', () => {
  it.each([
    `<div class="col"><h4>Майстерня краси «Лілія»</h4><p>Київ, вул. Хрещатик, 1</p>${SOC}</div>`,
    `<h4>Клієнтам</h4><ul><li>Доставка</li></ul>${SOC}`,
    `<h3>Guest House Karpaty</h3>${SOC}`,
    `<h4>Steam Clean Pros</h4><p>Cleaning since 2010</p>${SOC}`,
    `<h4>Express Flowers</h4>${SOC}`,
    `<h4>Authorized Bosch dealer</h4>${SOC}`,
    `<h4>Your trusted locksmith</h4>${SOC}`,
    `<h4>Про бренд</h4><p>x</p>${SOC}`,
  ])('finds the footer icons under %s', (footer) => {
    expect(businessSignalsOf(footerSite(footer)).socialProfiles.status).toBe('found');
  });

  it('says "not checked" rather than "not found" when a class misleads the detector', () => {
    const footer = `<div class="footer__inner team-theme">${SOC}</div>`;
    expect(businessSignalsOf(footerSite(footer)).socialProfiles).toEqual(UNATTRIBUTED);
  });

  it('keeps a header branding block whose site name contains "Team"', () => {
    const header = `<div class="branding"><h1 class="site-title">Team Fitness</h1><p>gym</p>${SOC}</div>`;
    const page = shopPage({ header });
    const ctx = siteContext({
      pages: ['/', '/a', '/b'].map((path, index) => ({
        path,
        html: page,
        depth: index === 0 ? 0 : 1,
      })),
    });
    expect(businessSignalsOf(ctx).socialProfiles.status).toBe('found');
  });

  it.each(['<h4>Наша команда</h4>', '<h4>Наші партнери</h4>', '<h4>Відгуки клієнтів</h4>'])(
    'still does not count the icons under %s',
    (heading) => {
      expect(businessSignalsOf(footerSite(`${heading}${SOC}`)).socialProfiles.status).not.toBe(
        'found',
      );
    },
  );

  it('says "not checked" for a partner icon under a footer-title div', () => {
    const footer =
      '<div class="footer-col"><div class="footer-title">Наші партнери</div><a href="https://instagram.com/partner.x"><svg></svg></a></div>';
    expect(businessSignalsOf(footerSite(footer)).socialProfiles).toEqual(UNATTRIBUTED);
  });
});

const TILDA_SECTION_TITLE =
  '<div class="t-section__container t-container"><div class="t-col t-col_12"><div class="t-section__title t-title t-title_xs">Наша команда</div></div></div>';
const TILDA_CARD = (name: string, links: string) =>
  `<div class="t527__col t-col t-col_4"><div class="t527__itemwrapper"><div class="t527__wrappercenter"><div class="t-name t-name_xl">${name}</div><div class="t-descr">Флорист</div><div class="t-text">Працює з нами з 2019 року.</div>${links}</div></div></div>`;
const TILDA_ICONS = (hrefs: readonly string[]) =>
  `<div class="t-sociallinks"><ul class="t-sociallinks__wrapper">${hrefs
    .map((href) => `<li class="t-sociallinks__item"><a href="${href}"><svg></svg></a></li>`)
    .join('')}</ul></div>`;
const TILDA_TEAM = `<div class="t-rec"><div class="t527">${TILDA_SECTION_TITLE}<div class="t-container">${TILDA_CARD(
  'Олег',
  TILDA_ICONS(['https://instagram.com/oleg.personal']),
)}${TILDA_CARD('Олена', '')}</div></div></div>`;

function tildaPage(content: string): string {
  return `<!doctype html><html lang="uk"><head><title>Квіти</title></head><body><div class="t-rec"><h1>Квіти Києва</h1><p>Свіжі букети з доставкою по місту щодня, композиції під подію і подарунки для близьких.</p></div>${content}</body></html>`;
}

const ELEMENTOR_HEADING = (text: string, tag = 'h2') =>
  `<div class="elementor-widget elementor-widget-heading"><div class="elementor-widget-container"><${tag} class="elementor-heading-title">${text}</${tag}></div></div>`;
const ELEMENTOR_ICONS = (hrefs: readonly string[]) =>
  `<div class="elementor-widget elementor-widget-social-icons"><div class="elementor-widget-container"><div class="elementor-social-icons-wrapper elementor-grid">${hrefs
    .map(
      (href) =>
        `<span class="elementor-grid-item"><a class="elementor-icon elementor-social-icon" href="${href}"><i></i></a></span>`,
    )
    .join('')}</div></div></div>`;
/** Elementor's real nesting: section > container > column > widget-wrap > widget. */
const ELEMENTOR_SECTION = (widgets: string) =>
  `<section class="elementor-section elementor-top-section"><div class="elementor-container"><div class="elementor-column elementor-col-100"><div class="elementor-widget-wrap">${widgets}</div></div></div></section>`;
const ELEMENTOR_CARD = (name: string, hrefs: readonly string[]) =>
  `<div class="elementor-widget elementor-widget-image"><div class="elementor-widget-container"><img src="/photo.jpg"></div></div>${ELEMENTOR_HEADING(name, 'h3')}<div class="elementor-widget elementor-widget-text-editor"><div class="elementor-widget-container"><p>Працює з нами з 2019 року.</p></div></div>${ELEMENTOR_ICONS(hrefs)}`;
/** A heading section, then a separate section with one person's card: the heading is six levels away. */
const ELEMENTOR_TEAM = `${ELEMENTOR_SECTION(ELEMENTOR_HEADING('Наша команда'))}${ELEMENTOR_SECTION(
  ELEMENTOR_CARD('Олена, флорист', ['https://instagram.com/olena.personal']),
)}`;

describe('a person or partner builder widget is not the business profile', () => {
  it('does not list a Tilda T527 team card', () => {
    expect(businessSignalsOf(threePages(tildaPage(TILDA_TEAM))).socialProfiles.status).not.toBe(
      'found',
    );
  });

  it('lists only the business Tilda footer beside a team card', () => {
    const footer = `<div class="t-rec t-footer">${TILDA_ICONS([
      'https://instagram.com/flowers.kyiv',
      'https://facebook.com/flowers.kyiv',
    ])}</div>`;
    const page = tildaPage(`${TILDA_TEAM}${footer}`);
    const other = tildaPage(footer);
    expect(profileUrls(businessSignalsOf(threePages(page, other)))).toEqual([
      'https://instagram.com/flowers.kyiv',
      'https://facebook.com/flowers.kyiv',
    ]);
  });

  it('treats a lone Tilda card with a person name as a person card', () => {
    const card = `<div class="t-rec">${TILDA_CARD('Олег Петренко', TILDA_ICONS(['https://instagram.com/oleg.p']))}</div>`;
    expect(businessSignalsOf(threePages(tildaPage(card))).socialProfiles).toEqual(UNATTRIBUTED);
  });

  it('does not list an Elementor team column', () => {
    const page = shopPage({ body: ELEMENTOR_TEAM });
    expect(businessSignalsOf(threePages(page)).socialProfiles.status).not.toBe('found');
  });

  it('lists only the business footer profile beside an Elementor team column', () => {
    const page = shopPage({
      body: ELEMENTOR_TEAM,
      footer: '<a href="https://instagram.com/flowers.kyiv">Instagram</a>',
    });
    expect(profileUrls(businessSignalsOf(threePages(page)))).toEqual([
      'https://instagram.com/flowers.kyiv',
    ]);
  });

  it('does not list an Elementor partner widget', () => {
    const body = `${ELEMENTOR_HEADING('Наш партнер')}${ELEMENTOR_ICONS([
      'https://instagram.com/partner.studio',
      'https://facebook.com/partner.studio',
    ])}`;
    expect(businessSignalsOf(threePages(shopPage({ body }))).socialProfiles.status).not.toBe(
      'found',
    );
  });

  it('does not list a Wix team member', () => {
    const body =
      '<section><div><h2>Наша команда</h2></div><div><div><p>Олена</p><div data-testid="linkBar"><a href="https://instagram.com/olena.p"><img alt="Instagram"></a></div></div></div></section>';
    expect(businessSignalsOf(threePages(shopPage({ body }))).socialProfiles.status).not.toBe(
      'found',
    );
  });

  it('does not trust a widget on a network the chrome links to another profile', () => {
    const page = shopPage({
      body: ELEMENTOR_ICONS(['https://instagram.com/someone.else']),
      footer: '<a href="https://instagram.com/flowers.kyiv">Instagram</a>',
    });
    const signals = businessSignalsOf(threePages(page));
    expect(profileUrls(signals)).toEqual(['https://instagram.com/flowers.kyiv']);
  });
});

describe('the contact page reads sentences and person cards', () => {
  it('does not count a delivery partner named in a sentence', () => {
    const contacts = shopPage({
      body: '<h1>Контакти</h1><p>Доставку виконує наш партнер <a href="https://instagram.com/delivery.co">Delivery Co</a>.</p>',
    });
    expect(businessSignalsOf(threePages(PLAIN, contacts, '/contacts')).socialProfiles).toEqual(
      UNATTRIBUTED,
    );
  });

  it('does not count a manager card', () => {
    const contacts = shopPage({
      body: '<h1>Контакти</h1><div class="card"><h3>Менеджер Олена</h3><a href="https://instagram.com/olena.manager"><svg></svg></a></div>',
    });
    expect(businessSignalsOf(threePages(PLAIN, contacts, '/contacts')).socialProfiles).toEqual(
      UNATTRIBUTED,
    );
  });
});

describe('the repeat rule reads widget titles', () => {
  it('does not count a sidebar "Рекомендуємо" widget repeated on three pages', () => {
    const page = shopPage({
      body: '<aside><div class="widget"><div class="widget-title">Рекомендуємо</div><a href="https://instagram.com/friend.shop"><img src="/f.png"></a></div></aside>',
    });
    const ctx = siteContext({
      pages: [
        { path: '/', html: PLAIN },
        { path: '/a', html: page, depth: 1 },
        { path: '/b', html: page, depth: 1 },
        { path: '/c', html: page, depth: 1 },
        { path: '/d', html: PLAIN, depth: 1 },
      ],
    });
    expect(businessSignalsOf(ctx).socialProfiles.status).not.toBe('found');
  });
});

describe('Telegram links', () => {
  it('does not make profiles doubtful with a support chat that is already a chat', () => {
    const signals = businessSignalsOf(
      homeContext(
        shopPage({ body: '<p><a href="https://t.me/shop_support">Написати нам</a></p>' }),
      ),
    );
    expect(signals.messengers.status).toBe('found');
    expect(signals.socialProfiles).toEqual({ status: 'not-found' });
  });

  it("does not take a team member's Telegram for the business chat", () => {
    const body =
      '<h2>Наша команда</h2><div class="card"><h3>Олег</h3><a href="https://t.me/oleg_personal">Telegram</a></div>';
    expect(businessSignalsOf(homeContext(shopPage({ body }))).messengers).toEqual(UNATTRIBUTED);
  });
});
