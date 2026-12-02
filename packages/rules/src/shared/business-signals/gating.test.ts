import { describe, expect, it } from 'vitest';

import { homeContext, shopPage } from '../../testing/business-signal-pages.js';
import { siteContext } from '../../testing/fixture-harness.js';
import { businessSignalsOf } from './index.js';
import type { BusinessSignals } from './types.js';

/** A client-rendered shell: an empty mount and a bundle, nothing a visitor can read. */
const EMPTY_SPA = `<!doctype html><html><head><title>Shop</title></head><body>
  <div id="root"></div><script type="module" src="/assets/index.js"></script>
</body></html>`;

function absenceFacts(signals: BusinessSignals) {
  return [
    signals.socialProfiles,
    signals.messengers,
    signals.contactChannels,
    signals.hours,
    signals.blog,
  ];
}

describe('absence gating', () => {
  it('never reports "not found" when the homepage could not be read', () => {
    const signals = businessSignalsOf(homeContext(EMPTY_SPA));

    expect(signals.pagesRead).toBe(0);
    for (const fact of absenceFacts(signals)) {
      expect(fact).toEqual({ status: 'not-checked', reason: 'homepage-unreadable' });
    }
  });

  it('does not let inner pages stand in for a homepage that answered 500', () => {
    // Review: the homepage fell back to the first readable page, so a broken
    // entry page produced "not found" from /about alone.
    const ctx = siteContext({
      pages: [
        { path: '/', status: 500, html: '<html><body>Internal Server Error</body></html>' },
        { path: '/about', html: shopPage({}), depth: 1 },
        { path: '/services', html: shopPage({}), depth: 1 },
      ],
    });
    for (const fact of absenceFacts(businessSignalsOf(ctx))) {
      expect(fact).toEqual({ status: 'not-checked', reason: 'homepage-unreadable' });
    }
  });

  it('follows the entry page through its redirect', () => {
    const ctx = siteContext({
      pages: [
        {
          path: '/',
          finalPath: '/uk/',
          redirectChain: [
            { url: 'https://fixture.test/', status: 301, location: 'https://fixture.test/uk/' },
          ],
          html: shopPage({ footer: '<a href="https://www.instagram.com/lileya/">Instagram</a>' }),
        },
        { path: '/uk/', html: shopPage({}), depth: 1 },
      ],
    });
    expect(businessSignalsOf(ctx).socialProfiles.status).toBe('found');
  });

  it('keeps what an unreadable homepage could not hide: facts from other pages still count', () => {
    const ctx = siteContext({
      pages: [
        { path: '/', html: EMPTY_SPA },
        {
          path: '/contacts',
          html: shopPage({ body: '<a href="tel:+380671234567">Подзвонити</a>' }),
          depth: 1,
        },
      ],
    });
    expect(businessSignalsOf(ctx).contactChannels.status).toBe('found');
    expect(businessSignalsOf(ctx).hours).toEqual({
      status: 'not-checked',
      reason: 'homepage-unreadable',
    });
  });

  it('does not claim missing social profiles when a widget script builds them', () => {
    const page = shopPage({
      body: '<script src="https://static.elfsight.com/platform/platform.js" async></script>',
    });
    const signals = businessSignalsOf(homeContext(page));

    expect(signals.socialProfiles).toEqual({ status: 'not-checked', reason: 'not-rendered' });
    expect(signals.hours).toEqual({ status: 'not-found' });
  });

  it('does not claim missing channels while the contact page went unread', () => {
    const ctx = siteContext({
      pages: [
        { path: '/', html: shopPage({ header: '<a href="/kontakty">Контакти</a>' }) },
        { path: '/about', html: shopPage({}), depth: 1 },
      ],
      blockedByRobots: ['https://fixture.test/kontakty'],
    });
    expect(businessSignalsOf(ctx).contactChannels).toEqual({
      status: 'not-checked',
      reason: 'unread-candidates',
    });
  });

  it('does not take a contact-lens product for an unread contact page', () => {
    const ctx = siteContext({
      pages: [
        { path: '/', html: shopPage({}) },
        { path: '/about', html: shopPage({}), depth: 1 },
      ],
      skippedOverLimit: ['https://fixture.test/contact-lenses/acuvue'],
    });
    expect(businessSignalsOf(ctx).contactChannels).toEqual({ status: 'not-found' });
  });

  it('reports absence once every relevant page was read', () => {
    const signals = businessSignalsOf(homeContext(shopPage({})));
    expect(signals.socialProfiles).toEqual({ status: 'not-found' });
    expect(signals.contactChannels).toEqual({ status: 'not-found' });
    expect(signals.messengers).toEqual({ status: 'not-found' });
  });
});
