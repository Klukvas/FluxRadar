// The probes of one weekly health check and what they found, without history.
//
// Every request of a run goes through one counted transport (`HealthProbes.fetch`): the crawl
// of the home page and key pages (robots.txt and sitemap included), `/llms.txt`, the three home
// timing samples and the unavailability re-try. A run makes at most `MAX_HEALTH_REQUESTS`; the
// crawl may use all but the few the later probes need, and a run that hits the limit stops
// reading and is `partial`. A redirect a request follows is one more request on the meter, and a
// request may follow only as many as the run has left. The TLS inspection is one more counted
// request. Nothing here renders JavaScript, probes media or asks an engine.
//
// The site is called unavailable only on a network failure or a 5xx on two attempts, the
// second `UNAVAILABLE_RETRY_DELAY_MS` after the first. A refusal (403, 429, 451 or a bot
// challenge) is a blocked check, never an unavailable site (P6). A failure that is ours (the
// egress proxy, a cancelled job) throws, so the job is retried instead of blaming the site.

import {
  CRAWLER_USER_AGENT,
  crawl,
  type CrawlFetchInit,
  type CrawlResult,
  type PageSnapshot,
} from '@fluxradar/crawler';
import { normalizeUrl } from '@fluxradar/fingerprint';
import { assessAiCrawlerReadiness, createSiteContext } from '@fluxradar/rules';
import {
  HostLimiter,
  RedirectLimitError,
  RequestAbortedError,
  SsrfBlockedError,
  TimeoutError,
  UrlValidationError,
  inspectTlsCertificate,
  safeFetch,
  type EgressProxy,
  type SafeFetchResult,
  type TlsCertificateSnapshot,
} from '@fluxradar/safe-fetch';

import { runFreeCheck } from '../../orchestrator/free-check.ts';
import type { DirectoryEntry } from '../sources/local-directories.ts';
import { medianOf } from './diff.ts';
import { directoryLinksOf } from './directory-links.ts';
import type { HealthFindingDetail } from './finding-kinds.ts';
import { healthPageOf, isOkHtml, keyPageState } from './key-pages.ts';
import {
  MAX_HEALTH_PAGES,
  MAX_HEALTH_REQUESTS,
  MAX_RETIRED_PAGES,
  type HealthPage,
  type HealthSummary,
} from './summary.ts';

/** Requests kept back from the crawl: TLS 1, timing 3, the re-try 1, and llms.txt the rest. */
const REQUESTS_AFTER_CRAWL = 8;
export const CRAWL_REQUEST_LIMIT = MAX_HEALTH_REQUESTS - REQUESTS_AFTER_CRAWL;
export const UNAVAILABLE_RETRY_DELAY_MS = 30_000;
export const CERTIFICATE_WARNING_DAYS = 14;
export const TIMING_SAMPLES = 3;
export const LLMS_TXT_MAX_BYTES = 64 * 1024;
const PROBE_TIMEOUT_MS = 10_000;
const TIMING_BODY_BYTES = 1024;
const MAX_LLMS_REDIRECTS = 2;
/** Redirects one health request may follow; each hop counts as a request. */
export const HEALTH_MAX_REDIRECTS = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
const BLOCKED_STATUSES: readonly number[] = [403, 429, 451];
const CHALLENGE_MARKERS: readonly string[] = [
  '<title>just a moment...</title>',
  '/cdn-cgi/challenge-platform/',
  'cf-chl-',
  '_incapsula_resource',
  'captcha-delivery.com',
  'px-captcha',
];

export interface HealthFetchInit extends CrawlFetchInit {
  readonly redirectPolicy?: 'follow' | 'manual';
  /** Set by the request meter: the hops this request may follow within the run's budget. */
  readonly maxRedirects?: number;
}

/** One HTTP request; the contract is safeFetch's: a result, or a thrown SafeFetchError. */
export type HealthFetch = (url: string, init?: HealthFetchInit) => Promise<SafeFetchResult>;

/** The injected probes of a run. Tests give fakes; production gives `defaultHealthProbes`. */
export interface HealthProbes {
  readonly fetch: HealthFetch;
  readonly inspectTls: (
    hostname: string,
    options: { readonly signal?: AbortSignal; readonly port?: number },
  ) => Promise<TlsCertificateSnapshot>;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * The real probes: safe-fetch with the crawler's user agent, through the egress proxy. Loopback
 * is reachable only for a run whose origin came from the QA origin map (`allowLoopback`).
 */
export function defaultHealthProbes(options: {
  readonly proxy: EgressProxy | null;
  readonly allowLoopback: boolean;
  readonly signal?: AbortSignal;
  readonly now: () => Date;
}): HealthProbes {
  const proxy = options.proxy === null ? {} : { proxy: options.proxy };
  const signal = options.signal === undefined ? {} : { signal: options.signal };
  return {
    fetch: (url, init) =>
      safeFetch(url, {
        headers: { 'user-agent': CRAWLER_USER_AGENT },
        dangerouslyAllowLoopback: options.allowLoopback,
        ...signal,
        ...proxy,
        ...(init?.method === undefined ? {} : { method: init.method }),
        ...(init?.maxBodyBytes === undefined ? {} : { maxBodyBytes: init.maxBodyBytes }),
        ...(init?.timeoutMs === undefined ? {} : { timeoutMs: init.timeoutMs }),
        ...(init?.redirectPolicy === undefined ? {} : { redirectPolicy: init.redirectPolicy }),
        ...(init?.maxRedirects === undefined ? {} : { maxRedirects: init.maxRedirects }),
      }),
    inspectTls: (hostname, tlsOptions) =>
      inspectTlsCertificate(hostname, {
        ...proxy,
        ...(tlsOptions.signal === undefined ? {} : { signal: tlsOptions.signal }),
        ...(tlsOptions.port === undefined ? {} : { port: tlsOptions.port }),
        timeoutMs: PROBE_TIMEOUT_MS,
        now: options.now,
        dangerouslyAllowLoopback: options.allowLoopback,
      }),
    sleep: (ms, sleepSignal) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        sleepSignal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      }),
  };
}

/** The process's one per-host limiter for health crawls, as scans have theirs. */
export const sharedHealthHostLimiter = new HostLimiter();

/** A failure on our side of the wire: the job is retried, the site is not blamed. */
export class HealthCheckInterruptedError extends Error {
  constructor(reason: string) {
    super(`health check interrupted: ${reason}`);
    this.name = 'HealthCheckInterruptedError';
  }
}

export const REQUEST_LIMIT_REACHED = 'health check request limit reached';

/** The run's request counter and byte meter. Local to one run. */
export class RequestMeter {
  private used = 0;
  private refused = false;
  bytes = 0;
  robotsStatus: number | 'error' | null = null;

  get count(): number {
    return this.used;
  }

  /** True when a request was refused at the limit: the run is partial. */
  get limitReached(): boolean {
    return this.refused;
  }

  take(ceiling: number = MAX_HEALTH_REQUESTS): boolean {
    if (this.used >= Math.min(ceiling, MAX_HEALTH_REQUESTS)) {
      this.refused = true;
      return false;
    }
    this.used += 1;
    return true;
  }

  /** Requests still allowed under `ceiling`. */
  spare(ceiling: number = MAX_HEALTH_REQUESTS): number {
    return Math.max(0, Math.min(ceiling, MAX_HEALTH_REQUESTS) - this.used);
  }

  /** Counts redirect hops a request followed; `countedFetch` never lets them pass the budget. */
  chargeHops(hops: number): void {
    this.used += hops;
  }

  /** A redirect the budget did not allow: the run stopped short of something, so it is partial. */
  markLimitReached(): void {
    this.refused = true;
  }
}

function bodyBytes(result: SafeFetchResult): number {
  return result.bodyBytes?.length ?? Buffer.byteLength(result.body, 'utf8');
}

/** Hops a refused redirect still made: the ones followed before the limit stopped it. */
function chargeRefusedRedirect(meter: RequestMeter, error: unknown): void {
  if (!(error instanceof RedirectLimitError)) return;
  meter.chargeHops(error.maxRedirects);
  if (error.maxRedirects < HEALTH_MAX_REDIRECTS) meter.markLimitReached();
}

/**
 * The transport, counted: a request over `ceiling` is refused before it leaves, and the redirects
 * it follows are counted too, never more than the requests left under `ceiling`.
 */
export function countedFetch(
  fetch: HealthFetch,
  meter: RequestMeter,
  ceiling: number = MAX_HEALTH_REQUESTS,
): HealthFetch {
  return async (url, init) => {
    if (!meter.take(ceiling)) throw new Error(REQUEST_LIMIT_REACHED);
    const maxRedirects = Math.min(HEALTH_MAX_REDIRECTS, meter.spare(ceiling));
    const robots = url.endsWith('/robots.txt');
    try {
      const result = await fetch(url, { ...init, maxRedirects });
      meter.chargeHops(result.redirectChain.length);
      meter.bytes += bodyBytes(result);
      if (robots) meter.robotsStatus = result.status;
      return result;
    } catch (error) {
      chargeRefusedRedirect(meter, error);
      if (robots) meter.robotsStatus = 'error';
      throw error;
    }
  };
}

type UnavailableDetail = Extract<HealthFindingDetail, { kind: 'site-unavailable' }>;
type BlockedDetail = Extract<HealthFindingDetail, { kind: 'checker-blocked' }>;

/** Throws for a failure that is ours; otherwise the network reason of the site's failure. */
export function networkReason(error: unknown): UnavailableDetail['reason'] {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof RequestAbortedError || /aborted by the caller/.test(message)) {
    throw new HealthCheckInterruptedError('cancelled');
  }
  if (/egress proxy/i.test(message)) throw new HealthCheckInterruptedError('egress proxy');
  if (error instanceof TimeoutError || /timed out/i.test(message)) return 'timeout';
  if (error instanceof SsrfBlockedError || /blocked request to/.test(message)) {
    return 'blocked-by-guard';
  }
  if (/DNS/.test(message)) return 'dns';
  const code = String((error as { cause?: { code?: unknown } } | null)?.cause?.code ?? '');
  if (/^(ERR_TLS|ERR_SSL|CERT_|UNABLE_TO_|DEPTH_ZERO|SELF_SIGNED|EPROTO)/.test(code)) return 'tls';
  if (/certificate|ssl|tls/i.test(message)) return 'tls';
  return 'connect';
}

function headerValue(headers: Readonly<Record<string, string>>, name: string): string {
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return entry?.[1] ?? '';
}

export function isBotChallenge(response: {
  readonly headers: Readonly<Record<string, string>>;
  readonly html: string | null;
}): boolean {
  if (headerValue(response.headers, 'cf-mitigated').toLowerCase() === 'challenge') return true;
  if (response.html === null) return false;
  const head = response.html.slice(0, 20_000).toLowerCase();
  return CHALLENGE_MARKERS.some((marker) => head.includes(marker));
}

export type HomeVerdict =
  | { readonly kind: 'ok' }
  | { readonly kind: 'not-read' }
  | { readonly kind: 'blocked'; readonly detail: BlockedDetail }
  | { readonly kind: 'failed'; readonly detail: UnavailableDetail };

/** What one answer of the home page says about the site. */
export function verdictOfResponse(response: {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly html: string | null;
}): HomeVerdict {
  const { status } = response;
  const blockedStatus = BLOCKED_STATUSES.includes(status) ? (status as 403 | 429 | 451) : null;
  if (isBotChallenge(response)) {
    return {
      kind: 'blocked',
      detail: { kind: 'checker-blocked', httpStatus: blockedStatus, reason: 'bot-challenge' },
    };
  }
  if (blockedStatus !== null) {
    return {
      kind: 'blocked',
      detail: { kind: 'checker-blocked', httpStatus: blockedStatus, reason: 'http-status' },
    };
  }
  if (status >= 500 && status <= 599) {
    return {
      kind: 'failed',
      detail: { kind: 'site-unavailable', httpStatus: status, reason: 'http-5xx' },
    };
  }
  if (status === 0) {
    return {
      kind: 'failed',
      detail: { kind: 'site-unavailable', httpStatus: null, reason: 'connect' },
    };
  }
  return { kind: 'ok' };
}

function verdictOfSnapshot(page: PageSnapshot | null): HomeVerdict {
  if (page === null) return { kind: 'not-read' };
  if (page.fetchError === REQUEST_LIMIT_REACHED) return { kind: 'not-read' };
  if (page.fetchError !== undefined) {
    return {
      kind: 'failed',
      detail: {
        kind: 'site-unavailable',
        httpStatus: null,
        reason: networkReason(new Error(page.fetchError)),
      },
    };
  }
  return verdictOfResponse(page);
}

function looksLikeHtml(contentType: string, body: string): boolean {
  return /html/i.test(contentType) || /^\s*<(!doctype|html)/i.test(body);
}

/** The home page as the re-try read it, in the crawler's shape so it reads like any page. */
function snapshotOfRetry(url: string, result: SafeFetchResult): PageSnapshot {
  const contentType = headerValue(result.headers, 'content-type');
  return {
    requestedUrl: url,
    normalizedUrl: normalizeUrl(url),
    depth: 0,
    finalUrl: result.finalUrl,
    status: result.status,
    headers: result.headers,
    redirectChain: result.redirectChain,
    html: looksLikeHtml(contentType, result.body) ? result.body : null,
    contentType: contentType === '' ? null : contentType,
    timingMs: result.timingMs,
    truncated: result.truncated,
  };
}

export interface HealthCheckInput {
  /** Where the requests go: the site's https origin, or the QA map's loopback origin. */
  readonly origin: string;
  /** The origin came from the QA origin map: TLS is reported unverified ("local fixture"). */
  readonly isLocalFixture: boolean;
  readonly egressLocation: string;
  /** The key pages the previous run settled on; null when there is none. */
  readonly previousKeyPages: readonly string[] | null;
  readonly previousSitemapPaths: readonly string[] | null;
  readonly offerings: string | null;
  readonly catalog: readonly DirectoryEntry[];
  readonly now: Date;
  readonly limiter: HostLimiter;
  readonly signal?: AbortSignal;
  readonly retryDelayMs?: number;
}

export interface HealthCheckOutcome {
  readonly status: 'completed' | 'partial' | 'unreachable';
  readonly summary: HealthSummary;
  /** Findings this run can tell on its own; the history-based ones are the diff's. */
  readonly findings: readonly HealthFindingDetail[];
  /** Body bytes read: what the egress counter is told. */
  readonly bytes: number;
}

async function crawlSite(
  input: HealthCheckInput,
  probes: HealthProbes,
  meter: RequestMeter,
): Promise<CrawlResult> {
  const seeds = input.previousKeyPages ?? [];
  const fetcher = countedFetch(probes.fetch, meter, CRAWL_REQUEST_LIMIT);
  return crawl(
    {
      origin: input.origin,
      includeSubdomains: false,
      maxPages: seeds.length === 0 ? MAX_HEALTH_PAGES : 1 + seeds.length,
      maxDepth: 1,
      queryPolicy: 'ignore',
      renderJs: false,
      ...(seeds.length > 0 ? { seedUrls: [...seeds] } : {}),
    },
    {
      fetcher,
      limiter: input.limiter,
      probeMedia: false,
      userAgent: CRAWLER_USER_AGENT,
      shouldStop: () => meter.count >= CRAWL_REQUEST_LIMIT,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      logger: { warn: () => undefined },
    },
  );
}

function homeSnapshotOf(result: CrawlResult, origin: string): PageSnapshot | null {
  const home = normalizeUrl(origin);
  return (
    result.pages.find(
      (page) => page.normalizedUrl === home || safeNormalize(page.finalUrl) === home,
    ) ?? null
  );
}

function safeNormalize(url: string): string | null {
  try {
    return normalizeUrl(url);
  } catch {
    return null;
  }
}

/** The second attempt at an answer the first one did not get; null when it may not be made. */
async function retryHome(
  input: HealthCheckInput,
  probes: HealthProbes,
  fetch: HealthFetch,
): Promise<{ readonly verdict: HomeVerdict; readonly page: PageSnapshot | null }> {
  await probes.sleep(input.retryDelayMs ?? UNAVAILABLE_RETRY_DELAY_MS, input.signal);
  if (input.signal?.aborted === true) throw new HealthCheckInterruptedError('cancelled');
  try {
    const result = await fetch(input.origin, { method: 'GET', timeoutMs: PROBE_TIMEOUT_MS });
    const page = snapshotOfRetry(input.origin, result);
    return { verdict: verdictOfResponse(page), page };
  } catch (error) {
    if (error instanceof Error && error.message === REQUEST_LIMIT_REACHED) {
      return { verdict: { kind: 'not-read' }, page: null };
    }
    return {
      verdict: {
        kind: 'failed',
        detail: { kind: 'site-unavailable', httpStatus: null, reason: networkReason(error) },
      },
      page: null,
    };
  }
}

function robotsFindings(
  result: CrawlResult,
  meter: RequestMeter,
): { aiCrawlers: HealthSummary['aiCrawlers']; finding: HealthFindingDetail | null } {
  const status = meter.robotsStatus;
  const readable = status === 200 || status === 404 || status === 410;
  if (!readable || (status === 200 && result.robotsTxt === undefined)) {
    return {
      aiCrawlers: { status: 'robots-unavailable', blocked: [], trainingOnlyBlocked: [] },
      finding: null,
    };
  }
  const agents = assessAiCrawlerReadiness(result).robots.agents;
  const blocked = agents.filter((agent) => agent.status === 'blocked');
  const answering = blocked.filter((agent) => agent.purpose !== 'training');
  const training = blocked.filter((agent) => agent.purpose === 'training');
  const purposes = [...new Set(answering.map((agent) => agent.purpose))].sort() as (
    'search' | 'user-fetch'
  )[];
  const names = answering.map((agent) => agent.userAgent).sort();
  return {
    aiCrawlers: {
      status: 'checked',
      blocked: names,
      trainingOnlyBlocked: training.map((agent) => agent.userAgent).sort(),
    },
    finding: names.length === 0 ? null : { kind: 'robots-blocks-ai', agents: names, purposes },
  };
}

/** The node error code of a certificate refusal; never the free text around it. */
export function tlsReasonCode(authorizationError: string | undefined): string {
  const text = (authorizationError ?? '').trim();
  if (/^[A-Z0-9_]+$/.test(text)) return text;
  if (/altname|does not match/i.test(text)) return 'ERR_TLS_CERT_ALTNAME_INVALID';
  return 'TLS_NOT_AUTHORIZED';
}

const UNVERIFIED_CERTIFICATE: HealthSummary['certificate'] = {
  status: 'unverified',
  validTo: null,
  daysLeft: null,
};

async function certificateCheck(
  input: HealthCheckInput,
  probes: HealthProbes,
  meter: RequestMeter,
): Promise<{ certificate: HealthSummary['certificate']; findings: HealthFindingDetail[] }> {
  const url = new URL(input.origin);
  if (input.isLocalFixture || url.protocol !== 'https:' || !meter.take()) {
    return { certificate: UNVERIFIED_CERTIFICATE, findings: [] };
  }
  let snapshot: TlsCertificateSnapshot;
  try {
    snapshot = await probes.inspectTls(url.hostname, {
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      ...(url.port === '' ? {} : { port: Number(url.port) }),
    });
  } catch (error) {
    if (error instanceof SsrfBlockedError || error instanceof UrlValidationError) {
      return { certificate: UNVERIFIED_CERTIFICATE, findings: [] };
    }
    throw error;
  }
  if (snapshot.status !== 'checked') return { certificate: UNVERIFIED_CERTIFICATE, findings: [] };
  const validToMs = snapshot.validTo === undefined ? NaN : Date.parse(snapshot.validTo);
  const validTo = Number.isNaN(validToMs) ? null : new Date(validToMs).toISOString();
  const daysLeft = Number.isNaN(validToMs)
    ? null
    : Math.floor((validToMs - input.now.getTime()) / DAY_MS);
  const certificate = { status: 'checked' as const, validTo, daysLeft };
  if (!snapshot.authorized) {
    return {
      certificate,
      findings: [
        { kind: 'certificate-invalid', reason: tlsReasonCode(snapshot.authorizationError) },
      ],
    };
  }
  if (validTo !== null && daysLeft !== null && daysLeft < CERTIFICATE_WARNING_DAYS) {
    return { certificate, findings: [{ kind: 'certificate-expiring', validTo, daysLeft }] };
  }
  return { certificate, findings: [] };
}

function sameSite(left: URL, right: URL): boolean {
  const bare = (url: URL): string => url.hostname.toLowerCase().replace(/^www\./, '');
  return bare(left) === bare(right) && left.port === right.port;
}

type LlmsAnswer = { readonly status: number; readonly html: boolean } | 'cross-site' | 'unknown';

/** One llms.txt request, following same-site redirects only. */
async function askLlmsTxt(
  fetch: HealthFetch,
  start: URL,
  method: 'HEAD' | 'GET',
): Promise<LlmsAnswer> {
  let url = start;
  for (let hop = 0; hop <= MAX_LLMS_REDIRECTS; hop += 1) {
    let result: SafeFetchResult;
    try {
      result = await fetch(url.href, {
        method,
        redirectPolicy: 'manual',
        timeoutMs: PROBE_TIMEOUT_MS,
        ...(method === 'GET' ? { maxBodyBytes: LLMS_TXT_MAX_BYTES } : {}),
      });
    } catch (error) {
      if (error instanceof RequestAbortedError) throw new HealthCheckInterruptedError('cancelled');
      return 'unknown';
    }
    const location = headerValue(result.headers, 'location');
    if (result.status >= 300 && result.status < 400 && location !== '') {
      const next = new URL(location, url);
      if (!sameSite(next, start)) return 'cross-site';
      url = next;
      continue;
    }
    const contentType = headerValue(result.headers, 'content-type');
    return { status: result.status, html: looksLikeHtml(contentType, result.body) };
  }
  return 'unknown';
}

function readLlmsAnswer(answer: LlmsAnswer): HealthSummary['llmsTxt'] | null {
  if (answer === 'unknown') return 'unknown';
  if (answer === 'cross-site') return 'missing';
  if (answer.status === 404 || answer.status === 410) return 'missing';
  // A site that answers every address with its app shell has no llms.txt either.
  if (answer.status === 200) return answer.html ? 'missing' : 'present';
  return null;
}

/** HEAD first; a HEAD the server will not answer plainly falls back to a GET of ≤ 64 KiB. */
export async function llmsTxtCheck(
  origin: string,
  fetch: HealthFetch,
): Promise<HealthSummary['llmsTxt']> {
  const url = new URL('/llms.txt', origin);
  const head = readLlmsAnswer(await askLlmsTxt(fetch, url, 'HEAD'));
  if (head !== null) return head;
  return readLlmsAnswer(await askLlmsTxt(fetch, url, 'GET')) ?? 'unknown';
}

/** Home time to first byte: the median of three small reads, or null without all three. */
export async function homeTiming(origin: string, fetch: HealthFetch): Promise<number | null> {
  const samples: number[] = [];
  for (let sample = 0; sample < TIMING_SAMPLES; sample += 1) {
    try {
      const result = await fetch(origin, {
        method: 'GET',
        maxBodyBytes: TIMING_BODY_BYTES,
        timeoutMs: PROBE_TIMEOUT_MS,
      });
      if (result.status < 500) samples.push(result.timingMs);
    } catch (error) {
      if (error instanceof RequestAbortedError) throw new HealthCheckInterruptedError('cancelled');
      if (error instanceof Error && error.message === REQUEST_LIMIT_REACHED) break;
    }
  }
  return samples.length === TIMING_SAMPLES ? medianOf(samples) : null;
}

/** Free-check page rules over the home page and the key pages that were read as HTML. */
function pageRuleFindings(
  result: CrawlResult,
  origin: string,
  pages: readonly PageSnapshot[],
): HealthFindingDetail[] {
  if (pages.length === 0) return [];
  const context = createSiteContext({ origin, crawl: { ...result, pages }, plan: 'Free' });
  const seen = new Set<string>();
  return runFreeCheck(context).findings.flatMap((finding) => {
    const key = `${finding.ruleId}|${finding.normalizedUrl}`;
    if (seen.has(key) || finding.normalizedUrl === '') return [];
    seen.add(key);
    return [{ kind: 'page-rule' as const, ruleId: finding.ruleId, url: finding.normalizedUrl }];
  });
}

function emptySummary(input: HealthCheckInput): HealthSummary {
  return {
    version: 1,
    checkedUrl: normalizeUrl(input.origin),
    reachable: false,
    homeTtfbMs: null,
    egressLocation: input.egressLocation,
    requestCount: 0,
    pages: [],
    keyPagesChanged: null,
    sitemapPaths: input.previousSitemapPaths === null ? [] : [...input.previousSitemapPaths],
    directoryLinks: [],
    aiCrawlers: { status: 'robots-unavailable', blocked: [], trainingOnlyBlocked: [] },
    certificate: UNVERIFIED_CERTIFICATE,
    llmsTxt: 'unknown',
    ...(input.previousKeyPages === null ? {} : { keyPages: [...input.previousKeyPages] }),
  };
}

function readPages(result: CrawlResult, home: PageSnapshot | null): PageSnapshot[] {
  const others = result.pages.filter(
    (page) => page !== home && page.fetchError !== REQUEST_LIMIT_REACHED,
  );
  return (home === null ? others : [home, ...others]).slice(0, MAX_HEALTH_PAGES);
}

function unreachableOutcome(
  input: HealthCheckInput,
  meter: RequestMeter,
  home: PageSnapshot | null,
  detail: UnavailableDetail,
): HealthCheckOutcome {
  const homePage: HealthPage = {
    url: normalizeUrl(input.origin),
    status: detail.httpStatus ?? (home !== null && home.status > 0 ? home.status : null),
    isHtml: false,
    title: null,
    h1: null,
    structuredDataTypes: [],
  };
  return {
    status: 'unreachable',
    summary: { ...emptySummary(input), requestCount: meter.count, pages: [homePage] },
    findings: [detail],
    bytes: meter.bytes,
  };
}

interface HomeRead {
  readonly page: PageSnapshot | null;
  readonly verdict: HomeVerdict;
  readonly retried: boolean;
}

/** The home page as the crawl read it, or as the one re-try read it after a failure. */
async function readHome(
  input: HealthCheckInput,
  probes: HealthProbes,
  fetch: HealthFetch,
  result: CrawlResult,
): Promise<HomeRead> {
  const page = homeSnapshotOf(result, input.origin);
  const verdict = verdictOfSnapshot(page);
  if (verdict.kind !== 'failed') return { page, verdict, retried: false };
  const retry = await retryHome(input, probes, fetch);
  return { page: retry.page ?? page, verdict: retry.verdict, retried: true };
}

interface SiteProbes {
  readonly robots: ReturnType<typeof robotsFindings>;
  readonly tls: Awaited<ReturnType<typeof certificateCheck>>;
  readonly homeTtfbMs: number | null;
  readonly llmsTxt: HealthSummary['llmsTxt'];
}

/**
 * The site-level probes after the crawl. Timing goes before llms.txt: llms.txt may spend several
 * requests on redirects, and three timing samples are what the slow-response finding needs.
 */
async function probeSite(
  input: HealthCheckInput,
  probes: HealthProbes,
  run: { readonly meter: RequestMeter; readonly fetch: HealthFetch; readonly result: CrawlResult },
  homeAnswered: boolean,
): Promise<SiteProbes> {
  const robots = robotsFindings(run.result, run.meter);
  const tls = await certificateCheck(input, probes, run.meter);
  const homeTtfbMs = homeAnswered ? await homeTiming(input.origin, run.fetch) : null;
  const llmsTxt = await llmsTxtCheck(input.origin, run.fetch);
  return { robots, tls, homeTtfbMs, llmsTxt };
}

function findingsOf(
  verdict: HomeVerdict,
  site: SiteProbes,
  pageRules: readonly HealthFindingDetail[],
): HealthFindingDetail[] {
  return [
    ...(verdict.kind === 'blocked' ? [verdict.detail] : []),
    ...(site.robots.finding === null ? [] : [site.robots.finding]),
    ...site.tls.findings,
    ...(site.llmsTxt === 'missing' ? [{ kind: 'llms-txt-missing' as const }] : []),
    ...pageRules,
  ];
}

function isPartial(meter: RequestMeter, home: HomeRead, result: CrawlResult): boolean {
  const stoppedShort = result.stoppedEarly && result.pendingQueue.length > 0;
  return meter.limitReached || home.retried || home.verdict.kind !== 'ok' || stoppedShort;
}

/** Runs every probe of one weekly check. Throws only for a failure that is ours. */
export async function runHealthChecks(
  input: HealthCheckInput,
  probes: HealthProbes,
): Promise<HealthCheckOutcome> {
  const meter = new RequestMeter();
  const fetch = countedFetch(probes.fetch, meter);
  const result = await crawlSite(input, probes, meter);
  if (input.signal?.aborted === true) throw new HealthCheckInterruptedError('cancelled');
  const home = await readHome(input, probes, fetch, result);
  if (home.verdict.kind === 'failed') {
    return unreachableOutcome(input, meter, home.page, home.verdict.detail);
  }
  const { verdict } = home;
  const pages = readPages(result, home.page);
  const keyPages = keyPageState(input, result, home.page, pages, verdict.kind === 'ok');
  const site = await probeSite(input, probes, { meter, fetch, result }, verdict.kind === 'ok');
  // Only the home page and the key pages are judged, and only they are what the run "checked":
  // a page that left the set was read but not judged, so the summary does not list it.
  const judged = new Set([keyPages.homeUrl, ...keyPages.selection.keyPages]);
  const checked = pages.filter((page) => page === home.page || judged.has(page.normalizedUrl));
  const rulePages = checked.filter((page) => isOkHtml(page) && judged.has(page.normalizedUrl));
  return {
    status: isPartial(meter, home, result) ? 'partial' : 'completed',
    summary: {
      version: 1,
      checkedUrl: keyPages.homeUrl,
      reachable: verdict.kind !== 'not-read' || pages.length > 0,
      homeTtfbMs: site.homeTtfbMs,
      egressLocation: input.egressLocation,
      requestCount: meter.count,
      pages: checked.map(healthPageOf),
      keyPagesChanged: keyPages.selection.changed,
      sitemapPaths: keyPages.sitemapPaths,
      directoryLinks: directoryLinksOf(
        pages.map((page) => ({ url: page.finalUrl, html: isOkHtml(page) ? page.html : null })),
        input.catalog,
      ),
      aiCrawlers: site.robots.aiCrawlers,
      certificate: site.tls.certificate,
      llmsTxt: site.llmsTxt,
      keyPages: [...keyPages.selection.keyPages],
      retiredPages: keyPages.retired.slice(0, MAX_RETIRED_PAGES),
    },
    findings: findingsOf(verdict, site, pageRuleFindings(result, input.origin, rulePages)),
    bytes: meter.bytes,
  };
}
