import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetAnalyticsForTests, startAnalytics, trackPageView } from './analytics';
import { approvedOpenAiClickId } from './analytics-attribution';
import {
  COOKIE_CONSENT_KEY,
  EVERYTHING_ALLOWED,
  NECESSARY_ONLY,
  saveCookieConsent,
} from './browser-consent';
import {
  CHATGPT_AD_CLICK_KEY,
  CHATGPT_AD_CLICK_TTL_MS,
  chatGptAdClickForCheckout,
  resetChatGptAdClickForTests,
  startChatGptAdClickCapture,
} from './chatgpt-ad-click';
import { requestScan } from './new-scan-request';
import type { ScanScopePayload } from './scan-scope';

// The ChatGPT ad click id rides from the landing page to the paid checkout, and
// only while the visitor allows analytics. These pin both halves of that: what
// the browser keeps, and what the checkout request carries.

type HappyWindow = { happyDOM: { setURL: (url: string) => void } };

const OPPREF = 'opp_AbC-123.x~y=';
const LANDING = `https://fluxradar.net/uk?utm_source=chatgpt&utm_medium=paid&oppref=${OPPREF}`;

function visit(url: string): void {
  (window as unknown as HappyWindow).happyDOM.setURL(url);
}

/** A fresh page load: the module reads the address again, storage stays. */
function reload(url: string): void {
  resetChatGptAdClickForTests();
  visit(url);
  startChatGptAdClickCapture();
}

function stored(): unknown {
  const raw = window.localStorage.getItem(CHATGPT_AD_CLICK_KEY);
  return raw === null ? null : (JSON.parse(raw) as unknown);
}

beforeEach(() => {
  resetChatGptAdClickForTests();
  window.localStorage.clear();
});

afterEach(() => {
  resetChatGptAdClickForTests();
  resetAnalyticsForTests();
  window.localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  visit('http://localhost:3000/');
});

describe('the ChatGPT ad click id in the landing address', () => {
  it('is one well-formed value or nothing', () => {
    expect(approvedOpenAiClickId(`?oppref=${OPPREF}`)).toBe(OPPREF);
    expect(approvedOpenAiClickId(`?oppref=${'a'.repeat(512)}`)).toBe('a'.repeat(512));

    expect(approvedOpenAiClickId('')).toBeNull();
    expect(approvedOpenAiClickId('?oppref=')).toBeNull();
    expect(approvedOpenAiClickId('?oppref=one&oppref=two')).toBeNull();
    expect(approvedOpenAiClickId(`?oppref=${'a'.repeat(513)}`)).toBeNull();
    expect(approvedOpenAiClickId('?oppref=has%20space')).toBeNull();
    expect(approvedOpenAiClickId('?oppref=%C3%A9')).toBeNull();
    expect(approvedOpenAiClickId('?oppref=tab%09')).toBeNull();
    // A malformed escape is not a value at all.
    expect(approvedOpenAiClickId('?oppref=100%')).toBeNull();
    // A second one spelled with an escaped key is still a second one.
    expect(approvedOpenAiClickId('?oppref=one&opp%72ef=two')).toBeNull();
    expect(approvedOpenAiClickId('?oppref')).toBeNull();
  });

  // OpenAI documents the value as opaque, to pass back unmodified: any
  // printable token is kept exactly, and a literal `+` stays a `+` — the
  // form-encoding rule that reads it as a space is not this address's rule.
  it('keeps an opaque value exactly as written', () => {
    expect(approvedOpenAiClickId('?oppref=a+b')).toBe('a+b');
    expect(approvedOpenAiClickId('?oppref=a%2Bb')).toBe('a+b');
    expect(approvedOpenAiClickId('?oppref=a%2Fb%3Dc')).toBe('a/b=c');
    expect(approvedOpenAiClickId('?oppref=x=y=z')).toBe('x=y=z');
    expect(approvedOpenAiClickId('?oppref=%3Cscript%3E')).toBe('<script>');
    expect(approvedOpenAiClickId('?utm_source=chatgpt&oppref=opp_1&utm_content=9')).toBe('opp_1');
  });
});

describe('keeping the ChatGPT ad click', () => {
  it('writes nothing before analytics is allowed, and captures a later allowance', () => {
    reload(LANDING);
    expect(stored()).toBeNull();
    expect(chatGptAdClickForCheckout()).toBeNull();

    // The banner is answered a moment later, on the same page.
    saveCookieConsent(EVERYTHING_ALLOWED);
    expect(stored()).toMatchObject({ oppref: OPPREF });
    expect(chatGptAdClickForCheckout()).toBe(OPPREF);
  });

  it('survives a reload and the sign-up round trip that lands elsewhere', () => {
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);
    reload('https://fluxradar.net/verify-email?token=abc');
    expect(chatGptAdClickForCheckout()).toBe(OPPREF);
  });

  // Only a new click starts a new 30 days: a reload or a restored tab of the
  // landing page must not keep one click on the device indefinitely.
  it('keeps the original expiry when the same landing page is loaded again', () => {
    const clicked = Date.parse('2026-12-01T10:00:00.000Z');
    vi.useFakeTimers({ now: new Date(clicked), toFake: ['Date'] });
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);
    expect(stored()).toEqual({ oppref: OPPREF, expiresAt: clicked + CHATGPT_AD_CLICK_TTL_MS });

    vi.setSystemTime(clicked + 20 * 24 * 60 * 60 * 1000);
    reload(LANDING);
    saveCookieConsent(EVERYTHING_ALLOWED);
    window.dispatchEvent(new StorageEvent('storage', { key: COOKIE_CONSENT_KEY }));
    expect(stored()).toEqual({ oppref: OPPREF, expiresAt: clicked + CHATGPT_AD_CLICK_TTL_MS });
  });

  it('prunes an expired click on any page load, not only at checkout', () => {
    const clicked = Date.parse('2026-12-01T10:00:00.000Z');
    vi.useFakeTimers({ now: new Date(clicked), toFake: ['Date'] });
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);

    vi.setSystemTime(clicked + CHATGPT_AD_CLICK_TTL_MS);
    reload('https://fluxradar.net/uk/pricing');
    expect(stored()).toBeNull();
  });

  // Two tabs: this one landed first and the visitor allows analytics here only
  // after a newer ad click was stored by another tab. The newer click stays.
  it('never lets an older tab overwrite a newer click', () => {
    const landed = Date.parse('2026-12-01T10:00:00.000Z');
    const day = 24 * 60 * 60 * 1000;
    vi.useFakeTimers({ now: new Date(landed), toFake: ['Date'] });
    reload(LANDING);

    vi.setSystemTime(landed + day);
    const newer = { oppref: 'opp_newer', expiresAt: landed + day + CHATGPT_AD_CLICK_TTL_MS };
    window.localStorage.setItem(CHATGPT_AD_CLICK_KEY, JSON.stringify(newer));
    saveCookieConsent(EVERYTHING_ALLOWED);
    window.dispatchEvent(new StorageEvent('storage', { key: COOKIE_CONSENT_KEY }));
    expect(stored()).toEqual(newer);
  });

  it('lets this tab’s click replace an older one, with its own landing expiry', () => {
    const landed = Date.parse('2026-12-01T10:00:00.000Z');
    const day = 24 * 60 * 60 * 1000;
    vi.useFakeTimers({ now: new Date(landed), toFake: ['Date'] });
    const older = { oppref: 'opp_older', expiresAt: landed - day + CHATGPT_AD_CLICK_TTL_MS };
    window.localStorage.setItem(CHATGPT_AD_CLICK_KEY, JSON.stringify(older));
    reload(LANDING);

    // Consent arrives an hour later: the expiry still counts from the landing.
    vi.setSystemTime(landed + 60 * 60 * 1000);
    saveCookieConsent(EVERYTHING_ALLOWED);
    expect(stored()).toEqual({ oppref: OPPREF, expiresAt: landed + CHATGPT_AD_CLICK_TTL_MS });
  });

  // A tab left open past its click's 30 days must not store that click again,
  // whatever happens in it — a consent save here or a storage event from another
  // tab — and reloading the landing address then does not revive it either.
  it('stores nothing from a tab whose click is past its 30 days', () => {
    const landed = Date.parse('2026-12-01T10:00:00.000Z');
    vi.useFakeTimers({ now: new Date(landed), toFake: ['Date'] });
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);
    expect(stored()).not.toBeNull();

    vi.setSystemTime(landed + CHATGPT_AD_CLICK_TTL_MS + 60 * 60 * 1000);
    window.dispatchEvent(new StorageEvent('storage', { key: COOKIE_CONSENT_KEY }));
    expect(stored()).toBeNull();
    saveCookieConsent(EVERYTHING_ALLOWED);
    expect(stored()).toBeNull();
  });

  it('does not revive an expired click when its landing address is reloaded', () => {
    const landed = Date.parse('2026-12-01T10:00:00.000Z');
    vi.useFakeTimers({ now: new Date(landed), toFake: ['Date'] });
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);

    vi.setSystemTime(landed + CHATGPT_AD_CLICK_TTL_MS + 1);
    reload(LANDING);
    expect(stored()).toBeNull();

    // Nothing later on that page brings it back either.
    saveCookieConsent(EVERYTHING_ALLOWED);
    expect(stored()).toBeNull();
    window.dispatchEvent(new StorageEvent('storage', { key: COOKIE_CONSENT_KEY }));
    expect(stored()).toBeNull();
  });

  // A page left open has no event to notice that time ran out: the click is
  // removed at its own 30 days, and at the end of the consent it was kept by.
  it('removes the click at its own expiry in a page that stays open', () => {
    const landed = Date.parse('2026-12-01T10:00:00.000Z');
    vi.useFakeTimers({ now: new Date(landed), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);
    expect(stored()).not.toBeNull();

    vi.advanceTimersByTime(CHATGPT_AD_CLICK_TTL_MS - 1);
    expect(stored()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(stored()).toBeNull();
  });

  it('removes the click when the consent expires in a page that stays open', () => {
    const consented = Date.parse('2026-06-01T10:00:00.000Z');
    const day = 24 * 60 * 60 * 1000;
    vi.useFakeTimers({ now: new Date(consented), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    saveCookieConsent(EVERYTHING_ALLOWED);
    vi.setSystemTime(consented + 179 * day);
    reload(LANDING);
    expect(stored()).not.toBeNull();

    // A day later the 180-day consent ends; the click itself still had 29 days.
    vi.advanceTimersByTime(day - 1);
    expect(stored()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(stored()).toBeNull();
  });

  it('lets a newer ad click replace an older one', () => {
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);
    reload('https://fluxradar.net/uk?oppref=opp_newer');
    expect(chatGptAdClickForCheckout()).toBe('opp_newer');
  });

  it('expires 30 days after the click', () => {
    vi.useFakeTimers({ now: new Date('2026-12-01T10:00:00.000Z'), toFake: ['Date'] });
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);

    vi.setSystemTime(Date.parse('2026-12-01T10:00:00.000Z') + CHATGPT_AD_CLICK_TTL_MS - 1);
    expect(chatGptAdClickForCheckout()).toBe(OPPREF);
    vi.setSystemTime(Date.parse('2026-12-01T10:00:00.000Z') + CHATGPT_AD_CLICK_TTL_MS);
    expect(chatGptAdClickForCheckout()).toBeNull();
    expect(stored()).toBeNull();
  });

  it('is removed the moment analytics is withdrawn', () => {
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);
    expect(stored()).not.toBeNull();

    saveCookieConsent({ preferences: true, analytics: false });
    expect(stored()).toBeNull();
    expect(chatGptAdClickForCheckout()).toBeNull();
  });

  it('is removed when analytics was withdrawn in another tab', () => {
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);
    // The other tab's write, as this tab sees it: storage changed, no event of ours.
    window.localStorage.setItem(
      COOKIE_CONSENT_KEY,
      JSON.stringify({
        ...JSON.parse(window.localStorage.getItem(COOKIE_CONSENT_KEY) ?? '{}'),
        analytics: false,
      }),
    );
    window.dispatchEvent(new StorageEvent('storage', { key: COOKIE_CONSENT_KEY }));
    expect(stored()).toBeNull();
  });

  it('drops a stored copy on a page load without consent', () => {
    window.localStorage.setItem(
      CHATGPT_AD_CLICK_KEY,
      JSON.stringify({ oppref: OPPREF, expiresAt: Date.now() + 1000 }),
    );
    reload('https://fluxradar.net/');
    expect(stored()).toBeNull();
  });

  it('refuses a stored record it could not have written', () => {
    saveCookieConsent(EVERYTHING_ALLOWED);
    for (const record of [
      { oppref: 'has space', expiresAt: Date.now() + 1000 },
      { oppref: OPPREF, expiresAt: Date.now() + CHATGPT_AD_CLICK_TTL_MS * 2 },
      { oppref: OPPREF },
      'opp_plain_string',
    ]) {
      window.localStorage.setItem(CHATGPT_AD_CLICK_KEY, JSON.stringify(record));
      expect(chatGptAdClickForCheckout()).toBeNull();
      expect(stored()).toBeNull();
    }
  });

  it('never puts the click id into a Google Analytics hit', () => {
    saveCookieConsent(EVERYTHING_ALLOWED);
    visit(`${LANDING}&gclid=AbC-123_xyz`);
    startChatGptAdClickCapture();
    startAnalytics();
    trackPageView();
    expect(window.dataLayer?.length ?? 0).toBeGreaterThan(0);
    expect(
      JSON.stringify(
        (window.dataLayer ?? []).map((entry) => Array.from(entry as ArrayLike<unknown>)),
      ),
    ).not.toContain('oppref');
  });
});

describe('the paid checkout request', () => {
  function captureCheckoutBody(): () => Record<string, unknown> | undefined {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              reference: 'frcs_1',
              sessionId: 'ch_1',
              checkoutUrl: 'https://www.creem.io/test/checkout/prod_basic/ch_1',
              plan: 'Basic',
              amount: 39,
              currency: 'USD',
              mode: 'test',
              expiresAt: null,
            },
            error: null,
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    return () => {
      const body = fetchMock.mock.calls[0]?.[1]?.body;
      return typeof body === 'string' ? (JSON.parse(body) as Record<string, unknown>) : undefined;
    };
  }

  async function buyBasic(): Promise<void> {
    vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    await requestScan({
      accountId: 'account-1',
      profileId: 'profile-1',
      plan: 'Basic',
      aiLanguage: 'en',
      scope: {} as ScanScopePayload,
      expectedProfileConfigVersion: 3,
      optInAiProviders: [],
      internalFreeAccess: false,
      onCheckoutStarted: vi.fn(),
    });
  }

  it('carries the click id while analytics is allowed', async () => {
    saveCookieConsent(EVERYTHING_ALLOWED);
    reload(LANDING);
    const body = captureCheckoutBody();
    await buyBasic();
    expect(body()).toMatchObject({ plan: 'Basic', openaiOppref: OPPREF });
  });

  it('carries nothing when analytics is not allowed', async () => {
    saveCookieConsent(NECESSARY_ONLY);
    reload(LANDING);
    const body = captureCheckoutBody();
    await buyBasic();
    expect(body()).toMatchObject({ plan: 'Basic' });
    expect(body()).not.toHaveProperty('openaiOppref');
  });
});
