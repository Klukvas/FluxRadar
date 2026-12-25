import {
  NetworkError,
  RedirectLimitError,
  SsrfBlockedError,
  TimeoutError,
} from '@fluxradar/safe-fetch';
import type { PageSnapshot } from '@fluxradar/crawler';
import { describe, expect, it } from 'vitest';

import {
  MAX_SITEMAP_REQUESTS,
  REQUEST_LIMIT_REACHED,
  RequestMeter,
  countedFetch,
  defaultHealthProbes,
  homeTiming,
  isBotChallenge,
  limitSitemapRequests,
  llmsTxtCheck,
  networkReason,
  runHealthChecks,
  tlsReasonCode,
  verdictOfResponse,
} from './checks.ts';
import { checkerBlockedWording, ttfbMeasurementWording } from './finding-kinds.ts';
import { SITEMAP_LIMIT_REACHED, readHome } from './home-read.ts';
import { MAX_HEALTH_REQUESTS } from './summary.ts';
import {
  FIXED_NOW,
  HOME,
  HOME_HTML,
  PAGE_HTML,
  SITE,
  checkInput,
  fakeProbes,
  fakeTransport,
  healthySite,
  html,
  text,
  tlsSnapshot,
} from './test-support.ts';

const kinds = (findings: readonly { kind: string }[]) => findings.map((finding) => finding.kind);
const siteLevel = (findings: readonly { kind: string }[]) =>
  findings.filter((finding) => finding.kind !== 'page-rule');

describe('runHealthChecks: a healthy site', () => {
  it('reads home and key pages, checks robots, TLS, llms.txt and timing, and finds nothing site-level', async () => {
    const probes = fakeProbes(healthySite());
    const outcome = await runHealthChecks(checkInput(), probes);

    expect(outcome.status).toBe('completed');
    expect(siteLevel(outcome.findings)).toEqual([]);
    expect(outcome.summary.reachable).toBe(true);
    expect(outcome.summary.pages.map((page) => page.url)).toEqual([
      'https://smile.example/',
      'https://smile.example/implants',
      'https://smile.example/about',
    ]);
    expect(outcome.summary.pages[0]?.structuredDataTypes).toEqual(['Dentist']);
    expect(outcome.summary.keyPages).toEqual([
      'https://smile.example/implants',
      'https://smile.example/about',
    ]);
    expect(outcome.summary.keyPagesChanged).toEqual({ reason: 'first-run' });
    expect(outcome.summary.sitemapPaths).toEqual(['/about', '/implants']);
    expect(outcome.summary.aiCrawlers).toEqual({
      status: 'checked',
      blocked: [],
      trainingOnlyBlocked: [],
    });
    expect(outcome.summary.certificate).toEqual({
      status: 'checked',
      validTo: '2027-06-01T00:00:00.000Z',
      daysLeft: 131,
    });
    expect(outcome.summary.llmsTxt).toBe('present');
    expect(outcome.summary.directoryLinks).toEqual([
      { directoryKey: 'doc-ua', url: 'https://doc.ua/clinic/smile' },
    ]);
    expect(outcome.summary.requestCount).toBeLessThanOrEqual(MAX_HEALTH_REQUESTS);
    expect(probes.tlsCalls).toBe(1);
    expect(probes.sleeps).toEqual([]);
    // Every request is a plain GET or HEAD of the site itself: no rendering, no media probes.
    expect(probes.calls.every((call) => call.url.startsWith(SITE))).toBe(true);
    expect(new Set(probes.calls.map((call) => call.method))).toEqual(new Set(['GET', 'HEAD']));
  });

  it('reads exactly the key pages the previous run settled on', async () => {
    const probes = fakeProbes(healthySite());
    const outcome = await runHealthChecks(
      checkInput({
        previousKeyPages: ['https://smile.example/about'],
        previousSitemapPaths: ['/about', '/implants'],
      }),
      probes,
    );
    expect(outcome.summary.pages.map((page) => page.url)).toEqual([
      'https://smile.example/',
      'https://smile.example/about',
    ]);
    expect(outcome.summary.keyPages).toEqual(['https://smile.example/about']);
    expect(outcome.summary.keyPagesChanged).toBeNull();
    expect(probes.calls.some((call) => call.url === `${SITE}/implants`)).toBe(false);
  });

  it('a page that left the key-page set is read but neither judged nor listed as checked', async () => {
    const homeWithoutAbout = HOME_HTML.replace(' <a href="/about">About</a>', '');
    const sitemapWithoutAbout = text(
      200,
      `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${SITE}/implants</loc></url></urlset>`,
      'application/xml',
    );
    const probes = fakeProbes(
      healthySite({
        [HOME]: html(homeWithoutAbout),
        [`${SITE}/sitemap.xml`]: sitemapWithoutAbout,
        [`${SITE}/about`]: html('<html><body>No title, no description.</body></html>'),
      }),
    );
    const outcome = await runHealthChecks(
      checkInput({
        previousKeyPages: [`${SITE}/implants`, `${SITE}/about`],
        previousSitemapPaths: ['/about', '/implants'],
      }),
      probes,
    );
    expect(probes.calls.some((call) => call.url === `${SITE}/about`)).toBe(true);
    expect(outcome.summary.keyPagesChanged).toEqual({ reason: 'sitemap-changed' });
    expect(outcome.summary.retiredPages).toEqual([`${SITE}/about`]);
    expect(outcome.summary.pages.map((page) => page.url)).toEqual([HOME, `${SITE}/implants`]);
    const judgedUrls = outcome.findings.flatMap((finding) =>
      finding.kind === 'page-rule' ? [finding.url] : [],
    );
    expect(judgedUrls).not.toContain(`${SITE}/about`);
  });
});

describe('runHealthChecks: unavailability needs two failed attempts 30 s apart (P6)', () => {
  it('reports a 5xx twice as site-unavailable, with an unreachable run that asked nothing else', async () => {
    const probes = fakeProbes(healthySite({ [HOME]: text(503, 'down') }));
    const outcome = await runHealthChecks(checkInput(), probes);

    expect(outcome.status).toBe('unreachable');
    expect(outcome.findings).toEqual([
      { kind: 'site-unavailable', httpStatus: 503, reason: 'http-5xx' },
    ]);
    expect(probes.sleeps).toEqual([30_000]);
    expect(probes.calls.filter((call) => new URL(call.url).href === HOME)).toHaveLength(2);
    expect(probes.tlsCalls).toBe(0);
    expect(outcome.summary.reachable).toBe(false);
    expect(outcome.summary.pages).toEqual([
      {
        url: 'https://smile.example/',
        status: 503,
        isHtml: false,
        title: null,
        h1: null,
        structuredDataTypes: [],
      },
    ]);
  });

  it('does not call a site down when the second attempt answers', async () => {
    const probes = fakeProbes(
      healthySite({ [HOME]: [text(502, 'bad gateway'), html('<h1>Hi</h1>')] }),
    );
    const outcome = await runHealthChecks(checkInput(), probes);
    expect(kinds(outcome.findings)).not.toContain('site-unavailable');
    expect(outcome.status).toBe('partial');
    expect(outcome.summary.reachable).toBe(true);
  });

  it.each([
    ['a timeout', new TimeoutError(15_000), 'timeout'],
    [
      'a DNS failure',
      new NetworkError('safe-fetch: DNS resolution failed for host "smile.example"'),
      'dns',
    ],
    ['a refused connection', new NetworkError('safe-fetch: request failed'), 'connect'],
  ])('names %s as the network reason', async (_label, error, reason) => {
    const probes = fakeProbes(healthySite({ [HOME]: error }));
    const outcome = await runHealthChecks(checkInput(), probes);
    expect(outcome.status).toBe('unreachable');
    expect(outcome.findings).toEqual([{ kind: 'site-unavailable', httpStatus: null, reason }]);
  });

  it('throws, instead of blaming the site, when the egress proxy is what failed', async () => {
    const probes = fakeProbes(
      healthySite({
        [HOME]: new NetworkError('safe-fetch: egress proxy 10.0.0.1:3128 is unreachable'),
      }),
    );
    await expect(runHealthChecks(checkInput(), probes)).rejects.toThrow(/egress proxy/);
  });
});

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

    it('a 200 app shell with no heading that carries the Cloudflare script is an ordinary page', () => {
      expect(isBotChallenge({ status: 200, headers: {}, html: APP_SHELL })).toBe(false);
      expect(isBotChallenge({ headers: {}, html: APP_SHELL })).toBe(false);
    });

    it('a 503 home that carries the script is an unavailable site, not a blocked check', async () => {
      expect(verdictOfResponse({ status: 503, headers: {}, html: APP_SHELL })).toMatchObject({
        kind: 'failed',
        detail: { kind: 'site-unavailable', httpStatus: 503, reason: 'http-5xx' },
      });
      const probes = fakeProbes(healthySite({ [HOME]: text(503, APP_SHELL) }));
      const outcome = await runHealthChecks(checkInput(), probes);
      expect(outcome.status).toBe('unreachable');
      expect(kinds(outcome.findings)).toEqual(['site-unavailable']);
      expect(probes.sleeps).toHaveLength(1);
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

describe('runHealthChecks: robots', () => {
  it('raises robots-blocks-ai for search and user-fetch agents', async () => {
    const robots = text(
      200,
      'User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: ChatGPT-User\nDisallow: /\n\nUser-agent: *\nAllow: /\n',
    );
    const outcome = await runHealthChecks(
      checkInput(),
      fakeProbes(healthySite({ [`${SITE}/robots.txt`]: robots })),
    );
    expect(siteLevel(outcome.findings)).toEqual([
      {
        kind: 'robots-blocks-ai',
        agents: ['ChatGPT-User', 'OAI-SearchBot'],
        purposes: ['search', 'user-fetch'],
      },
    ]);
  });

  it('records a training-only block in the summary and raises nothing', async () => {
    const robots = text(200, 'User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n');
    const outcome = await runHealthChecks(
      checkInput(),
      fakeProbes(healthySite({ [`${SITE}/robots.txt`]: robots })),
    );
    expect(siteLevel(outcome.findings)).toEqual([]);
    expect(outcome.summary.aiCrawlers).toEqual({
      status: 'checked',
      blocked: [],
      trainingOnlyBlocked: ['GPTBot'],
    });
  });

  it('a missing robots.txt allows everyone; an unreadable one is not checked', async () => {
    const missing = await runHealthChecks(
      checkInput(),
      fakeProbes(healthySite({ [`${SITE}/robots.txt`]: text(404) })),
    );
    expect(missing.summary.aiCrawlers.status).toBe('checked');
    const broken = await runHealthChecks(
      checkInput(),
      fakeProbes(healthySite({ [`${SITE}/robots.txt`]: text(500) })),
    );
    expect(broken.summary.aiCrawlers.status).toBe('robots-unavailable');
  });
});

describe('runHealthChecks: TLS', () => {
  const inDays = (days: number) =>
    new Date(FIXED_NOW.getTime() + days * 24 * 60 * 60 * 1000 + 60_000).toUTCString();

  it.each([
    [13, true],
    [14, false],
    [15, false],
  ])('a certificate with %i days left warns: %s', async (days, warns) => {
    const outcome = await runHealthChecks(
      checkInput(),
      fakeProbes(healthySite(), { tls: tlsSnapshot({ validTo: inDays(days) }) }),
    );
    const expiring = outcome.findings.filter((finding) => finding.kind === 'certificate-expiring');
    expect(expiring.length === 1).toBe(warns);
    expect(outcome.summary.certificate.daysLeft).toBe(days);
  });

  it('an unauthorized certificate is invalid, with the node error code only', async () => {
    const outcome = await runHealthChecks(
      checkInput(),
      fakeProbes(healthySite(), {
        tls: tlsSnapshot({ authorized: false, authorizationError: 'CERT_HAS_EXPIRED' }),
      }),
    );
    expect(siteLevel(outcome.findings)).toEqual([
      { kind: 'certificate-invalid', reason: 'CERT_HAS_EXPIRED' },
    ]);
    expect(
      tlsReasonCode("Hostname/IP does not match certificate's altnames: DNS:other.example"),
    ).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
  });

  it('inspects the host the site is served from, on its own port', async () => {
    const plain = fakeProbes(healthySite());
    await runHealthChecks(checkInput(), plain);
    expect(plain.tlsTargets).toEqual([{ hostname: 'smile.example', port: undefined }]);

    const withPort = fakeProbes({});
    await runHealthChecks(checkInput({ origin: 'https://www.smile.example:8443' }), withPort);
    expect(withPort.tlsTargets).toEqual([{ hostname: 'www.smile.example', port: 8443 }]);
  });

  it('a local fixture is never inspected and reads as unverified', async () => {
    const probes = fakeProbes(healthySite());
    const outcome = await runHealthChecks(checkInput({ isLocalFixture: true }), probes);
    expect(probes.tlsCalls).toBe(0);
    expect(outcome.summary.certificate).toEqual({
      status: 'unverified',
      validTo: null,
      daysLeft: null,
    });
  });
});

describe('llmsTxtCheck: HEAD, then GET of at most 64 KiB, never off the site', () => {
  const at = `${SITE}/llms.txt`;

  it('is present on a plain-text 200 from HEAD alone', async () => {
    const transport = fakeTransport({ [at]: text(200, '# Smile') });
    expect(await llmsTxtCheck(SITE, transport.fetch)).toBe('present');
    expect(transport.calls).toEqual([{ url: at, method: 'HEAD' }]);
  });

  it('falls back to GET when HEAD is not answered plainly', async () => {
    const transport = fakeTransport({ [at]: [text(405), text(200, '# Smile')] });
    expect(await llmsTxtCheck(SITE, transport.fetch)).toBe('present');
    expect(transport.calls.map((call) => call.method)).toEqual(['HEAD', 'GET']);
  });

  it('is missing on 404, and on an app shell answering 200 with HTML', async () => {
    expect(await llmsTxtCheck(SITE, fakeTransport({ [at]: text(404) }).fetch)).toBe('missing');
    expect(await llmsTxtCheck(SITE, fakeTransport({ [at]: html('<html></html>') }).fetch)).toBe(
      'missing',
    );
  });

  it('follows a same-site redirect and refuses another site', async () => {
    const sameSite = fakeTransport({
      [at]: { status: 301, headers: { location: 'https://www.smile.example/llms.txt' } },
      'https://www.smile.example/llms.txt': text(200, '# Smile'),
    });
    expect(await llmsTxtCheck(SITE, sameSite.fetch)).toBe('present');
    const elsewhere = fakeTransport({
      [at]: { status: 302, headers: { location: 'https://cdn.other.example/llms.txt' } },
    });
    expect(await llmsTxtCheck(SITE, elsewhere.fetch)).toBe('missing');
    expect(elsewhere.calls.every((call) => call.url.startsWith(SITE))).toBe(true);
  });

  it('is unknown when the request fails', async () => {
    expect(await llmsTxtCheck(SITE, fakeTransport({ [at]: new TimeoutError(10_000) }).fetch)).toBe(
      'unknown',
    );
  });
});

describe('homeTiming', () => {
  it('is the median of 3 samples', async () => {
    const transport = fakeTransport({
      [HOME]: [
        { ...html('a'), timingMs: 1200 },
        { ...html('a'), timingMs: 400 },
        { ...html('a'), timingMs: 900 },
      ],
    });
    expect(await homeTiming(HOME, transport.fetch)).toBe(900);
    expect(transport.calls).toHaveLength(3);
  });

  it('is null without all three samples', async () => {
    const transport = fakeTransport({ [HOME]: [html('a'), new TimeoutError(10_000)] });
    expect(await homeTiming(HOME, transport.fetch)).toBeNull();
  });
});

describe('runHealthChecks: redirects on the home page', () => {
  it('reads a home behind 3 redirects (http, https, www, a language path)', async () => {
    const probes = fakeProbes(healthySite({ [HOME]: { ...html(HOME_HTML), redirectHops: 3 } }));
    const outcome = await runHealthChecks(checkInput(), probes);
    expect(outcome.status).toBe('completed');
    expect(kinds(outcome.findings)).not.toContain('site-unavailable');
    expect(outcome.summary.pages[0]).toMatchObject({ url: HOME, status: 200, isHtml: true });
    expect(probes.sleeps).toEqual([]);
  });

  it('a home past the redirect limit is not read and the run partial, never unavailable', async () => {
    const probes = fakeProbes(healthySite({ [HOME]: { ...html(HOME_HTML), redirectHops: 9 } }));
    const outcome = await runHealthChecks(checkInput(), probes);
    expect(outcome.status).toBe('partial');
    expect(kinds(outcome.findings)).not.toContain('site-unavailable');
    expect(kinds(outcome.findings)).not.toContain('page-rule');
    expect(probes.sleeps).toEqual([]);
    expect(outcome.summary.requestCount).toBeLessThanOrEqual(MAX_HEALTH_REQUESTS);
  });

  it('a re-try that runs past the redirect limit is not read either', async () => {
    const probes = fakeProbes(
      healthySite({ [HOME]: [text(503, 'busy'), { ...html(HOME_HTML), redirectHops: 9 }] }),
    );
    const outcome = await runHealthChecks(checkInput(), probes);
    expect(probes.sleeps).toEqual([30_000]);
    expect(outcome.status).toBe('partial');
    expect(kinds(outcome.findings)).not.toContain('site-unavailable');
  });

  it('times the home and asks llms.txt where an apex site is served from www', async () => {
    const WWW = 'https://www.smile.example';
    const probes = fakeProbes(
      healthySite({
        [HOME]: { ...html(HOME_HTML), redirectHops: 1, finalUrl: `${WWW}/` },
        [`${WWW}/`]: { ...html(HOME_HTML), timingMs: 250 },
        [`${WWW}/llms.txt`]: text(200, '# Smile\n'),
        [`${SITE}/llms.txt`]: { ...text(200, '# Smile\n'), redirectHops: 9 },
      }),
    );
    const outcome = await runHealthChecks(checkInput(), probes);
    const timed = probes.calls.filter((call) => call.url === `${WWW}/` && call.method === 'GET');
    expect(timed).toHaveLength(3);
    expect(outcome.summary.homeTtfbMs).toBe(250);
    expect(outcome.summary.llmsTxt).toBe('present');
    expect(probes.calls.some((call) => call.url === `${SITE}/llms.txt`)).toBe(false);
    expect(outcome.summary.requestCount).toBeLessThanOrEqual(MAX_HEALTH_REQUESTS);
  });
});

describe('the request limit', () => {
  it('counts every request and refuses the 26th', async () => {
    const meter = new RequestMeter();
    const fetch = countedFetch(fakeTransport({}).fetch, meter);
    for (let request = 0; request < MAX_HEALTH_REQUESTS; request += 1) await fetch(HOME);
    await expect(fetch(HOME)).rejects.toThrow(REQUEST_LIMIT_REACHED);
    expect(meter.count).toBe(25);
    expect(meter.limitReached).toBe(true);
  });

  it('counts the redirects a request follows, and allows only the ones the run has left', async () => {
    const meter = new RequestMeter();
    const transport = fakeTransport({ [HOME]: { ...html('a'), redirectHops: 2 } });
    const fetch = countedFetch(transport.fetch, meter);
    for (let request = 0; request < 8; request += 1) await fetch(HOME);
    expect(meter.count).toBe(24);
    expect(meter.limitReached).toBe(false);

    await expect(fetch(HOME)).rejects.toBeInstanceOf(RedirectLimitError);
    expect(meter.count).toBe(25);
    expect(meter.limitReached).toBe(true);
    expect(transport.calls.map((call) => call.maxRedirects)).toEqual([5, 5, 5, 5, 5, 5, 5, 3, 0]);
    await expect(fetch(HOME)).rejects.toThrow(REQUEST_LIMIT_REACHED);
  });

  it('times the home page even when the crawl used its whole share and llms.txt wanders', async () => {
    const pagePaths = Array.from({ length: 10 }, (_, index) => `/p${String(index)}`);
    const links = pagePaths.map((path) => `<a href="${path}">Service ${path}</a>`).join(' ');
    const sitemap = pagePaths.map((path) => `<url><loc>${SITE}${path}</loc></url>`).join('');
    const redirect = (to: string) => ({ status: 302, headers: { location: `${SITE}${to}` } });
    const probes = fakeProbes({
      ...healthySite({
        [HOME]: html(`<html><head><title>Smile</title></head><body>${links}</body></html>`),
        [`${SITE}/sitemap.xml`]: text(
          200,
          `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemap}</urlset>`,
          'application/xml',
        ),
        [`${SITE}/llms.txt`]: redirect('/a'),
        [`${SITE}/a`]: redirect('/b'),
        [`${SITE}/b`]: text(405),
      }),
      ...Object.fromEntries(
        pagePaths.map((path) => [`${SITE}${path}`, { ...html(PAGE_HTML), redirectHops: 1 }]),
      ),
    });
    const outcome = await runHealthChecks(checkInput(), probes);

    // robots, sitemap and home, then 7 pages at 2 requests each: the crawl's 17.
    const pageReads = probes.calls.filter((call) => /\/p\d$/.test(call.url));
    expect(pageReads).toHaveLength(7);
    expect(outcome.summary.homeTtfbMs).toBe(100);
    expect(outcome.summary.requestCount).toBe(MAX_HEALTH_REQUESTS);
    expect(outcome.summary.llmsTxt).toBe('unknown');
    expect(outcome.status).toBe('partial');
  });

  it('reads at most four sitemap files, so a large index leaves the home page and key pages their requests', async () => {
    const children = Array.from(
      { length: 30 },
      (_, index) => `${SITE}/sitemap-${String(index)}.xml`,
    );
    const routes = Object.fromEntries(
      children.map((url, index) => [
        url,
        text(
          200,
          `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${SITE}/p${String(index)}</loc></url></urlset>`,
          'application/xml',
        ),
      ]),
    );
    const index = `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${children
      .map((url) => `<sitemap><loc>${url}</loc></sitemap>`)
      .join('')}</sitemapindex>`;
    const probes = fakeProbes(
      healthySite({
        ...routes,
        [`${SITE}/sitemap.xml`]: text(200, index, 'application/xml'),
      }),
    );
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: [`${SITE}/implants`, `${SITE}/about`] }),
      probes,
    );
    const sitemapReads = probes.calls.filter((call) => /sitemap/.test(call.url));
    expect(sitemapReads).toHaveLength(MAX_SITEMAP_REQUESTS);
    expect(outcome.status).toBe('completed');
    expect(outcome.summary.pages.map((page) => page.url)).toEqual([
      HOME,
      `${SITE}/implants`,
      `${SITE}/about`,
    ]);
    expect(outcome.summary.requestCount).toBeLessThanOrEqual(MAX_HEALTH_REQUESTS);
  });
});

describe('sitemap files are told by what the crawler fetches, not by how the address looks', () => {
  const index = (children: readonly string[]) =>
    `<?xml version="1.0"?><sitemapindex>${children
      .map((url) => `<sitemap><loc>${url}</loc></sitemap>`)
      .join('')}</sitemapindex>`;

  async function readsAllowed(
    routes: Parameters<typeof fakeTransport>[0],
    urls: readonly string[],
  ): Promise<number> {
    const fetch = limitSitemapRequests(fakeTransport(routes).fetch);
    let allowed = 0;
    for (const url of urls) {
      try {
        await fetch(url);
        allowed += 1;
      } catch (error) {
        expect((error as Error).message).toBe(SITEMAP_LIMIT_REACHED);
      }
    }
    return allowed;
  }

  it('counts the sitemaps robots.txt declares, whatever their path or extension', async () => {
    const declared = [
      `${SITE}/sitemap.php`,
      `${SITE}/sitemap/`,
      `${SITE}/sitemap.txt`,
      `${SITE}/index.php?sitemap=1`,
      `${SITE}/maps/main`,
      `${SITE}/maps/extra`,
    ];
    const routes = {
      [`${SITE}/robots.txt`]: text(200, declared.map((url) => `Sitemap: ${url}`).join('\n')),
      ...Object.fromEntries(declared.map((url) => [url.replace(/\?.*/, ''), text(200, '')])),
    };
    const allowed = await readsAllowed(routes, [`${SITE}/robots.txt`, ...declared]);
    expect(allowed).toBe(1 + MAX_SITEMAP_REQUESTS);
  });

  it('counts the probed /sitemap.xml and the children of a sitemap index', async () => {
    const children = Array.from({ length: 6 }, (_, n) => `${SITE}/map-${String(n)}.php`);
    const routes = {
      [`${SITE}/robots.txt`]: text(404),
      [`${SITE}/sitemap.xml`]: text(200, index(children), 'application/xml'),
    };
    const allowed = await readsAllowed(routes, [
      `${SITE}/robots.txt`,
      `${SITE}/sitemap.xml`,
      ...children,
    ]);
    expect(allowed).toBe(1 + MAX_SITEMAP_REQUESTS);
  });

  it('never counts an ordinary page named like a sitemap, nor the pages a urlset lists', async () => {
    const pages = [
      `${SITE}/sitemap`,
      `${SITE}/uk/sitemap/`,
      `${SITE}/html-sitemap`,
      `${SITE}/sitemap.html`,
      `${SITE}/map-0.php`,
      `${SITE}/sitemap-page`,
      `${SITE}/sitemap`,
    ];
    const routes = {
      [`${SITE}/robots.txt`]: text(200, `Sitemap: ${SITE}/sitemap.xml`),
      [`${SITE}/sitemap.xml`]: text(
        200,
        `<urlset><url><loc>${SITE}/sitemap.html</loc></url></urlset>`,
        'application/xml',
      ),
    };
    const allowed = await readsAllowed(routes, [
      `${SITE}/robots.txt`,
      `${SITE}/sitemap.xml`,
      ...pages,
    ]);
    expect(allowed).toBe(2 + pages.length);
  });
});

describe('runHealthChecks: a page refused by the sitemap limit', () => {
  it('is stopped by us: not listed, no site finding, and the run is partial', async () => {
    const declared = ['a', 'b', 'c', 'd'].map((name) => `${SITE}/map-${name}.php`);
    const probes = fakeProbes(
      healthySite({
        [`${SITE}/robots.txt`]: text(
          200,
          `User-agent: *\nAllow: /\n${declared.map((url) => `Sitemap: ${url}`).join('\n')}\n`,
        ),
        ...Object.fromEntries(declared.map((url) => [url, text(200, '<urlset></urlset>')])),
      }),
    );
    // The fifth read of a declared sitemap address is the key page seed `map-a.php`.
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: [declared[0] ?? '', `${SITE}/about`] }),
      probes,
    );
    expect(outcome.status).toBe('partial');
    expect(kinds(outcome.findings)).not.toContain('site-unavailable');
    expect(outcome.summary.pages.map((page) => page.url)).not.toContain(declared[0]);
    expect(outcome.summary.pages.find((page) => page.url === `${SITE}/about`)?.isHtml).toBe(true);
    expect(probes.calls.filter((call) => declared.includes(call.url))).toHaveLength(
      MAX_SITEMAP_REQUESTS,
    );
  });

  it('reads a home refused by the sitemap limit as not read, with no second attempt', async () => {
    const refused: PageSnapshot = {
      requestedUrl: HOME,
      normalizedUrl: HOME,
      depth: 0,
      finalUrl: HOME,
      status: 0,
      headers: {},
      redirectChain: [],
      html: null,
      contentType: null,
      timingMs: 0,
      truncated: false,
      fetchError: SITEMAP_LIMIT_REACHED,
    };
    const probes = fakeProbes(healthySite());
    const read = await readHome({ origin: SITE }, probes, probes.fetch, [refused]);
    expect(read.verdict).toEqual({ kind: 'not-read' });
    expect(read.retried).toBe(false);
    expect(probes.sleeps).toEqual([]);
  });
});

describe('runHealthChecks: HTML pages named like a sitemap', () => {
  it('reads /sitemap, /uk/sitemap and /html-sitemap as ordinary pages, never refused as sitemap files', async () => {
    const paths = ['/sitemap', '/uk/sitemap', '/html-sitemap', '/en/sitemap', '/about-sitemap'];
    const probes = fakeProbes(
      healthySite(Object.fromEntries(paths.map((path) => [`${SITE}${path}`, html(PAGE_HTML)]))),
    );
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: paths.map((path) => `${SITE}${path}`) }),
      probes,
    );
    expect(outcome.status).toBe('completed');
    for (const path of paths) {
      const page = outcome.summary.pages.find((candidate) => candidate.url === `${SITE}${path}`);
      expect(page).toMatchObject({ status: 200, isHtml: true, title: 'Page' });
    }
  });
});

describe('the SSRF guard and loopback', () => {
  it('refuses loopback unless the QA origin map pointed the run there', async () => {
    const refused = defaultHealthProbes({
      proxy: null,
      allowLoopback: false,
      now: () => FIXED_NOW,
    });
    const error = await refused.fetch('http://127.0.0.1:9/').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SsrfBlockedError);
    expect(networkReason(error)).toBe('blocked-by-guard');

    const allowed = defaultHealthProbes({ proxy: null, allowLoopback: true, now: () => FIXED_NOW });
    const other = await allowed
      .fetch('http://127.0.0.1:9/', { timeoutMs: 2_000 })
      .catch((caught: unknown) => caught);
    expect(other).not.toBeInstanceOf(SsrfBlockedError);
  });

  it('refuses a private address even for a mapped run', async () => {
    const probes = defaultHealthProbes({ proxy: null, allowLoopback: true, now: () => FIXED_NOW });
    const error = await probes.fetch('http://10.0.0.1/').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SsrfBlockedError);
  });
});
