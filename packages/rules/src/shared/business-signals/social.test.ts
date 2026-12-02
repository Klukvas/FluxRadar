import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { runSeoRule, siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import type { BusinessSignals } from './types.js';

/**
 * A profile link on the homepage that nothing attributes to the business: not
 * counted as the owner's, and not "not found" either (review 3).
 */
const UNATTRIBUTED = { status: 'not-checked', reason: 'unattributed-links' } as const;
/** Review 8: links under a review, team or partner block are excluded, so absence holds. */
const NOT_FOUND = { status: 'not-found' } as const;

function networks(signals: BusinessSignals): readonly string[] {
  return signals.socialProfiles.status === 'found'
    ? signals.socialProfiles.items.map((item) => item.network)
    : [];
}

function messengers(signals: BusinessSignals): readonly string[] {
  return signals.messengers.status === 'found'
    ? signals.messengers.items.map((item) => item.messenger)
    : [];
}

const MATRIX_FOOTER = `
  <ul class="social">
    <li><a href="https://www.facebook.com/sharer.php?u=https://fixture.test/">Поділитися</a></li>
    <li><a href="https://t.me/share/url?url=https://fixture.test/">Telegram</a></li>
    <li><a href="https://www.instagram.com/p/XYZ/">Наш пост</a></li>
    <li><a href="https://www.youtube.com/watch?v=abc123">Відео</a></li>
    <li><a href="viber://chat?number=%2B380671234567">Viber</a></li>
    <li><a href="https://wa.me/380671234567">WhatsApp</a></li>
    <li><a href="https://t.me/shop_bot">Бот</a></li>
    <li><a href="https://www.facebook.com/wix">Facebook</a></li>
    <li><a href="https://www.instagram.com/">Instagram</a></li>
    <li><a href="https://linktr.ee/x">Усі посилання</a></li>
  </ul>
  <p>Адреса: м. Київ, вул. Хрещатик, 1. Ми працюємо для вас і раді кожному замовленню, яке приходить через сайт.</p>
  <div class="credit">Розробка сайту — Studio X <a href="https://www.instagram.com/studiox/">Instagram студії</a></div>`;

const TWIN_FOOTER = `
  <a href="https://www.facebook.com/p/Shop-100012345678/">Facebook</a>
  <a href="https://www.instagram.com/shop/?hl=uk">Instagram</a>`;

const PLAIN = shopPage({});

describe('social profiles on one footer', () => {
  it('finds no own profile, but the chats, the hub, and two dead icons', () => {
    const ctx = homeContext(shopPage({ footer: MATRIX_FOOTER }));
    const signals = businessSignalsOf(ctx);

    expect(signals.socialProfiles).toEqual({ status: 'not-found' });
    expect(signals.socialHubs.map((hub) => hub.url)).toEqual(['https://linktr.ee/x']);
    expect(messengers(signals)).toEqual(['viber', 'whatsapp', 'telegram']);

    const findings = runSeoRule('SEO-SOCIAL-002', ctx);
    expect(findings.map((finding) => finding.normalizedParameter).sort()).toEqual([
      'facebook',
      'instagram',
    ]);
    expect(findings.every((finding) => !finding.normalizedParameter.includes('http'))).toBe(true);
    expect(findings.map((finding) => finding.evidenceExcerpt).join(' ')).toContain(
      'https://www.facebook.com/wix',
    );
  });

  it('excludes the developer studio Instagram from the owner profiles', () => {
    const ctx = homeContext(
      shopPage({
        footer:
          '<p>Адреса: м. Київ, вул. Хрещатик, 1.</p><div>Розробка сайту — Studio X <a href="https://www.instagram.com/studiox/">IG</a></div>',
      }),
    );
    expect(businessSignalsOf(ctx).socialProfiles).toEqual({ status: 'not-found' });
  });

  it('counts real profile addresses and raises no SEO-SOCIAL-002', () => {
    const ctx = homeContext(shopPage({ footer: TWIN_FOOTER }));
    expect(networks(businessSignalsOf(ctx))).toEqual(['facebook', 'instagram']);
    expect(runSeoRule('SEO-SOCIAL-002', ctx)).toEqual([]);
  });
});

describe('what counts as the site chrome', () => {
  it('does not treat a body link on a two-page crawl as chrome', () => {
    // Review: the "half the pages" threshold was 1 here, so every body link counted.
    const privacy = shopPage({
      body: '<p>Ми ділимося даними з <a href="https://www.facebook.com/">Facebook</a> лише за згодою.</p>',
    });
    const ctx = siteContext({
      pages: [
        { path: '/', html: PLAIN },
        { path: '/privacy', html: privacy, depth: 1 },
      ],
    });
    expect(runSeoRule('SEO-SOCIAL-002', ctx)).toEqual([]);
  });

  it('does not read a testimonial link as the owner profile, nor claim absence beside it', () => {
    const reviews = shopPage({
      body: '<div class="review"><p>«Найкращі букети в місті!»</p><a href="https://www.instagram.com/olena_client/">Олена</a></div>',
    });
    const ctx = siteContext({
      pages: [
        { path: '/', html: reviews },
        { path: '/reviews', html: reviews, depth: 1 },
      ],
    });
    expect(businessSignalsOf(ctx).socialProfiles).toEqual(NOT_FOUND);
  });

  it('never raises SEO-SOCIAL-002 from the repeat rule alone', () => {
    // Three pages repeat a bare facebook.com link in the body: chrome for the
    // facts block, but the scored rule needs evidence on the page itself.
    const body = shopPage({
      body: '<p>Нас можна знайти на <a href="https://www.facebook.com/">Facebook</a> теж.</p>',
    });
    const ctx = siteContext({
      pages: [
        { path: '/', html: body },
        { path: '/a', html: body, depth: 1 },
        { path: '/b', html: body, depth: 1 },
      ],
    });
    expect(runSeoRule('SEO-SOCIAL-002', ctx)).toEqual([]);
  });

  // Review 8: page bodies are not interpreted; only builder widgets count there.
  it('turns profile links introduced in plain homepage markup into "not checked"', () => {
    const home = shopPage({
      body:
        '<section><h2>Ми в соцмережах</h2><div><a href="https://www.instagram.com/lileya/">Instagram</a>' +
        '<a href="https://www.facebook.com/lileya">Facebook</a></div></section>',
    });
    const single = shopPage({
      body: '<p>Ми в <a href="https://www.tiktok.com/@lileya">TikTok</a>: щодня нові букети.</p>',
    });
    const pages = (homeHtml: string) =>
      siteContext({
        pages: [
          { path: '/', html: homeHtml },
          ...['/a', '/b', '/c', '/d'].map((path) => ({ path, html: PLAIN, depth: 1 })),
        ],
      });
    expect(businessSignalsOf(pages(home)).socialProfiles).toEqual(UNATTRIBUTED);
    expect(businessSignalsOf(pages(single)).socialProfiles).toEqual(UNATTRIBUTED);
  });
});

describe('developer credits', () => {
  it('keeps a studio header that advertises site development', () => {
    const page = shopPage({
      header:
        '<div class="top"><span>Розробка сайтів під ключ</span> <a href="https://www.instagram.com/webstudio/">Instagram</a></div>',
    });
    expect(networks(businessSignalsOf(homeContext(page)))).toEqual(['instagram']);
  });

  it('keeps the owner icons beside a sign-off that is not a credit', () => {
    const page = shopPage({
      footer:
        '<div>© 2025 Салон «Лілея». Створено з любов’ю у Києві ' +
        '<a href="https://www.instagram.com/lileya/">Instagram</a> <a href="https://www.facebook.com/lileya">Facebook</a></div>',
    });
    expect(networks(businessSignalsOf(homeContext(page)))).toEqual(['instagram', 'facebook']);
  });

  it('takes only the link right after a credit phrase as the credit', () => {
    // The link the phrase introduces is the studio's; a second link after it,
    // with that first link in between, is not part of the credit run.
    const page = shopPage({
      footer:
        '<div>Сайт розроблено Studio X ' +
        '<a href="https://www.instagram.com/studiox/">Instagram</a> <a href="https://www.facebook.com/lileya">Facebook</a></div>',
    });
    expect(networks(businessSignalsOf(homeContext(page)))).toEqual(['facebook']);
  });
});

describe('messenger chats', () => {
  it('counts a t.me username link as a Telegram chat', () => {
    const page = shopPage({
      body: '<p><a href="https://t.me/shop_manager">Написати в Telegram</a></p>',
    });
    expect(messengers(businessSignalsOf(homeContext(page)))).toEqual(['telegram']);
  });

  it('skips links too long to store', () => {
    const long = `https://wa.me/message/${'A'.repeat(400)}`;
    const page = shopPage({ footer: `<a href="${long}">WhatsApp</a>` });
    expect(businessSignalsOf(homeContext(page)).messengers.status).not.toBe('found');
  });
});

describe('review 2: body copy is not chrome', () => {
  const twoPages = (privacyBody: string) =>
    siteContext({
      pages: [
        { path: '/', html: PLAIN },
        { path: '/privacy', html: shopPage({ body: privacyBody }), depth: 1 },
      ],
    });

  it('raises nothing for network names inside a sentence', () => {
    const body =
      '<p>Ми використовуємо плагіни <a href="https://www.facebook.com/">Facebook</a> та <a href="https://www.instagram.com/">Instagram</a> для кнопок.</p>';
    expect(runSeoRule('SEO-SOCIAL-002', twoPages(body))).toEqual([]);
  });

  it('raises nothing for a lone image link in a sentence', () => {
    const body = '<p>Плагін <a href="https://www.facebook.com/"><img alt="Facebook"></a></p>';
    expect(runSeoRule('SEO-SOCIAL-002', twoPages(body))).toEqual([]);
  });

  it('still raises it for a row of icons in the body', () => {
    const body =
      '<div class="icons"><a href="https://www.facebook.com/wix"><svg></svg></a><a href="https://www.instagram.com/"><svg></svg></a></div>';
    expect(runSeoRule('SEO-SOCIAL-002', twoPages(body))).toHaveLength(2);
  });

  it('does not read a testimonial avatar or a partner logo as the owner profile', () => {
    const page = shopPage({
      body:
        '<div class="review"><a href="https://www.instagram.com/olena_client/"><img src="/olena.jpg"></a><p>Чудові букети!</p></div>' +
        '<div class="partners"><a href="https://www.facebook.com/partnerbrand"><img src="/partner.png"></a></div>',
    });
    expect(businessSignalsOf(homeContext(page)).socialProfiles).toEqual(NOT_FOUND);
  });

  it('does not read a testimonial whose link names the network as the owner profile', () => {
    const page = shopPage({
      body: '<div class="review"><p>Чудові букети! — Олена, <a href="https://www.instagram.com/olena_client/">@olena_client в Instagram</a></p></div>',
    });
    expect(businessSignalsOf(homeContext(page)).socialProfiles).toEqual(NOT_FOUND);
  });
});

describe('review 2: homepage sections that introduce the profiles', () => {
  const fivePages = (home: string) =>
    siteContext({
      pages: [
        { path: '/', html: shopPage({ body: home }) },
        ...['/a', '/b', '/c', '/d'].map((path) => ({ path, html: PLAIN, depth: 1 })),
      ],
    });

  it.each([
    '<section><h2>Ми в соцмережах</h2><p><a href="https://instagram.com/salon">Наш профіль</a></p></section>',
    '<section><h2>Слідкуйте за нами</h2><ul><li><a href="https://instagram.com/salon">@salon</a></li></ul></section>',
  ])('turns a profile under a heading into "not checked" (review 8): %s', (home) => {
    expect(businessSignalsOf(fivePages(home)).socialProfiles).toEqual(UNATTRIBUTED);
  });
});

describe('review 2: a credit never swallows the owner link', () => {
  it.each([
    '<div class="row"><div><a href="https://facebook.com/salon">Facebook</a></div><div>Website by <a href="https://studio.com">Studio</a></div></div>',
    '<p>© 2025 Salon. Designed by Studio. <a href="https://instagram.com/salon">Instagram</a></p>',
    '<p>© 2025 Салон «Лілея». Розробка сайту — Studio. Ми в <a href="https://instagram.com/salon">Instagram</a></p>',
  ])('keeps the owner profile in %s', (footer) => {
    expect(businessSignalsOf(homeContext(shopPage({ footer }))).socialProfiles.status).toBe(
      'found',
    );
  });
});

describe('review 3: a single Tilda icon on a small site', () => {
  const TILDA_ICON =
    '<div class="t-sociallinks"><ul class="t-sociallinks__wrapper" aria-label="Соц. мережі"><li class="t-sociallinks__item_instagram"><a href="https://www.instagram.com/salon/" aria-label="instagram"><svg></svg></a></li></ul></div>';
  const tildaPage = (block: string) =>
    `<!doctype html><html lang="uk"><head><title>Салон</title></head><body><div class="t-rec"><h1>Салон краси</h1><p>Манікюр, педикюр і догляд за волоссям у центрі міста, щодня з ранку до вечора.</p></div><div class="t-rec">${block}</div></body></html>`;

  it('finds it on a one-page crawl', () => {
    expect(networks(businessSignalsOf(homeContext(tildaPage(TILDA_ICON))))).toEqual(['instagram']);
  });

  it('finds it when the same block is on both pages of a two-page crawl', () => {
    const ctx = siteContext({
      pages: [
        { path: '/', html: tildaPage(TILDA_ICON) },
        { path: '/price', html: tildaPage(TILDA_ICON), depth: 1 },
      ],
    });
    expect(networks(businessSignalsOf(ctx))).toEqual(['instagram']);
  });

  it('finds the chats in a plain icon row, and leaves its Instagram unattributed (review 8)', () => {
    const row =
      '<div class="icons"><a href="https://www.instagram.com/salon/"><svg></svg></a>' +
      '<a href="https://wa.me/380671234567"><svg></svg></a><a href="viber://chat?number=%2B380671234567"><svg></svg></a></div>';
    const signals = businessSignalsOf(homeContext(tildaPage(row)));
    expect(signals.socialProfiles).toEqual(UNATTRIBUTED);
    expect(messengers(signals)).toEqual(['whatsapp', 'viber']);
  });

  it('says "not checked", never "not found", beside a profile link it cannot attribute', () => {
    const lone = '<p><a href="https://www.instagram.com/salon/"><svg></svg></a></p>';
    expect(businessSignalsOf(homeContext(tildaPage(lone))).socialProfiles).toEqual(UNATTRIBUTED);
  });

  it('keeps SEO-SOCIAL-002 to its per-page evidence: a lone labelled icon does not fire', () => {
    const placeholder = TILDA_ICON.replace(
      'https://www.instagram.com/salon/',
      'https://www.instagram.com/',
    );
    expect(runSeoRule('SEO-SOCIAL-002', homeContext(tildaPage(placeholder)))).toEqual([]);
  });
});

describe('review 3: wording around a homepage link', () => {
  it('does not take a client mentioning the network for an owner phrase', () => {
    const page = shopPage({
      body: '<div class="review"><p>Знайшла вас в Instagram і не пошкодувала! — <a href="https://instagram.com/olena_client">Олена</a></p></div>',
    });
    expect(businessSignalsOf(homeContext(page)).socialProfiles).toEqual(NOT_FOUND);
  });

  it('no longer takes a heading that only names the network (review 6)', () => {
    // A heading must be the owner speaking; "Instagram" over a review is not.
    const page = shopPage({
      body: '<section><h2>Instagram</h2><p><a href="https://instagram.com/salon">@salon</a></p></section>',
    });
    expect(businessSignalsOf(homeContext(page)).socialProfiles).toEqual(UNATTRIBUTED);
  });
});

describe('review 3: credit phrases need a word boundary and words of their own', () => {
  it.each([
    '<p>All pieces handmade by us in Kyiv — <a href="https://instagram.com/lileya">Instagram</a></p>',
    '<p><a href="https://instagram.com/lileya">Handmade by Olena on Instagram</a></p>',
  ])('keeps the owner profile in %s', (footer) => {
    expect(networks(businessSignalsOf(homeContext(shopPage({ footer }))))).toEqual(['instagram']);
  });

  it('keeps icons that follow a credit phrase', () => {
    const footer =
      '<p>© 2025 Salon — Made by Studio X <a href="https://www.instagram.com/salon/"><svg></svg></a> <a href="https://www.facebook.com/salon"><svg></svg></a></p>';
    expect(networks(businessSignalsOf(homeContext(shopPage({ footer }))))).toEqual([
      'instagram',
      'facebook',
    ]);
  });
});

describe('review 3: an icon row is its own items, not the whole subtree', () => {
  it('does not join a bare icon with a nested review avatar into a row', () => {
    const body =
      '<div class="wrap"><a href="https://www.facebook.com/"><img src="/f.png"></a><div class="reviews"><div><a href="https://www.instagram.com/client"><img src="/c.png"></a></div></div></div>';
    const ctx = siteContext({
      pages: [
        { path: '/', html: PLAIN },
        { path: '/about', html: shopPage({ body }), depth: 1 },
      ],
    });
    expect(runSeoRule('SEO-SOCIAL-002', ctx)).toEqual([]);
  });

  it('does not read a two-logo partner row nested in cards as the owner profiles', () => {
    const body =
      '<div class="partners"><div class="card"><a href="https://www.facebook.com/partnerone"><img src="/p1.png"></a></div>' +
      '<div class="card"><a href="https://www.instagram.com/partnertwo"><img src="/p2.png"></a></div></div>';
    expect(businessSignalsOf(homeContext(shopPage({ body }))).socialProfiles).toEqual(NOT_FOUND);
  });
});
