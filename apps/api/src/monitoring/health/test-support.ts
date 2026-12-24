// Builders for the health tests: a fake site behind the injected transport, a fake TLS probe,
// and summaries and pages as a stored run holds them. Nothing here touches the network.

import type { SafeFetchResult, TlsCertificateSnapshot } from '@fluxradar/safe-fetch';
import { HostLimiter, RedirectLimitError } from '@fluxradar/safe-fetch';

import type { HealthCheckInput, HealthFetchInit, HealthProbes } from './checks.ts';
import type { HealthPage, HealthSummary } from './summary.ts';

export const SITE = 'https://smile.example';
export const HOME = 'https://smile.example/';
export const FIXED_NOW = new Date('2027-01-20T10:00:00.000Z');

export interface FakeAnswer {
  readonly status: number;
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly timingMs?: number;
  /** Redirects the transport followed before this answer; over `maxRedirects` it refuses. */
  readonly redirectHops?: number;
  /** Where those redirects ended; the requested address when absent. */
  readonly finalUrl?: string;
}

/** One answer, a sequence of answers (the last repeats), or an error to throw. */
export type FakeRoute = FakeAnswer | Error | readonly (FakeAnswer | Error)[];

export function html(body: string, extra: Readonly<Record<string, string>> = {}): FakeAnswer {
  return { status: 200, body, headers: { 'content-type': 'text/html; charset=utf-8', ...extra } };
}

export function text(status: number, body = '', contentType = 'text/plain'): FakeAnswer {
  return { status, body, headers: { 'content-type': contentType } };
}

export const HOME_HTML =
  '<!doctype html><html><head><title>Smile Clinic</title><meta name="description" content="A clinic.">' +
  '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Dentist","name":"Smile"}</script>' +
  '</head><body><h1>Smile Clinic</h1><a href="/implants">Implants</a> <a href="/about">About</a>' +
  ' <a href="https://doc.ua/clinic/smile">Doc.ua</a></body></html>';

export const PAGE_HTML =
  '<!doctype html><html><head><title>Page</title><meta name="description" content="A page.">' +
  '</head><body><h1>Page</h1><p>Text.</p></body></html>';

/** The routes of a healthy site: robots, sitemap, home, two pages and llms.txt. */
export function healthySite(overrides: Readonly<Record<string, FakeRoute>> = {}) {
  return {
    [`${SITE}/robots.txt`]: text(200, `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`),
    [`${SITE}/sitemap.xml`]: text(
      200,
      `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${SITE}/</loc></url><url><loc>${SITE}/implants</loc></url><url><loc>${SITE}/about</loc></url></urlset>`,
      'application/xml',
    ),
    [HOME]: html(HOME_HTML),
    [`${SITE}/implants`]: html(PAGE_HTML),
    [`${SITE}/about`]: html(PAGE_HTML),
    [`${SITE}/llms.txt`]: text(200, '# Smile\n'),
    ...overrides,
  };
}

export interface FakeCall {
  readonly url: string;
  readonly method: string;
  readonly maxRedirects?: number;
}

function redirectHops(url: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    url: `${url}#hop-${String(index)}`,
    status: 301,
    location: url,
  }));
}

function routeKey(url: string): string {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}${parsed.search}`;
}

/** A transport over a route table; every call is recorded, an unknown address answers 404. */
export function fakeTransport(routes: Readonly<Record<string, FakeRoute>>) {
  const calls: FakeCall[] = [];
  const served = new Map<string, number>();
  const fetch = (url: string, init?: HealthFetchInit): Promise<SafeFetchResult> => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      ...(init?.maxRedirects === undefined ? {} : { maxRedirects: init.maxRedirects }),
    });
    const key = routeKey(url);
    const route = routes[key] ?? text(404, 'not found');
    const index = served.get(key) ?? 0;
    served.set(key, index + 1);
    const step = Array.isArray(route)
      ? (route[Math.min(index, route.length - 1)] as FakeAnswer | Error)
      : (route as FakeAnswer | Error);
    if (step instanceof Error) return Promise.reject(step);
    const hops = step.redirectHops ?? 0;
    if (init?.maxRedirects !== undefined && hops > init.maxRedirects) {
      const followed = redirectHops(url, init.maxRedirects + 1);
      return Promise.reject(new RedirectLimitError(init.maxRedirects, followed));
    }
    const body = init?.method === 'HEAD' ? '' : (step.body ?? '');
    return Promise.resolve({
      finalUrl: step.finalUrl ?? url,
      status: step.status,
      headers: step.headers ?? {},
      body,
      redirectChain: redirectHops(url, hops),
      timingMs: step.timingMs ?? 100,
      truncated: false,
    });
  };
  return { fetch, calls };
}

export function tlsSnapshot(
  overrides: Partial<TlsCertificateSnapshot> = {},
): TlsCertificateSnapshot {
  return {
    hostname: 'smile.example',
    observedAt: FIXED_NOW.toISOString(),
    status: 'checked',
    authorized: true,
    validFrom: 'Jan  1 00:00:00 2027 GMT',
    validTo: 'Jun  1 00:00:00 2027 GMT',
    ...overrides,
  };
}

export function fakeProbes(
  routes: Readonly<Record<string, FakeRoute>>,
  options: { readonly tls?: TlsCertificateSnapshot | Error } = {},
): HealthProbes & {
  readonly calls: FakeCall[];
  readonly sleeps: number[];
  readonly tlsTargets: { readonly hostname: string; readonly port: number | undefined }[];
  tlsCalls: number;
} {
  const transport = fakeTransport(routes);
  const probes = {
    fetch: transport.fetch,
    calls: transport.calls,
    sleeps: [] as number[],
    tlsTargets: [] as { readonly hostname: string; readonly port: number | undefined }[],
    tlsCalls: 0,
    inspectTls: (hostname: string, target: { readonly port?: number }) => {
      probes.tlsCalls += 1;
      probes.tlsTargets.push({ hostname, port: target.port });
      const tls = options.tls ?? tlsSnapshot();
      return tls instanceof Error ? Promise.reject(tls) : Promise.resolve(tls);
    },
    sleep: (ms: number) => {
      probes.sleeps.push(ms);
      return Promise.resolve();
    },
  };
  return probes;
}

/** A fast limiter: the tests are about what is asked, not how quickly. */
export function fastLimiter(): HostLimiter {
  return new HostLimiter({ rps: 10_000, concurrency: 4 });
}

export function checkInput(overrides: Partial<HealthCheckInput> = {}): HealthCheckInput {
  return {
    origin: SITE,
    isLocalFixture: false,
    egressLocation: 'Ukraine, Kyiv',
    previousKeyPages: null,
    previousSitemapPaths: null,
    offerings: 'Dental implants and whitening',
    catalog: [{ key: 'doc-ua', name: 'Doc.ua', domain: 'doc.ua' }],
    now: FIXED_NOW,
    limiter: fastLimiter(),
    retryDelayMs: 30_000,
    ...overrides,
  };
}

export function healthPage(url: string, overrides: Partial<HealthPage> = {}): HealthPage {
  return {
    url,
    status: 200,
    isHtml: true,
    title: 'Title',
    h1: 'Heading',
    structuredDataTypes: [],
    ...overrides,
  };
}

export function healthSummary(overrides: Partial<HealthSummary> = {}): HealthSummary {
  return {
    version: 1,
    checkedUrl: HOME,
    reachable: true,
    homeTtfbMs: 300,
    egressLocation: 'Ukraine, Kyiv',
    requestCount: 10,
    pages: [healthPage(HOME)],
    keyPagesChanged: null,
    sitemapPaths: [],
    directoryLinks: [],
    aiCrawlers: { status: 'checked', blocked: [], trainingOnlyBlocked: [] },
    certificate: { status: 'checked', validTo: '2027-06-01T00:00:00.000Z', daysLeft: 132 },
    llmsTxt: 'present',
    ...overrides,
  };
}
