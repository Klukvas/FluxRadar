// What Metrilark may load and when. The SDK reads `location.href` by itself, so
// the promise held here is that it is never asked to on an address that names a
// customer's audit or carries a one-time token.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EVERYTHING_ALLOWED,
  NECESSARY_ONLY,
  saveCookieConsent,
  type CookieConsentChoice,
} from './browser-consent';
import { METRILARK_SCRIPT_ID, resetMetrilarkForTests, trackMetrilarkPageView } from './metrilark';
import {
  METRILARK_SCRIPT_INTEGRITY,
  blogScriptWithMetrilark,
  metrilarkProjectId,
  metrilarkProjectIdProblem,
} from './metrilark-config';

const PROJECT_ID = `mlk_prod_pk_${'0'.repeat(33)}`;
const SITE = 'https://fluxradar.net';

function visit(url: string): void {
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(url);
}

const script = (): HTMLElement | null => document.getElementById(METRILARK_SCRIPT_ID);

/** What the SDK does once it has loaded in manual mode; records the counted addresses. */
function finishLoading() {
  const counted: string[] = [];
  const tracker = {
    pageview: vi.fn(() => String(counted.push(window.location.href))),
    track: vi.fn(() => undefined),
    destroy: vi.fn(),
  };
  window.metrilark = tracker;
  script()?.dispatchEvent(new Event('load'));
  return { counted, tracker };
}

function open(url: string, consent: CookieConsentChoice | null = EVERYTHING_ALLOWED): void {
  visit(url);
  if (consent !== null) saveCookieConsent(consent);
  trackMetrilarkPageView();
}

beforeEach(() => {
  window.localStorage.clear();
  vi.stubEnv('VITE_METRILARK_PROJECT_ID', PROJECT_ID);
  // The test DOM must not fetch the script it is given.
  const { settings } = (window as unknown as { happyDOM: { settings: Record<string, unknown> } })
    .happyDOM;
  settings.disableJavaScriptFileLoading = true;
  settings.handleDisabledFileLoadingAsSuccess = true;
});

afterEach(() => {
  resetMetrilarkForTests();
  vi.unstubAllEnvs();
  window.localStorage.clear();
  visit('http://localhost:3000/');
});

describe('the project id', () => {
  it.each([undefined, '', '  '])('%j is "not set up", not a mistake', (value) => {
    expect(metrilarkProjectId(value)).toBeNull();
    expect(metrilarkProjectIdProblem(value)).toBeNull();
  });

  it.each(['mlk_prod_pk_short', `mlk_prod_sk_${'0'.repeat(33)}`, `${PROJECT_ID}'`])(
    '%s is refused',
    (value) => {
      expect(metrilarkProjectId(value)).toBeNull();
      expect(metrilarkProjectIdProblem(value)).not.toBeNull();
    },
  );

  it('is written into blog.js, once, or the build fails', () => {
    expect(blogScriptWithMetrilark("var METRILARK_PROJECT_ID = '';", PROJECT_ID)).toBe(
      `var METRILARK_PROJECT_ID = '${PROJECT_ID}';`,
    );
    expect(() => blogScriptWithMetrilark('', PROJECT_ID)).toThrow('exactly one line');
  });
});

describe('loading the script', () => {
  it('loads nothing while the setting is empty', () => {
    vi.stubEnv('VITE_METRILARK_PROJECT_ID', '');
    open(`${SITE}/`);
    expect(script()).toBeNull();
  });

  it('renders the published tag with the project of the build', () => {
    open(`${SITE}/pricing`);
    const attributes = Object.fromEntries(
      [...(script()?.attributes ?? [])].map(({ name, value }) => [name, value]),
    );
    expect(attributes).toMatchObject({
      src: 'https://in.metrilark.com/js/v0.2.0/script.js',
      integrity: METRILARK_SCRIPT_INTEGRITY,
      crossorigin: 'anonymous',
      'data-project': PROJECT_ID,
      'data-endpoint': 'https://in.metrilark.com/v1/events',
      'data-mode': 'manual',
    });
    expect((script() as HTMLScriptElement).async).toBe(true);
  });

  it('stays off away from the production host', () => {
    open('http://localhost:3000/');
    expect(script()).toBeNull();
  });

  it.each([
    ['no answer yet', null],
    ['a refusal', NECESSARY_ONLY],
  ])('waits for analytics consent: %s', (_, consent) => {
    open(`${SITE}/`, consent);
    expect(script()).toBeNull();

    saveCookieConsent(EVERYTHING_ALLOWED);
    expect(script()).not.toBeNull();
  });

  it.each([
    '/scans/cm5abc',
    '/scans/cm5abc/report',
    '/profiles',
    '/scan?profile=cm5abc',
    '/account',
    '/login',
    '/checkout/return?request_id=frcs_1&signature=s',
    '/unknown/customer.example',
    '/?reset_token=secret',
    '/?verify_email=secret',
    '/uk?sign_in_token=secret',
    '/?free_check_site=customer.example',
  ])('is not requested on %s', (path) => {
    open(`${SITE}${path}`);
    expect(script()).toBeNull();
  });
});

describe('counting', () => {
  it('counts each public page once', () => {
    open(`${SITE}/`);
    const { counted } = finishLoading();
    trackMetrilarkPageView();
    open(`${SITE}/uk/faq`);
    expect(counted).toEqual([`${SITE}/`, `${SITE}/uk/faq`]);
  });

  it('counts nothing in the workspace, and closes the page it came from', () => {
    open(`${SITE}/`);
    const { counted, tracker } = finishLoading();
    open(`${SITE}/scans/cm5abc`);
    trackMetrilarkPageView();
    expect(counted).toEqual([`${SITE}/`]);
    expect(tracker.track.mock.calls).toEqual([['pageview', { '': true }]]);

    open(`${SITE}/`);
    expect(counted).toHaveLength(2);
  });

  it('counts nothing when the visitor left for the workspace during the load', () => {
    open(`${SITE}/`);
    visit(`${SITE}/scans/cm5abc`);
    expect(finishLoading().counted).toEqual([]);
  });

  it('ends with the consent that allowed it, and starts again with a new one', () => {
    open(`${SITE}/`);
    const { tracker } = finishLoading();
    saveCookieConsent(NECESSARY_ONLY);
    expect(tracker.destroy).toHaveBeenCalledOnce();
    expect(window.metrilark).toBeUndefined();
    expect(script()).toBeNull();

    saveCookieConsent(EVERYTHING_ALLOWED);
    expect(finishLoading().counted).toEqual([`${SITE}/`]);
  });
});
