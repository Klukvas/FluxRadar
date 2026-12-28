import { NetworkError, SsrfBlockedError, TimeoutError } from '@fluxradar/safe-fetch';
import { describe, expect, it } from 'vitest';

import {
  defaultHealthProbes,
  homeTiming,
  llmsTxtCheck,
  networkReason,
  runHealthChecks,
  tlsReasonCode,
} from './checks.ts';
import { diffRun } from './diff.ts';
import { HEALTH_KIND_SEVERITY, healthFingerprint } from './finding-kinds.ts';
import { MAX_HEALTH_REQUESTS, MAX_KEY_PAGES, pageOutsideKeySet } from './summary.ts';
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

describe('runHealthChecks: a key page that redirects to the home page', () => {
  const previousKeyPages = [`${SITE}/implants`, `${SITE}/about`];
  const WWW = 'https://www.smile.example';
  const toHome = (finalUrl: string) => ({ ...html(HOME_HTML), finalUrl, redirectHops: 1 });
  const onWww = { [HOME]: toHome(`${WWW}/`) };

  it.each([
    ['the home address', {}, HOME],
    ['where the home page is served', onWww, `${WWW}/`],
    ['the saved address of a home served on www', onWww, HOME],
  ])('is replaced, never listed as a second home page: %s', async (_name, routes, finalUrl) => {
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages }),
      fakeProbes(healthySite({ ...routes, [`${SITE}/about`]: toHome(finalUrl) })),
    );

    expect(outcome.summary.pages.map((page) => page.url)).toEqual([HOME, `${SITE}/implants`]);
    // A home served on www frees the slot for a www candidate, so only these two are pinned.
    expect(outcome.summary.keyPages).toContain(`${SITE}/implants`);
    expect(outcome.summary.keyPages).not.toContain(`${SITE}/about`);
    expect(outcome.summary.keyPagesChanged).toEqual({ reason: 'page-failed' });
    expect(outcome.summary.retiredPages).toContain(`${SITE}/about`);
  });

  it('is never picked on a first run', async () => {
    const outcome = await runHealthChecks(
      checkInput(),
      fakeProbes(healthySite({ [`${SITE}/about`]: toHome(HOME) })),
    );

    expect(outcome.summary.keyPages).toEqual([`${SITE}/implants`]);
  });

  it('closes the findings it had as retired', async () => {
    const about = `${SITE}/about`;
    const week = async (routes: Parameters<typeof healthySite>[0], id: string, day: number) => {
      const outcome = await runHealthChecks(
        checkInput({ previousKeyPages }),
        fakeProbes(healthySite(routes)),
      );
      const findings = new Map(
        outcome.findings.map((detail) => [
          healthFingerprint('site-1', detail),
          { severity: HEALTH_KIND_SEVERITY[detail.kind], detail },
        ]),
      );
      const finishedAt = new Date(Date.UTC(2027, 0, day));
      return {
        run: { id, status: outcome.status, summary: outcome.summary, finishedAt },
        findings,
      };
    };
    const untitled = html('<html><body><h1>About</h1></body></html>');
    const first = await week({ [about]: untitled }, 'run-1', 4);
    const second = await week({ [about]: toHome(HOME) }, 'run-2', 11);
    const opened = healthFingerprint('site-1', {
      kind: 'page-rule',
      ruleId: 'SEO-ONPAGE-001',
      url: about,
    });

    expect([...first.findings.keys()]).toContain(opened);
    expect(diffRun([first], second).retired).toContain(opened);
    expect(pageOutsideKeySet(second.run.summary, about)).toBe(true);
  });

  it.each([
    ['is a stored key page', [`${SITE}/implants`, `${SITE}/uk`]],
    ['is linked from the home page', [`${SITE}/implants`, `${SITE}/gone`]],
  ])('never keeps the address the home page is served at when it %s', async (_name, stored) => {
    const served = {
      ...toHome(`${SITE}/uk`),
      body: HOME_HTML.replace('<h1>', '<a href="/uk">UK</a><h1>'),
    };
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: stored }),
      fakeProbes(healthySite({ [HOME]: served, [`${SITE}/uk`]: html(PAGE_HTML) })),
    );

    expect(outcome.summary.keyPages).toContain(`${SITE}/implants`);
    expect(outcome.summary.keyPages).not.toContain(`${SITE}/uk`);
    expect(outcome.summary.retiredPages).toContain(stored[1]);
  });

  it.each([
    [
      'the home page it leads to is no page',
      text(404, 'not found'),
      { status: 503, finalUrl: HOME, redirectHops: 1 },
    ],
    [
      'the home page is a bot challenge',
      html('<html><head><title>Just a moment...</title></head></html>'),
      toHome(HOME),
    ],
  ])('stays in the set when %s', async (_name, home, about) => {
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages }),
      fakeProbes(healthySite({ [HOME]: home, [`${SITE}/about`]: about })),
    );

    expect(outcome.summary.keyPages).toEqual(previousKeyPages);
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

describe('runHealthChecks: key pages saved on the www host', () => {
  const WWW = 'https://www.smile.example';
  const seeds = [`${WWW}/implants`, `${WWW}/about`];
  const wwwPages = {
    [`${WWW}/`]: html(HOME_HTML),
    [`${WWW}/implants`]: html(PAGE_HTML),
    [`${WWW}/about`]: html(PAGE_HTML),
  };

  const redirected = { ...html(HOME_HTML), finalUrl: `${WWW}/`, redirectHops: 1 };
  const bareKeyPages = [`${SITE}/implants`, `${SITE}/about`];

  it('reads and keeps them when the home page redirects to www', async () => {
    const probes = fakeProbes(healthySite({ ...wwwPages, [HOME]: redirected }));
    const outcome = await runHealthChecks(checkInput({ previousKeyPages: seeds }), probes);

    expect(outcome.status).toBe('completed');
    expect(outcome.summary.pages.map((page) => page.url)).toEqual([HOME, ...seeds]);
    expect(outcome.summary.keyPages).toEqual(seeds);
  });

  it('keeps them when the crawl lost the home page and only the re-try saw the redirect', async () => {
    const flaky = [new Error('connect ECONNRESET'), redirected];
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: seeds }),
      fakeProbes(healthySite({ ...wwwPages, [HOME]: flaky })),
    );

    expect(outcome.status).toBe('partial');
    expect(outcome.summary.keyPages).toEqual(seeds);
    expect(outcome.summary.retiredPages).not.toContain(seeds[0]);
  });

  it('keeps them when the crawl lost the home page and the re-try served it on the bare host', async () => {
    const flaky = [new Error('connect ECONNRESET'), html(HOME_HTML)];
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: seeds }),
      fakeProbes(healthySite({ [HOME]: flaky })),
    );

    expect(outcome.summary.keyPages).toEqual(seeds);
    expect(outcome.summary.retiredPages).not.toContain(seeds[0]);
  });

  it('is partial when the home page stays on the bare host and they are never read', async () => {
    const probes = fakeProbes(healthySite(wwwPages));
    const outcome = await runHealthChecks(checkInput({ previousKeyPages: seeds }), probes);

    expect(probes.calls.filter((call) => seeds.includes(call.url))).toEqual([]);
    expect(outcome.status).toBe('partial');
    expect(outcome.summary.keyPages).toEqual(bareKeyPages);
    expect(outcome.summary.retiredPages).toEqual(expect.arrayContaining(seeds));

    const next = await runHealthChecks(
      checkInput({
        previousKeyPages: outcome.summary.keyPages,
        previousSitemapPaths: outcome.summary.sitemapPaths,
      }),
      fakeProbes(healthySite(wwwPages)),
    );
    expect(next.status).toBe('completed');
    expect(next.summary.pages.map((page) => page.url)).toEqual([HOME, ...bareKeyPages]);
  });

  it.each([
    ['redirects to a parked domain', { finalUrl: 'https://parked.example/', redirectHops: 1 }],
    [
      'redirects to another subdomain',
      { finalUrl: 'https://shop.smile.example/', redirectHops: 1 },
    ],
    ['answers 404', { status: 404, body: '<html><body><h1>Not found</h1></body></html>' }],
  ])('retires none of them when the bare home page %s', async (_name, answer) => {
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: seeds }),
      fakeProbes(
        healthySite({
          [HOME]: { ...html(HOME_HTML), ...answer },
          [`${SITE}/sitemap.xml`]: text(404),
        }),
      ),
    );

    expect(outcome.summary.keyPages).toEqual(seeds);
    expect(outcome.summary.retiredPages).toEqual([]);
  });

  const locations = seeds.map((url) => `<url><loc>${url}</loc></url>`).join('');
  const wwwSitemap = text(200, `<urlset>${locations}</urlset>`, 'application/xml');
  const earlierPaths = ['/about', '/implants', '/prices'];
  const notFound = { ...html('<html><body><h1>Not found</h1></body></html>'), status: 404 };
  const down = text(503, 'down');

  it.each([
    ['answers 404', notFound],
    [
      'redirects to a parked domain',
      { ...html(HOME_HTML), finalUrl: 'https://parked.example/', redirectHops: 1 },
    ],
    [
      'redirects to another subdomain',
      { ...html(HOME_HTML), finalUrl: 'https://shop.smile.example/', redirectHops: 1 },
    ],
    ['fails with a 5xx and then answers a bare 404', [down, notFound]],
    ['fails with a 5xx and then answers a maintenance page', [down, html('<h1>Back soon</h1>')]],
  ])('keeps them in a week the sitemap changes and the bare home page %s', async (_name, home) => {
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: seeds, previousSitemapPaths: earlierPaths }),
      fakeProbes(healthySite({ [HOME]: home, [`${SITE}/sitemap.xml`]: wwwSitemap })),
    );

    expect(outcome.summary.sitemapPaths).toEqual(['/about', '/implants']);
    expect(outcome.summary.keyPages).toEqual(seeds);
    expect(outcome.summary.keyPagesChanged).toBeNull();
    expect(outcome.summary.retiredPages).toEqual([]);
  });

  it('retires them when the site moved off www and its sitemap changed with it', async () => {
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: seeds, previousSitemapPaths: earlierPaths }),
      fakeProbes(healthySite()),
    );

    expect(outcome.summary.keyPages).toEqual(bareKeyPages);
    expect(outcome.summary.retiredPages).toEqual(expect.arrayContaining(seeds));
  });

  it('does not throw on a home page whose final address cannot be parsed', async () => {
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: seeds }),
      fakeProbes(healthySite({ [HOME]: { ...html(HOME_HTML), finalUrl: 'https://' } })),
    );

    expect(outcome.summary.keyPages).toEqual(seeds);
  });

  it('picks a www link on a first run when only the re-try saw the redirect', async () => {
    const linked = {
      ...redirected,
      body: `<html><head><title>Smile</title></head><body><h1>Smile</h1><a href="${seeds[0] ?? ''}">x</a></body></html>`,
    };
    const flaky = [new Error('connect ECONNRESET'), linked];
    const outcome = await runHealthChecks(
      checkInput(),
      fakeProbes(healthySite({ ...wwwPages, [HOME]: flaky })),
    );

    expect(outcome.summary.keyPages).toContain(seeds[0]);
  });

  it('lists a re-tried home once, so that ten key pages all fit', async () => {
    const keyPages = Array.from({ length: MAX_KEY_PAGES }, (_, n) => `${SITE}/page-${String(n)}`);
    const flaky = [new Error('connect ECONNRESET'), html(HOME_HTML)];
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: keyPages }),
      fakeProbes(
        healthySite({
          ...Object.fromEntries(keyPages.map((url) => [url, html(PAGE_HTML)])),
          [HOME]: flaky,
        }),
      ),
    );

    expect(outcome.summary.pages.map((page) => page.url)).toEqual([HOME, ...keyPages]);
  });

  it('never picks a www link of a home page that stays on the bare host', async () => {
    const linksToWww = html(
      `<html><head><title>Smile</title></head><body><h1>Smile</h1><a href="${seeds[0] ?? ''}">x</a></body></html>`,
    );
    const sitemap = text(
      200,
      `<urlset><url><loc>${seeds[1] ?? ''}</loc></url></urlset>`,
      'application/xml',
    );
    const outcome = await runHealthChecks(
      checkInput(),
      fakeProbes(
        healthySite({ ...wwwPages, [HOME]: linksToWww, [`${SITE}/sitemap.xml`]: sitemap }),
      ),
    );

    expect(outcome.status).toBe('completed');
    expect(outcome.summary.keyPages).toEqual([]);
  });
});
