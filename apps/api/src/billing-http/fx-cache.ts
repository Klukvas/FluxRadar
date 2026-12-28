// The exchange rates /billing/prices shows next to the USD prices (D-C96): the
// national banks of Ukraine and Poland, read at fixed addresses, kept in memory.
//
// A read never waits and never fails: it answers with what is fresh and, when
// that is missing or getting old, starts one refresh for the next read. Freshness
// is counted from the fetch, not from the bank's date (Poland publishes no table
// at weekends). Nothing is fetched until the first read.

import type { SubscriptionOffers } from '@fluxradar/contracts';
import { z } from 'zod';

import { describeError, type ApiLogger } from '../http/logger.ts';

export type FxRates = NonNullable<SubscriptionOffers['fx']>;
type UahRate = NonNullable<FxRates['uah']>;
type PlnRate = NonNullable<FxRates['pln']>;

export const NBU_URL =
  'https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?valcode=USD&json';
export const NBP_URL = 'https://api.nbp.pl/api/exchangerates/rates/A/USD/?format=json';

const HOUR_MS = 60 * 60 * 1000;
export const FX_REFRESH_AFTER_MS = 23 * HOUR_MS;
export const FX_MAX_AGE_MS = 24 * HOUR_MS;
export const FX_RETRY_AFTER_MS = 15 * 60 * 1000;
export const FX_TIMEOUT_MS = 3_000;
export const FX_MAX_BODY_BYTES = 64 * 1024;

const nbuSchema = z
  .array(
    z.object({
      rate: z.number().min(20).max(200),
      exchangedate: z.string().regex(/^\d{2}\.\d{2}\.\d{4}$/),
    }),
  )
  .min(1);

const nbpSchema = z.object({
  rates: z
    .array(
      z.object({
        mid: z.number().min(2).max(10),
        effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      }),
    )
    .min(1),
});

function parseNbu(body: unknown): UahRate {
  const [entry] = nbuSchema.parse(body);
  if (entry === undefined) throw new Error('NBU answered with no rate');
  const [day, month, year] = entry.exchangedate.split('.');
  return { perUsd: entry.rate, rateDate: `${year}-${month}-${day}`, source: 'NBU' };
}

function parseNbp(body: unknown): PlnRate {
  const [entry] = nbpSchema.parse(body).rates;
  if (entry === undefined) throw new Error('NBP answered with no rate');
  return { perUsd: entry.mid, rateDate: entry.effectiveDate, source: 'NBP' };
}

/** The body as text, abandoned as soon as it is larger than a rate answer can be. */
async function readCapped(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (reader === undefined) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > FX_MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error('the rate answer is too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchJson(transport: typeof fetch, url: string): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new Error('the rate request timed out')),
    FX_TIMEOUT_MS,
  );
  try {
    const response = await transport(url, {
      redirect: 'error',
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    if (!response.ok) {
      // An unread body would keep its connection open.
      await response.body?.cancel();
      throw new Error(`the rate source answered ${String(response.status)}`);
    }
    return JSON.parse(await readCapped(response)) as unknown;
  } finally {
    clearTimeout(timeout);
  }
}

interface Fetched<T> {
  readonly rate: T;
  readonly atMs: number;
}

export interface FxCacheDeps {
  readonly fetch: typeof fetch;
  readonly now: () => Date;
  readonly logger: ApiLogger;
}

export interface FxCache {
  /** Null until the first refresh has finished; after that each currency is fresh or null. */
  current(): FxRates | null;
}

export function createFxCache(deps: FxCacheDeps): FxCache {
  let uah: Fetched<UahRate> | null = null;
  let pln: Fetched<PlnRate> | null = null;
  let refresh: Promise<void> | null = null;
  let failedAtMs: number | null = null;
  let hasRefreshed = false;

  async function load<T>(
    url: string,
    parse: (body: unknown) => T,
    source: string,
  ): Promise<Fetched<T> | null> {
    try {
      const rate = parse(await fetchJson(deps.fetch, url));
      return { rate, atMs: deps.now().getTime() };
    } catch (error) {
      failedAtMs = deps.now().getTime();
      deps.logger.warn('billing.fx-refresh-failed', { source, error: describeError(error) });
      return null;
    }
  }

  async function refreshBoth(): Promise<void> {
    failedAtMs = null;
    const [nextUah, nextPln] = await Promise.all([
      load(NBU_URL, parseNbu, 'NBU'),
      load(NBP_URL, parseNbp, 'NBP'),
    ]);
    // A failed currency keeps its last value: it is served only while still fresh.
    uah = nextUah ?? uah;
    pln = nextPln ?? pln;
    hasRefreshed = true;
  }

  const isDue = (entry: Fetched<unknown> | null, nowMs: number): boolean =>
    entry === null || nowMs - entry.atMs > FX_REFRESH_AFTER_MS;

  const fresh = <T>(entry: Fetched<T> | null, nowMs: number): T | null =>
    entry !== null && nowMs - entry.atMs <= FX_MAX_AGE_MS ? entry.rate : null;

  return {
    current() {
      const nowMs = deps.now().getTime();
      const isBackedOff = failedAtMs !== null && nowMs - failedAtMs < FX_RETRY_AFTER_MS;
      const answer = hasRefreshed ? { uah: fresh(uah, nowMs), pln: fresh(pln, nowMs) } : null;
      if (refresh === null && !isBackedOff && (isDue(uah, nowMs) || isDue(pln, nowMs))) {
        refresh = refreshBoth().finally(() => {
          refresh = null;
        });
      }
      return answer;
    },
  };
}
