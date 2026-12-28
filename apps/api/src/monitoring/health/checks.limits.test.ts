// What one run may spend: the request limit, redirects included, and the cap on sitemap files.

import { RedirectLimitError } from '@fluxradar/safe-fetch';
import type { PageSnapshot } from '@fluxradar/crawler';
import { normalizeUrl } from '@fluxradar/fingerprint';
import { describe, expect, it } from 'vitest';

import {
  MAX_SITEMAP_REQUESTS,
  REQUEST_LIMIT_REACHED,
  RequestMeter,
  countedFetch,
  limitSitemapRequests,
  runHealthChecks,
} from './checks.ts';
import { SITEMAP_LIMIT_REACHED, readHome } from './home-read.ts';
import { MAX_HEALTH_REQUESTS } from './summary.ts';
import {
  HOME,
  PAGE_HTML,
  SITE,
  checkInput,
  fakeProbes,
  fakeTransport,
  healthySite,
  html,
  text,
} from './test-support.ts';

const kinds = (findings: readonly { kind: string }[]) => findings.map((finding) => finding.kind);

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
    const fetch = limitSitemapRequests(fakeTransport(routes).fetch, []);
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

  it('counts a sitemap declared with capitals or a default port', async () => {
    const paths = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => `/map-${name}.php`);
    const declared = paths.map((path) => `HTTPS://Smile.Example:443${path}`);
    const routes = {
      [`${SITE}/robots.txt`]: text(200, declared.map((url) => `Sitemap: ${url}`).join('\n')),
      ...Object.fromEntries(paths.map((path) => [`${SITE}${path}`, text(200, '')])),
    };
    // Asked for both as declared and as a URL writes it.
    for (const asked of [declared, paths.map((path) => `${SITE}${path}`)]) {
      const allowed = await readsAllowed(routes, [`${SITE}/robots.txt`, ...asked]);
      expect(allowed).toBe(1 + MAX_SITEMAP_REQUESTS);
    }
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

describe('a page declared as a sitemap is never counted as one', () => {
  const urlset = text(200, '<urlset></urlset>');
  const maps = ['a', 'b', 'c', 'd'].map((name) => `${SITE}/map-${name}.xml`);
  const robotsDeclaring = (urls: readonly string[]) =>
    text(200, `User-agent: *\nAllow: /\n${urls.map((url) => `Sitemap: ${url}`).join('\n')}\n`);

  it('reads a home and a key page that robots.txt declares as sitemaps', async () => {
    const probes = fakeProbes(
      healthySite({
        [`${SITE}/robots.txt`]: robotsDeclaring([SITE, `${SITE}/about`, ...maps]),
        ...Object.fromEntries(maps.map((url) => [url, urlset])),
      }),
    );
    const outcome = await runHealthChecks(
      checkInput({ previousKeyPages: [`${SITE}/about`] }),
      probes,
    );
    expect(outcome.status).toBe('completed');
    expect(probes.calls.filter((call) => maps.includes(call.url))).toHaveLength(
      MAX_SITEMAP_REQUESTS,
    );
    expect(outcome.summary.pages.map((page) => [page.url, page.status, page.isHtml])).toEqual([
      [HOME, 200, true],
      [`${SITE}/about`, 200, true],
    ]);
  });

  it('keeps a page a sitemap index lists as a child readable past the cap', async () => {
    const children = [...maps, HOME];
    const index = `<sitemapindex>${children
      .map((url) => `<sitemap><loc>${url}</loc></sitemap>`)
      .join('')}</sitemapindex>`;
    const fetch = limitSitemapRequests(
      fakeTransport({ [`${SITE}/sitemap.xml`]: text(200, index, 'application/xml') }).fetch,
      [SITE],
    );
    await fetch(`${SITE}/sitemap.xml`);
    for (const url of maps.slice(0, MAX_SITEMAP_REQUESTS - 1)) await fetch(url);
    await expect(fetch(maps[3] ?? '')).rejects.toThrow(SITEMAP_LIMIT_REACHED);
    await expect(fetch(HOME)).resolves.toMatchObject({ status: 404 });
  });

  // A seed is stored as `normalizeUrl` wrote it (key-pages.ts) and is requested in that form.
  it.each([
    ['a trailing slash', `${SITE}/about/`, `${SITE}/about/`],
    ['no trailing slash on the declared address', `${SITE}/about/`, `${SITE}/about`],
    [
      'the www host, declared with capitals and the default port',
      'https://www.smile.example/about',
      'HTTPS://WWW.Smile.Example:443/about',
    ],
    ['the bare host, declared with www', `${SITE}/about`, 'https://www.smile.example/about'],
  ])('keeps a stored seed readable past the cap: %s', async (_name, seed, declared) => {
    expect(normalizeUrl(seed)).toBe(seed);
    const fetch = limitSitemapRequests(
      fakeTransport({ [`${SITE}/robots.txt`]: robotsDeclaring([declared, ...maps]) }).fetch,
      [SITE, seed],
    );
    await fetch(`${SITE}/robots.txt`);
    for (const url of maps) await fetch(url);
    await expect(fetch(seed)).resolves.toBeDefined();
  });
});

describe('runHealthChecks: a page refused by the sitemap limit', () => {
  it('is stopped by us: not listed, no site finding, and the run is partial', async () => {
    const declared = ['a', 'b', 'c', 'd'].map((name) => `${SITE}/map-${name}.php`);
    // A first run has no key pages to keep, so a linked page robots.txt declares counts as a file.
    const probes = fakeProbes(
      healthySite({
        [`${SITE}/robots.txt`]: text(
          200,
          `User-agent: *\nAllow: /\n${[...declared, `${SITE}/about`].map((url) => `Sitemap: ${url}`).join('\n')}\n`,
        ),
        ...Object.fromEntries(declared.map((url) => [url, text(200, '<urlset></urlset>')])),
      }),
    );
    const outcome = await runHealthChecks(checkInput(), probes);
    expect(outcome.status).toBe('partial');
    expect(kinds(outcome.findings)).not.toContain('site-unavailable');
    expect(outcome.summary.pages.map((page) => page.url)).not.toContain(`${SITE}/about`);
    expect(outcome.summary.pages.find((page) => page.url === `${SITE}/implants`)?.isHtml).toBe(
      true,
    );
    expect(probes.calls.filter((call) => declared.includes(call.url))).toHaveLength(
      MAX_SITEMAP_REQUESTS,
    );
    expect(probes.calls.some((call) => call.url === `${SITE}/about`)).toBe(false);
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
