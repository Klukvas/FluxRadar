// Review 10: a chat link counts as the business's only when the site presents
// it as its own — the chrome, a trusted widget, the contact page, or a page
// body outside posts and sentences. A news item that cites someone's Telegram
// channel is not the shop's chat.

import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import type { BusinessSignals } from './types.js';

const OWN_FOOTER =
  '<ul class="social"><li><a href="https://instagram.com/shop"><svg></svg></a></li><li><a href="viber://chat?number=%2B380671234567"><svg></svg></a></li></ul>';
const UNATTRIBUTED = { status: 'not-checked', reason: 'unattributed-links' } as const;

function chatUrls(signals: BusinessSignals): readonly string[] {
  return signals.messengers.status === 'found'
    ? signals.messengers.items.map((item) => item.url)
    : [];
}

function fourPages(home: string, blog: string, footer = OWN_FOOTER) {
  return siteContext({
    pages: [
      { path: '/', html: shopPage({ body: home, footer }) },
      { path: '/blog/novyny', html: shopPage({ body: blog, footer }), depth: 1 },
      { path: '/about', html: shopPage({ footer }), depth: 1 },
      { path: '/price', html: shopPage({ footer }), depth: 1 },
    ],
  });
}

describe('third-party chat links are not the business chat', () => {
  it('does not list a city channel cited in a news post', () => {
    const blog =
      '<article><p>Як повідомляє <a href="https://t.me/kyivcityofficial">КМДА у Telegram</a>, роботи триватимуть до вечора.</p></article>';
    const urls = chatUrls(businessSignalsOf(fourPages('', blog)));
    expect(urls).toEqual(['viber://chat?number=%2B380671234567']);
  });

  it('does not list a brand channel named in a homepage sentence', () => {
    const home =
      '<p>Ми офіційний дилер Bosch — новини бренду в <a href="https://t.me/bosch_ua">каналі Bosch</a>.</p>';
    const urls = chatUrls(businessSignalsOf(fourPages(home, '')));
    expect(urls).not.toContain('https://t.me/bosch_ua');
  });

  it('lists only the footer Telegram beside one cited in a post', () => {
    const footer = `${OWN_FOOTER}<a href="https://t.me/shop_ua"><svg></svg></a>`;
    const blog =
      '<article><p>За даними <a href="https://t.me/dsns_telegram">ДСНС</a>, сьогодні буде гроза.</p></article>';
    const urls = chatUrls(businessSignalsOf(fourPages('', blog, footer)));
    expect(urls).toContain('https://t.me/shop_ua');
    expect(urls).not.toContain('https://t.me/dsns_telegram');
  });

  it('applies the same rule to WhatsApp, Viber, Messenger and Instagram Direct', () => {
    const blog = `<article><p>Автор статті відповідає у <a href="https://wa.me/380501112233">WhatsApp</a>, <a href="viber://chat?number=%2B380501112233">Viber</a>, <a href="https://m.me/author">Messenger</a> та <a href="https://ig.me/m/author">Direct</a>.</p></article>`;
    const urls = chatUrls(businessSignalsOf(fourPages('', blog)));
    expect(urls).toEqual(['viber://chat?number=%2B380671234567']);
  });

  it('says "not checked" when the only chat link sits in a post', () => {
    const ctx = siteContext({
      pages: [
        { path: '/', html: shopPage({}) },
        {
          path: '/blog/a',
          html: shopPage({
            body: '<article><p>Як повідомляє <a href="https://t.me/kyivcityofficial">КМДА</a>, все гаразд.</p></article>',
          }),
          depth: 1,
        },
      ],
    });
    expect(businessSignalsOf(ctx).messengers).toEqual(UNATTRIBUTED);
  });
});

describe('the business chats that still count', () => {
  it('keeps a chat button in a page body', () => {
    const page = shopPage({ body: '<p><a href="https://t.me/shop_support">Написати нам</a></p>' });
    expect(chatUrls(businessSignalsOf(homeContext(page)))).toEqual(['https://t.me/shop_support']);
  });

  it('keeps a chat number written in a sentence on the contact page', () => {
    const contacts = shopPage({
      body: '<h1>Контакти</h1><p>Пишіть нам у Viber: <a href="viber://chat?number=%2B380671234567">+380 67 123 45 67</a> щодня з 9 до 20.</p>',
    });
    const ctx = siteContext({
      pages: [
        { path: '/', html: shopPage({}) },
        { path: '/contacts', html: contacts, depth: 1 },
      ],
    });
    expect(chatUrls(businessSignalsOf(ctx))).toEqual(['viber://chat?number=%2B380671234567']);
  });
});
