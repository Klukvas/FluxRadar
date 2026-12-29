// Refused checks and bot challenges: what counts as an interstitial, on which status, and what a
// run does with one (checker-blocked or unread, never an unavailable site).

import { describe, expect, it } from 'vitest';

import { isBotChallenge, runHealthChecks, verdictOfResponse } from './checks.ts';
import { checkerBlockedWording, ttfbMeasurementWording } from './finding-kinds.ts';
import {
  HOME,
  PAGE_HTML,
  SITE,
  checkInput,
  fakeProbes,
  healthySite,
  html,
  text,
} from './test-support.ts';

const kinds = (findings: readonly { kind: string }[]) => findings.map((finding) => finding.kind);
const siteLevel = (findings: readonly { kind: string }[]) =>
  findings.filter((finding) => finding.kind !== 'page-rule');

describe('runHealthChecks: a refused check is checker-blocked, never unavailable', () => {
  it.each([403, 429, 451])('HTTP %i', async (status) => {
    const probes = fakeProbes(healthySite({ [HOME]: text(status, 'no') }));
    const outcome = await runHealthChecks(checkInput(), probes);
    expect(siteLevel(outcome.findings)).toEqual([
      { kind: 'checker-blocked', httpStatus: status, reason: 'http-status' },
    ]);
    expect(kinds(outcome.findings)).not.toContain('site-unavailable');
    expect(outcome.status).toBe('partial');
    expect(probes.sleeps).toEqual([]);
    expect(outcome.summary.homeTtfbMs).toBeNull();
  });

  it('a bot challenge page, on 200 or behind a 503', async () => {
    const challenge = html(
      '<html><head><title>Just a moment...</title></head><body></body></html>',
    );
    const onOk = await runHealthChecks(
      checkInput(),
      fakeProbes(healthySite({ [HOME]: challenge })),
    );
    expect(siteLevel(onOk.findings)).toEqual([
      { kind: 'checker-blocked', httpStatus: null, reason: 'bot-challenge' },
    ]);
    const behind503 = await runHealthChecks(
      checkInput(),
      fakeProbes(
        healthySite({
          [HOME]: { status: 503, body: '', headers: { 'cf-mitigated': 'challenge' } },
        }),
      ),
    );
    expect(siteLevel(behind503.findings)).toEqual([
      { kind: 'checker-blocked', httpStatus: null, reason: 'bot-challenge' },
    ]);
  });

  it('a 200 challenge on the home judges no page: no page rules, nothing listed as 200 + HTML', async () => {
    const challenge = html(
      '<html><head><title>Just a moment...</title></head><body><a href="/implants">x</a></body></html>',
    );
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: [`${SITE}/implants`, `${SITE}/about`] }),
      fakeProbes(healthySite({ [HOME]: challenge })),
    );
    expect(outcome.status).toBe('partial');
    expect(kinds(outcome.findings)).not.toContain('page-rule');
    expect(outcome.summary.pages.length).toBeGreaterThan(0);
    expect(outcome.summary.pages.every((page) => !page.isHtml)).toBe(true);
    expect(outcome.summary.pages.every((page) => page.structuredDataTypes.length === 0)).toBe(true);
    expect(outcome.summary.keyPages).toEqual([`${SITE}/implants`, `${SITE}/about`]);
  });

  it('a key page that is a challenge is not judged, while the others are', async () => {
    const challenge = html(
      '<html><head><title>Just a moment...</title></head><body></body></html>',
    );
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: [`${SITE}/implants`, `${SITE}/about`] }),
      fakeProbes(healthySite({ [`${SITE}/implants`]: challenge })),
    );
    const implants = outcome.summary.pages.find((page) => page.url === `${SITE}/implants`);
    const about = outcome.summary.pages.find((page) => page.url === `${SITE}/about`);
    expect(implants).toMatchObject({ status: 200, isHtml: false, title: null });
    expect(about).toMatchObject({ status: 200, isHtml: true, title: 'Page' });
    // The page was not read as the site's own, so the run did not see everything.
    expect(outcome.status).toBe('partial');
    const ruleUrls = outcome.findings.flatMap((finding) =>
      finding.kind === 'page-rule' ? [finding.url] : [],
    );
    expect(ruleUrls).not.toContain(`${SITE}/implants`);
    expect(outcome.summary.keyPages).toEqual([`${SITE}/implants`, `${SITE}/about`]);
  });

  it('a key page past our own redirect cap is not read and the run is partial', async () => {
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: [`${SITE}/implants`, `${SITE}/about`] }),
      fakeProbes(healthySite({ [`${SITE}/implants`]: { ...html(PAGE_HTML), redirectHops: 9 } })),
    );
    expect(outcome.status).toBe('partial');
    expect(kinds(outcome.findings)).not.toContain('site-unavailable');
    expect(outcome.summary.pages.find((page) => page.url === `${SITE}/about`)?.isHtml).toBe(true);
  });

  it.each([
    ['DDoS-Guard', '<html><head><title>DDoS-Guard</title></head><body></body></html>'],
    [
      'DDoS-Guard script',
      '<html><body><script src="/.well-known/ddos-guard/js-challenge/index.js"></script></body></html>',
    ],
    [
      'Cloudflare attention page',
      '<html><head><title>Attention Required! | Cloudflare</title></head></html>',
    ],
    [
      'Cloudflare check',
      '<html><body>Checking your browser before accessing smile.example</body></html>',
    ],
    ['Sucuri', '<html><body>Access Denied - Sucuri Website Firewall</body></html>'],
    ['Imperva', '<html><body>Incapsula incident ID: 123-456</body></html>'],
    [
      'Imperva JavaScript',
      '<html><body><iframe id="main-iframe" src="/_Incapsula_Resource?CWUDNSAI=23&xinfo=9-1" width="100%">Request unsuccessful.</iframe></body></html>',
    ],
  ])('reads a %s interstitial as a bot challenge', (_name, page) => {
    expect(isBotChallenge({ headers: {}, html: page })).toBe(true);
  });

  it.each([
    [
      'DDoS-Guard-fronted page',
      '<html><head><title>Clinic</title><script src="/.well-known/ddos-guard/check?context=free_splash"></script></head><body><h1>Clinic</h1><p>Implants.</p></body></html>',
    ],
    [
      'page with a Sucuri seal',
      '<html><head><title>Clinic</title></head><body><h1>Clinic</h1><a href="https://sucuri.net/privacy-policy">Sucuri Website Firewall</a></body></html>',
    ],
    [
      'blog post about bot checks',
      `<html><head><title>Why sites ask</title></head><body><h1>Why sites ask</h1><p>${'Some sites show "Verifying you are human" before the page. '.repeat(3)}</p></body></html>`,
    ],
    [
      'Cloudflare-fronted page with the challenge-platform script',
      '<html><head><title>Clinic</title></head><body><h1>Clinic</h1><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></body></html>',
    ],
  ])('does not read an ordinary 200 %s as a challenge', (_name, page) => {
    expect(isBotChallenge({ status: 200, headers: {}, html: page })).toBe(false);
  });

  it('reads a vendor text marker as a challenge on a refusal even when the page has a heading', () => {
    const page = '<html><body><h1>Access denied</h1>Sucuri Website Firewall</body></html>';
    expect(isBotChallenge({ status: 403, headers: {}, html: page })).toBe(true);
    expect(isBotChallenge({ status: 200, headers: {}, html: page })).toBe(false);
  });

  it('does not read an ordinary page that merely uses a bot-protection vendor as a challenge', () => {
    const page =
      '<html><head><title>Contact</title><script src="https://www.google.com/recaptcha/api.js"></script></head><body>Contact us. Protected by Cloudflare.</body></html>';
    expect(isBotChallenge({ headers: {}, html: page })).toBe(false);
  });

  describe('a vendor script on a page it merely fronts is never a challenge on its own', () => {
    const CLOUDFLARE_JSD =
      '<script>(function(){var s=document.createElement("script");s.src="/cdn-cgi/challenge-platform/scripts/jsd/main.js";document.head.appendChild(s)})()</script>';
    const APP_SHELL = `<!doctype html><html><head><title>Clinic</title></head><body><div id="root"></div>${CLOUDFLARE_JSD}</body></html>`;

    const SHELLS = [
      ['the Cloudflare script', APP_SHELL],
      [
        'the Cloudflare per-page JSD script',
        APP_SHELL.replace('/challenge-platform/scripts/', '/challenge-platform/h/b/scripts/'),
      ],
    ] as const;

    it.each(SHELLS)(
      'a 200 app shell with no heading that carries %s is an ordinary page',
      (_name, shell) => {
        expect(isBotChallenge({ status: 200, headers: {}, html: shell })).toBe(false);
        expect(isBotChallenge({ headers: {}, html: shell })).toBe(false);
      },
    );

    it.each(SHELLS)(
      'a 503 home that carries %s is an unavailable site, not a blocked check',
      async (_name, shell) => {
        expect(verdictOfResponse({ status: 503, headers: {}, html: shell })).toMatchObject({
          kind: 'failed',
          detail: { kind: 'site-unavailable', httpStatus: 503, reason: 'http-5xx' },
        });
        const probes = fakeProbes(healthySite({ [HOME]: text(503, shell) }));
        const outcome = await runHealthChecks(checkInput(), probes);
        expect(outcome.status).toBe('unreachable');
        expect(kinds(outcome.findings)).toEqual(['site-unavailable']);
        expect(probes.sleeps).toHaveLength(1);
      },
    );

    it('reads the Cloudflare challenge orchestrator on a refusal', () => {
      const page =
        '<html><body><h1>Wait</h1><script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script></body></html>';
      expect(isBotChallenge({ status: 503, headers: {}, html: page })).toBe(true);
      expect(isBotChallenge({ status: 200, headers: {}, html: page })).toBe(false);
    });

    const orchestrator = (heading: string) =>
      `<html><body>${heading}<script src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1"></script></body></html>`;

    it.each([
      ['the crawl', 'text/html; charset=utf-8', 0],
      // A body not labelled HTML is judged only once the re-try has looked at it.
      ['the re-try', 'text/plain', 1],
    ])(
      'reads the orchestrator under any letter: a 503 challenge is a blocked check, seen by %s',
      async (_reader, contentType, sleeps) => {
        const probes = fakeProbes(
          healthySite({ [HOME]: text(503, orchestrator(''), contentType) }),
        );
        const outcome = await runHealthChecks(checkInput(), probes);
        expect(siteLevel(outcome.findings)).toEqual([
          { kind: 'checker-blocked', httpStatus: null, reason: 'bot-challenge' },
        ]);
        expect(probes.sleeps).toHaveLength(sleeps);
      },
    );

    const refusedWith = (path: string) => ({
      status: 503,
      headers: {},
      html: `<html><body><h1>Wait</h1><script src="${path}"></script></body></html>`,
    });

    it.each([
      '/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1',
      '/cdn-cgi/challenge-platform/h/b2/orchestrate/jsch/v1',
      '/cdn-cgi/challenge-platform/orchestrate/chl_page/v1',
    ])('reads %s as a challenge', (path) => {
      expect(isBotChallenge(refusedWith(path))).toBe(true);
    });

    it.each([
      '/cdn-cgi/challenge-platform/h//orchestrate/chl_page/v1',
      '/cdn-cgi/challenge-platform/h/g/x/orchestrate/chl_page/v1',
      '/cdn-cgi/challenge-platform/scripts/jsd/main.js',
    ])('does not read %s as a challenge', (path) => {
      expect(isBotChallenge(refusedWith(path))).toBe(false);
    });

    it('a 200 page with a heading that carries the orchestrator is an ordinary page', () => {
      const page = orchestrator('<h1>Clinic</h1>');
      expect(isBotChallenge({ status: 200, headers: {}, html: page })).toBe(false);
    });

    it('a page that only mentions /cdn-cgi/ elsewhere is not a challenge', () => {
      const page =
        '<html><body><a href="/cdn-cgi/l/email-protection">Mail</a><script src="/cdn-cgi/scripts/orchestrate/x.js"></script></body></html>';
      for (const status of [200, 403, 503]) {
        expect(isBotChallenge({ status, headers: {}, html: page })).toBe(false);
      }
    });

    const INCIDENT_PAGE =
      '<html><body><h1>Error</h1><p>Incapsula incident ID: 123-456</p></body></html>';

    it.each([500, 502, 503, 522])(
      'an Imperva incident id on a %i is an unavailable site, not a blocked check',
      (status) => {
        expect(verdictOfResponse({ status, headers: {}, html: INCIDENT_PAGE })).toMatchObject({
          kind: 'failed',
          detail: { kind: 'site-unavailable', httpStatus: status, reason: 'http-5xx' },
        });
      },
    );

    it.each([401, 403, 429])('an Imperva incident id on a %i is a bot challenge', (status) => {
      expect(isBotChallenge({ status, headers: {}, html: INCIDENT_PAGE })).toBe(true);
    });

    it('reads the Imperva challenge frame as a challenge on a 5xx', () => {
      const page =
        '<html><body><iframe src="/_Incapsula_Resource?CWUDNSAI=23&incident_id=123">Incapsula incident ID: 123</iframe></body></html>';
      expect(isBotChallenge({ status: 503, headers: {}, html: page })).toBe(true);
    });

    const VENDOR_NAMES = [
      ['the Sucuri firewall name', '<p>Sucuri Website Firewall</p>'],
      ['the DDoS-Guard title', '<title>DDoS-Guard</title>'],
    ] as const;

    it.each(VENDOR_NAMES)(
      'a 5xx page with %s is an unavailable site, and a refusal with it is blocked',
      (_name, snippet) => {
        const page = `<html><head></head><body>${snippet}</body></html>`;
        for (const status of [500, 503, 522]) {
          expect(verdictOfResponse({ status, headers: {}, html: page })).toMatchObject({
            kind: 'failed',
            detail: { reason: 'http-5xx' },
          });
        }
        expect(isBotChallenge({ status: 403, headers: {}, html: page })).toBe(true);
        expect(isBotChallenge({ headers: {}, html: page })).toBe(true);
      },
    );

    it.each([
      ['the Sucuri cookie script', "<script>var sucuri_cloudproxy_js='';</script>", {}],
      [
        'the DDoS-Guard challenge script',
        '<script src="/.well-known/ddos-guard/js-challenge/i.js">',
        {},
      ],
      ['the Imperva challenge frame', '<iframe src="/_Incapsula_Resource?CWUDNSAI=23">', {}],
      ['the Cloudflare header', '', { 'cf-mitigated': 'challenge' }],
      [
        'the Cloudflare orchestrator',
        '<script src="/cdn-cgi/challenge-platform/h/g/orchestrate/x">',
        {},
      ],
    ])('reads %s as a challenge on every status', (_name, snippet, headers) => {
      const page = `<html><body>${snippet}</body></html>`;
      for (const status of [200, 403, 503]) {
        expect(isBotChallenge({ status, headers, html: page })).toBe(true);
      }
    });

    it('a 404 key page that carries the Incapsula resource is not a challenge', () => {
      const page =
        '<html><head><title>Not found</title></head><body><script src="/_Incapsula_Resource?SWJIYLWA=1"></script></body></html>';
      expect(isBotChallenge({ status: 404, headers: {}, html: page })).toBe(false);
      expect(isBotChallenge({ status: 200, headers: {}, html: page })).toBe(false);
    });

    it.each([
      [
        'the DDoS-Guard check script',
        '<script src="https://check.ddos-guard.net/check.js"></script>',
      ],
      ['the Sucuri seal', '<a href="https://sucuri.net/privacy-policy">Sucuri</a>'],
      ['the Akamai error host', '<img src="https://errors.edgesuite.net/logo.png">'],
    ])('does not read %s as a challenge, on any status', (_name, snippet) => {
      const page = `<html><body>${snippet}</body></html>`;
      for (const status of [200, 404, 500, 503]) {
        expect(isBotChallenge({ status, headers: {}, html: page })).toBe(false);
      }
    });

    it('reads challenge-only text on a refusal or a 5xx, whatever the page has', () => {
      const page = '<html><body><h1>Wait</h1><p>Please stand by. cf-chl-bypass</p></body></html>';
      expect(isBotChallenge({ status: 503, headers: {}, html: page })).toBe(true);
      expect(isBotChallenge({ status: 403, headers: {}, html: page })).toBe(true);
      expect(isBotChallenge({ status: 200, headers: {}, html: page })).toBe(false);
    });

    it('reads the Cloudflare challenge options on a small document without a heading', () => {
      const page = '<html><body><script>window._cf_chl_opt={cvId:"3"};</script></body></html>';
      expect(isBotChallenge({ status: 200, headers: {}, html: page })).toBe(true);
    });

    it('reads a Sucuri JavaScript challenge on a 200, even with a heading', () => {
      const page =
        "<html><head><title>You are being redirected...</title></head><body><h1>One moment</h1><script>var s={},sucuri_cloudproxy_js='',u;</script></body></html>";
      expect(isBotChallenge({ status: 200, headers: {}, html: page })).toBe(true);
    });

    it('reads an AWS WAF 202 as a challenge, and the same script on a 200 as an ordinary page', () => {
      const page =
        '<html><head><script src="https://abc.token.awswaf.com/abc/challenge.js"></script></head><body><h1>Clinic</h1><script>AwsWafIntegration.getToken()</script></body></html>';
      expect(isBotChallenge({ status: 202, headers: {}, html: page })).toBe(true);
      expect(isBotChallenge({ status: 200, headers: {}, html: page })).toBe(false);
      expect(
        isBotChallenge({
          status: 202,
          headers: {},
          html: '<html><body><script>document.cookie="aws-waf-token=1"</script></body></html>',
        }),
      ).toBe(true);
    });

    const WAF_CAPTCHA =
      '<html><head><title>Human Verification</title><script src="https://abc.eu-west-1.captcha.awswaf.com/abc/captcha.js"></script></head><body><h1>Confirm</h1></body></html>';

    it('reads an AWS WAF CAPTCHA on 405 or 202, and the same widget on a 200 as ordinary', () => {
      expect(isBotChallenge({ status: 405, headers: {}, html: WAF_CAPTCHA })).toBe(true);
      expect(isBotChallenge({ status: 202, headers: {}, html: WAF_CAPTCHA })).toBe(true);
      expect(isBotChallenge({ status: 200, headers: {}, html: WAF_CAPTCHA })).toBe(false);
    });

    it('a home answered with an AWS WAF CAPTCHA on 405 is a blocked check', async () => {
      const captcha = { ...html(WAF_CAPTCHA), status: 405 };
      const outcome = await runHealthChecks(
        checkInput(),
        fakeProbes(healthySite({ [HOME]: captcha })),
      );
      expect(siteLevel(outcome.findings)).toEqual([
        { kind: 'checker-blocked', httpStatus: null, reason: 'bot-challenge' },
      ]);
      expect(outcome.status).toBe('partial');
    });
  });

  it('keeps the pinned wording', () => {
    expect(checkerBlockedWording(403)).toBe(
      'Our weekly check was blocked (HTTP 403). Visitors may be fine, but assistant crawlers may be blocked too.',
    );
    expect(ttfbMeasurementWording('Ukraine, Kyiv')).toBe(
      'home page response time, measured weekly from Ukraine, Kyiv',
    );
  });
});
