// The link classifier and profile keys: what an href points at, and when two
// hrefs name one profile.

import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { runSeoRule } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import { classifyLink } from './link-classifier.js';
import { profileKey } from './profile-key.js';
import type { BusinessSignals } from './types.js';

const PAGE = 'https://shop.example/';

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

function profileUrls(signals: BusinessSignals): readonly string[] {
  return signals.socialProfiles.status === 'found'
    ? signals.socialProfiles.items.map((item) => item.url)
    : [];
}

describe('classifyLink', () => {
  it.each([
    ['https://www.facebook.com/sharer.php?u=https://shop.example', 'social', 'share'],
    ['https://t.me/share/url?url=https://shop.example', 'social', 'share'],
    ['https://www.instagram.com/p/XYZ/', 'social', 'content'],
    ['https://www.instagram.com/shop/p/XYZ/', 'social', 'content'],
    ['https://www.instagram.com/shop/reel/XYZ/', 'social', 'content'],
    ['https://www.youtube.com/watch?v=abc', 'social', 'content'],
    ['https://youtu.be/abc', 'social', 'content'],
    ['https://www.facebook.com/wix', 'social', 'root-or-placeholder'],
    ['https://twitter.com/wix', 'social', 'root-or-placeholder'],
    ['https://www.instagram.com/squarespace', 'social', 'root-or-placeholder'],
    ['https://www.facebook.com/tildapublishing', 'social', 'root-or-placeholder'],
    ['https://www.facebook.com/shopify', 'social', 'root-or-placeholder'],
    ['https://twitter.com/wordpress', 'social', 'root-or-placeholder'],
    ['https://www.instagram.com/', 'social', 'root-or-placeholder'],
    ['https://www.instagram.com/?hl=uk', 'social', 'root-or-placeholder'],
    ['https://www.facebook.com/p/Shop-100012345678/', 'social', 'profile'],
    ['https://www.instagram.com/shop/?hl=uk', 'social', 'profile'],
    ['https://m.facebook.com/profile.php?id=1000123', 'social', 'profile'],
    ['https://www.facebook.com/people/Shop/1000123/', 'social', 'profile'],
    ['https://www.facebook.com/hashtag/flowers', 'social', 'other'],
    // Review 8: a versioned Graph API dialog is not a profile.
    ['https://www.facebook.com/v17.0/dialog/oauth?client_id=1', 'social', 'share'],
    ['https://fb.me/shopua', 'social', 'profile'],
    ['https://instagr.am/shop', 'social', 'profile'],
    ['https://x.com/shop', 'social', 'profile'],
    ['https://twitter.com/#!/shop', 'social', 'profile'],
    ['https://twitter.com/intent/tweet?text=hi', 'social', 'share'],
    ['https://www.youtube.com/@shop', 'social', 'profile'],
    ['https://www.youtube.com/channel/UC123', 'social', 'profile'],
    ['https://www.youtube.com/user/wix', 'social', 'root-or-placeholder'],
    ['https://www.linkedin.com/company/shop', 'social', 'profile'],
    ['https://www.linkedin.com/shareArticle?url=x', 'social', 'share'],
    ['https://www.pinterest.com/pin/create/button/?url=x', 'social', 'share'],
    ['https://www.tiktok.com/@shop', 'social', 'profile'],
    ['https://www.threads.net/@shop', 'social', 'profile'],
    ['https://t.me/shopchannel', 'social', 'profile'],
    ['https://t.me/abbot', 'social', 'profile'],
    // Two-letter and short handles are real accounts, not locale paths.
    ['https://x.com/hm', 'social', 'profile'],
    ['https://twitter.com/BP', 'social', 'profile'],
    ['https://www.instagram.com/ua', 'social', 'profile'],
    ['https://www.facebook.com/ua', 'social', 'profile'],
    ['https://www.instagram.com/la_la', 'social', 'profile'],
    ['https://x.com/go-go', 'social', 'profile'],
    // Review 2: Facebook locale hosts, Telegram placeholders, YouTube hashtags.
    ['https://uk-ua.facebook.com/lileya', 'social', 'profile'],
    ['https://ru-ru.facebook.com/lileya', 'social', 'profile'],
    ['https://uk-ua.facebook.com/', 'social', 'root-or-placeholder'],
    ['https://t.me/username', 'social', 'root-or-placeholder'],
    ['https://www.youtube.com/hashtag/flowers', 'social', 'other'],
  ])('%s is %s/%s', (href, type, kind) => {
    expect(classifyLink(href, PAGE)).toMatchObject({ type, kind });
  });

  it.each([
    ['viber://chat?number=%2B380671234567', 'viber'],
    ['viber://pa?chatURI=shop', 'viber'],
    ['https://invite.viber.com/?g2=AQB123', 'viber'],
    ['https://wa.me/380671234567', 'whatsapp'],
    ['https://wa.me/message/ABCDEF123', 'whatsapp'],
    ['https://wa.me/qr/ABCDEF123', 'whatsapp'],
    ['https://api.whatsapp.com/send?phone=380671234567', 'whatsapp'],
    ['https://web.whatsapp.com/send?phone=380671234567', 'whatsapp'],
    ['https://t.me/shop_bot', 'telegram'],
    ['https://t.me/bot', 'telegram'],
    ['https://t.me/+380671234567', 'telegram'],
    ['tg://resolve?domain=shop', 'telegram'],
    ['https://m.me/shop', 'messenger'],
    ['https://www.messenger.com/t/shop', 'messenger'],
    ['https://www.facebook.com/messages/t/shop', 'messenger'],
    ['https://ig.me/m/shop', 'instagram'],
  ])('%s is a %s chat', (href, messenger) => {
    expect(classifyLink(href, PAGE)).toEqual({ type: 'messenger', messenger });
  });

  it.each(['viber://forward?text=hi', 'https://wa.me/?text=hi'])('%s is a share intent', (href) => {
    expect(classifyLink(href, PAGE)).toEqual({ type: 'messenger-share' });
  });

  it.each(['https://linktr.ee/x', 'https://taplink.cc/shop', 'https://msng.link/o/?shop=ig'])(
    '%s is a link hub',
    (href) => expect(classifyLink(href, PAGE)).toEqual({ type: 'hub' }),
  );
});

describe('review 2: locale hosts and long links', () => {
  it('finds a uk-ua.facebook.com footer profile and flags its bare front page', () => {
    const found = homeContext(
      shopPage({ footer: '<a href="https://uk-ua.facebook.com/lileya">Facebook</a>' }),
    );
    expect(networks(businessSignalsOf(found))).toEqual(['facebook']);
    const bare = homeContext(
      shopPage({ footer: '<a href="https://uk-ua.facebook.com/">Facebook</a>' }),
    );
    expect(runSeoRule('SEO-SOCIAL-002', bare)).toHaveLength(1);
  });

  it('stores a long tracked profile link without its query instead of dropping it', () => {
    const tracked = `https://www.instagram.com/lileya/?utm_source=site&utm_campaign=${'x'.repeat(400)}`;
    const signals = businessSignalsOf(
      homeContext(shopPage({ footer: `<a href="${tracked}">Instagram</a>` })),
    );
    expect(signals.socialProfiles).toEqual({
      status: 'found',
      items: [
        {
          network: 'instagram',
          url: 'https://www.instagram.com/lileya/',
          pageUrl: 'https://fixture.test/',
        },
      ],
    });
  });
});

describe('review 4: chat short links and msng.link', () => {
  it.each([
    ['https://viber.click/380671234567', 'viber'],
    ['https://vb.me/shop', 'viber'],
    ['https://wa.link/abc123', 'whatsapp'],
    ['https://msng.link/o/?380671234567=vi', 'viber'],
    ['https://msng.link/o/?380671234567=wa', 'whatsapp'],
    ['https://msng.link/o/?shop=tg', 'telegram'],
    ['https://msng.link/o/?shop=fm', 'messenger'],
  ])('finds %s in a footer as a %s chat', (href, messenger) => {
    const page = shopPage({ footer: `<a href="${href}">Написати нам</a>` });
    expect(messengers(businessSignalsOf(homeContext(page)))).toEqual([messenger]);
  });

  it('reads only a contact key, never a tracking parameter, as the msng.link code', () => {
    expect(classifyLink('https://msng.link/o?utm_source=vi', PAGE)).toEqual({ type: 'hub' });
  });

  it('says "not checked" for chats when only a link page we did not open exists', () => {
    const page = shopPage({ footer: '<a href="https://linktr.ee/shop">Усі контакти</a>' });
    expect(businessSignalsOf(homeContext(page)).messengers).toEqual({
      status: 'not-checked',
      reason: 'hub-not-opened',
    });
  });
});

describe('review 8: one key per profile', () => {
  it.each([
    ['https://www.instagram.com/shop/', 'https://instagram.com/shop'],
    ['https://m.facebook.com/shop', 'https://www.facebook.com/shop/'],
    ['http://instagram.com/shop', 'https://instagram.com/shop'],
    ['https://instagram.com/shop/', 'https://instagram.com/shop?hl=uk'],
  ])('%s and %s are listed once', (first, second) => {
    const page = shopPage({
      footer: `<ul><li><a href="${first}">One</a></li><li><a href="${second}">Two</a></li></ul>`,
    });
    expect(profileUrls(businessSignalsOf(homeContext(page)))).toEqual([first]);
  });
});

describe('review 9: a profile key ignores sub-pages', () => {
  it.each([
    ['facebook', 'https://facebook.com/shop', 'https://facebook.com/shop/about'],
    ['youtube', 'https://youtube.com/@shop', 'https://youtube.com/@shop/videos'],
    ['linkedin', 'https://linkedin.com/company/shop', 'https://linkedin.com/company/shop/about'],
    [
      'facebook',
      'https://facebook.com/people/Shop/100012/',
      'https://facebook.com/people/Shop/100012/photos',
    ],
    ['youtube', 'https://youtube.com/channel/UC123', 'https://youtube.com/channel/UC123/featured'],
  ] as const)('%s: %s and %s are one profile', (network, first, second) => {
    expect(profileKey(network, first)).toBe(profileKey(network, second));
  });

  it('keeps two Facebook profile.php ids apart', () => {
    expect(profileKey('facebook', 'https://facebook.com/profile.php?id=1')).not.toBe(
      profileKey('facebook', 'https://facebook.com/profile.php?id=2'),
    );
  });
});

describe('review 10: profile keys for long profile addresses', () => {
  it.each([
    [
      'facebook',
      'https://facebook.com/pages/category/Florist/Shop-Kyiv-1234567',
      'https://facebook.com/pages/category/Florist/Shop-Kyiv-1234567/reviews',
    ],
    [
      'facebook',
      'https://facebook.com/pages/Shop/1234567',
      'https://facebook.com/pages/ShopKyiv/1234567',
    ],
    ['instagram', 'https://instagram.com/_u/shop', 'https://instagram.com/shop/'],
    ['telegram', 'https://t.me/s/shop_ua', 'https://t.me/shop_ua'],
  ] as const)('%s: %s and %s are one profile', (network, first, second) => {
    expect(profileKey(network, first)).toBe(profileKey(network, second));
  });

  it('keeps two Telegram invite codes apart', () => {
    expect(profileKey('telegram', 'https://t.me/joinchat/AAAA')).not.toBe(
      profileKey('telegram', 'https://t.me/joinchat/BBBB'),
    );
  });

  it.each([
    'https://t.me/addstickers/pack',
    'https://t.me/iv?url=x',
    'https://t.me/proxy?server=x',
  ])('%s is neither a profile nor a chat', (href) => {
    expect(classifyLink(href, 'https://shop.example/')).toEqual({
      type: 'social',
      network: 'telegram',
      kind: 'other',
    });
  });
});
