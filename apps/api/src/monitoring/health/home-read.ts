// What the home page says about the site in one weekly check: answered, refused, not read, or
// failed. Only a network failure or a 5xx on two attempts is a failed home (P6); a refusal or a
// bot challenge is a blocked check, and a home this run could not finish reading (the request
// limit, or more redirects than one request may follow) is not read, never an unavailable site.

import type { PageSnapshot } from '@fluxradar/crawler';
import { normalizeUrl } from '@fluxradar/fingerprint';
import {
  RedirectLimitError,
  RequestAbortedError,
  SsrfBlockedError,
  TimeoutError,
  type SafeFetchResult,
} from '@fluxradar/safe-fetch';

import type { HealthFetch, HealthProbes } from './checks.ts';
import type { HealthFindingDetail } from './finding-kinds.ts';

export const UNAVAILABLE_RETRY_DELAY_MS = 30_000;
export const PROBE_TIMEOUT_MS = 10_000;
export const REQUEST_LIMIT_REACHED = 'health check request limit reached';
export const SITEMAP_LIMIT_REACHED = 'health check sitemap limit reached';
/** The message safe-fetch's RedirectLimitError carries, as a crawl snapshot keeps it. */
const REDIRECT_LIMIT_MESSAGE = /^safe-fetch: redirect limit of \d+ exceeded$/;
const BLOCKED_STATUSES: readonly number[] = [403, 429, 451];
/**
 * What only a challenge page carries, on any status: the interstitial's own title (an ordinary
 * page is never titled so) and the vendors' challenge scripts and frames. A script a vendor injects
 * into every page it merely fronts (Cloudflare's `/cdn-cgi/challenge-platform/.../scripts/jsd/`,
 * Incapsula's bare `_incapsula_resource`, DDoS-Guard's `check.ddos-guard.net`, Sucuri's
 * privacy-policy seal, Akamai's `errors.edgesuite.net`, or a bare vendor path prefix) says only
 * that the site uses the vendor, so none of those is a marker anywhere in this file.
 */
const CHALLENGE_PAGE_MARKERS: readonly string[] = [
  '<title>just a moment...</title>',
  '<title>attention required! | cloudflare</title>',
  '/.well-known/ddos-guard/js-challenge',
  // Sucuri's JavaScript challenge sets its cookie from this variable.
  'sucuri_cloudproxy_js',
  // The frame of Imperva's JavaScript challenge; its ordinary sensor script has another query.
  '_incapsula_resource?cwudnsai=',
];

/**
 * AWS WAF answers a challenge with a 202 and a CAPTCHA (`captcha.awswaf.com`) with a 405, on a
 * page that loads its script. The same script on a 200 is a site's own captcha widget, so the
 * status is part of the marker.
 */
const AWS_WAF_CHALLENGE_STATUSES: readonly number[] = [202, 405];
const AWS_WAF_MARKERS: readonly string[] = ['awswaf', 'aws-waf-token'];

/**
 * Text that a challenge carries but an ordinary page can too (a seal, a blog post about bot
 * checks). It decides only on an answer that is not a 2xx, or on a small document with no `<h1>`
 * (see `isInterstitialShaped`): a real page has a heading and a body.
 */
const CHALLENGE_TEXT_MARKERS: readonly string[] = [
  // Cloudflare
  'cf-chl-',
  '_cf_chl_opt',
  'cf-browser-verification',
  'checking your browser',
  'verifying you are human',
  // DataDome
  'captcha-delivery.com',
  // PerimeterX / HUMAN
  'px-captcha',
];

/** Only the orchestrator of a challenge: the per-page JSD script lives under `scripts/`. */
const CLOUDFLARE_ORCHESTRATOR = /\/cdn-cgi\/challenge-platform\/(?:h\/[a-z0-9]+\/)?orchestrate\//;

// A vendor's name also heads its error page for a down origin, so on a 5xx it is not a refusal.
/** DDoS-Guard's page title, read like the page markers on any other status. */
const DDOS_GUARD_TITLE = '<title>ddos-guard</title>';
/** Read like the text markers: Imperva's incident id and Sucuri's firewall name. */
const VENDOR_NAME_TEXTS: readonly string[] = ['incapsula incident id', 'sucuri website firewall'];

/** An interstitial is a few KB of markup; a page this long is a real page. */
const INTERSTITIAL_MAX_CHARS = 30_000;
const HEADING_ONE = /<h1[\s>]/i;

/** A document that can be an interstitial: short and without a main heading. */
function isInterstitialShaped(html: string): boolean {
  return html.length <= INTERSTITIAL_MAX_CHARS && !HEADING_ONE.test(html);
}

/** A failure on our side of the wire: the job is retried, the site is not blamed. */
export class HealthCheckInterruptedError extends Error {
  constructor(reason: string) {
    super(`health check interrupted: ${reason}`);
    this.name = 'HealthCheckInterruptedError';
  }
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

/**
 * A request this run stopped itself: over the request or sitemap limit, or past the redirects one
 * request may follow. The site answered every hop, so it says nothing about the site being down.
 */
function stoppedByUs(error: unknown): boolean {
  if (error instanceof RedirectLimitError) return true;
  const message = error instanceof Error ? error.message : String(error);
  return (
    message === REQUEST_LIMIT_REACHED ||
    message === SITEMAP_LIMIT_REACHED ||
    REDIRECT_LIMIT_MESSAGE.test(message)
  );
}

/** A crawled page whose read ended at our own redirect cap: it was not read, whatever the site is. */
export function stoppedAtRedirectCap(page: Pick<PageSnapshot, 'fetchError'>): boolean {
  return page.fetchError !== undefined && REDIRECT_LIMIT_MESSAGE.test(page.fetchError);
}

export function headerValue(headers: Readonly<Record<string, string>>, name: string): string {
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return entry?.[1] ?? '';
}

/**
 * Whether an answer is a bot-protection interstitial. `status` is the answer's HTTP status; left
 * out, the answer is judged by its shape alone, like a 2xx.
 */
export function isBotChallenge(response: {
  readonly status?: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly html: string | null;
}): boolean {
  if (headerValue(response.headers, 'cf-mitigated').toLowerCase() === 'challenge') return true;
  if (response.html === null) return false;
  const head = response.html.slice(0, 20_000).toLowerCase();
  const isServerError = response.status !== undefined && response.status >= 500;
  if (CHALLENGE_PAGE_MARKERS.some((marker) => head.includes(marker))) return true;
  if (!isServerError && head.includes(DDOS_GUARD_TITLE)) return true;
  if (
    response.status !== undefined &&
    AWS_WAF_CHALLENGE_STATUSES.includes(response.status) &&
    AWS_WAF_MARKERS.some((marker) => head.includes(marker))
  ) {
    return true;
  }
  const isSuccess =
    response.status === undefined || (response.status >= 200 && response.status < 300);
  if (isSuccess && !isInterstitialShaped(response.html)) return false;
  if (!isServerError && VENDOR_NAME_TEXTS.some((marker) => head.includes(marker))) return true;
  return (
    CLOUDFLARE_ORCHESTRATOR.test(head) ||
    CHALLENGE_TEXT_MARKERS.some((marker) => head.includes(marker))
  );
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
  if (page.fetchError !== undefined) {
    if (stoppedByUs(new Error(page.fetchError))) return { kind: 'not-read' };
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

export function looksLikeHtml(contentType: string, body: string): boolean {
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

function safeNormalize(url: string): string | null {
  try {
    return normalizeUrl(url);
  } catch {
    return null;
  }
}

export function homeSnapshotOf(
  pages: readonly PageSnapshot[],
  origin: string,
): PageSnapshot | null {
  const home = normalizeUrl(origin);
  return (
    pages.find((page) => page.normalizedUrl === home || safeNormalize(page.finalUrl) === home) ??
    null
  );
}

/** Same site: the same host, `www.` aside, on the same port. */
export function sameSite(left: URL, right: URL): boolean {
  const bare = (url: URL): string => url.hostname.toLowerCase().replace(/^www\./, '');
  return bare(left) === bare(right) && left.port === right.port;
}

/**
 * Where the home page is actually served: the address its redirects ended at when that is still
 * the same site, else the origin. Probing there spares the later probes the same redirects again.
 */
export function servedHomeUrl(home: PageSnapshot | null, origin: string): string {
  if (home === null || home.fetchError !== undefined) return origin;
  let served: URL;
  try {
    served = new URL(home.finalUrl);
  } catch {
    return origin;
  }
  const start = new URL(origin);
  if (served.protocol !== start.protocol || !sameSite(served, start)) return origin;
  served.hash = '';
  return served.href;
}

/** The second attempt at an answer the first one did not get; not read when it may not be made. */
async function retryHome(
  input: { readonly origin: string; readonly signal?: AbortSignal; readonly retryDelayMs?: number },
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
    if (stoppedByUs(error)) return { verdict: { kind: 'not-read' }, page: null };
    return {
      verdict: {
        kind: 'failed',
        detail: { kind: 'site-unavailable', httpStatus: null, reason: networkReason(error) },
      },
      page: null,
    };
  }
}

export interface HomeRead {
  readonly page: PageSnapshot | null;
  readonly verdict: HomeVerdict;
  readonly retried: boolean;
}

/** The home page as the crawl read it, or as the one re-try read it after a failure. */
export async function readHome(
  input: { readonly origin: string; readonly signal?: AbortSignal; readonly retryDelayMs?: number },
  probes: HealthProbes,
  fetch: HealthFetch,
  crawledPages: readonly PageSnapshot[],
): Promise<HomeRead> {
  const page = homeSnapshotOf(crawledPages, input.origin);
  const verdict = verdictOfSnapshot(page);
  if (verdict.kind !== 'failed') return { page, verdict, retried: false };
  const retry = await retryHome(input, probes, fetch);
  return { page: retry.page ?? page, verdict: retry.verdict, retried: true };
}
