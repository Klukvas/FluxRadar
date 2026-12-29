// The exchange-rate cache of /billing/prices (D-C96), with a fake transport.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../http/logger.ts';
import { fixedClock } from '../monitoring/clock.ts';
import { FX_MAX_BODY_BYTES, FX_TIMEOUT_MS, NBP_URL, NBU_URL, createFxCache } from './fx-cache.ts';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const nbu = [{ rate: 42.1537, exchangedate: '18.01.2027' }];
const nbp = { rates: [{ mid: 3.6214, effectiveDate: '2027-01-17' }] };
const json = (body: unknown): Response => new Response(JSON.stringify(body));
const good = (url: string): Response => json(url === NBU_URL ? nbu : nbp);
const BOTH = {
  uah: { perUsd: 42.1537, rateDate: '2027-01-18', source: 'NBU' },
  pln: { perUsd: 3.6214, rateDate: '2027-01-17', source: 'NBP' },
};
const NEITHER = { uah: null, pln: null };

function setup(answerFor: (url: string) => Response | Promise<Response> = good) {
  const clock = fixedClock('2027-01-20T10:00:00Z');
  const calls: { url: string; init: RequestInit }[] = [];
  let respond = answerFor;
  const transport = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond(url);
  }) as unknown as typeof fetch;
  const cache = createFxCache({ fetch: transport, now: clock.now, logger: silentLogger });
  return {
    clock,
    calls,
    cache,
    answerWith: (next: typeof answerFor) => {
      respond = next;
    },
  };
}

/** Lets a refresh that was just started run to its end. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

async function firstRead(kit: ReturnType<typeof setup>) {
  kit.cache.current();
  await settle();
  return kit.cache.current();
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the exchange-rate cache', () => {
  it('abandons the body of a refused answer', async () => {
    const abandoned: string[] = [];
    const kit = setup(
      (url) =>
        new Response(new ReadableStream({ cancel: () => void abandoned.push(url) }), {
          status: 503,
        }),
    );

    await firstRead(kit);

    expect(abandoned).toEqual([NBU_URL, NBP_URL]);
  });

  it('fetches nothing until it is read, and the first read does not wait', async () => {
    const kit = setup();
    expect(kit.calls).toHaveLength(0);

    expect(kit.cache.current()).toBeNull();
    await settle();

    expect(kit.calls.map((call) => call.url)).toEqual([NBU_URL, NBP_URL]);
    expect(kit.calls.every((call) => call.init.redirect === 'error')).toBe(true);
    expect(kit.cache.current()).toEqual(BOTH);
  });

  it('shares one refresh between many reads and refreshes after 23 hours', async () => {
    const kit = setup();
    for (let read = 0; read < 50; read += 1) kit.cache.current();
    await settle();
    kit.clock.advanceMs(22 * HOUR_MS);
    for (let read = 0; read < 50; read += 1) kit.cache.current();
    await settle();
    expect(kit.calls).toHaveLength(2);

    kit.clock.advanceMs(HOUR_MS + MINUTE_MS);
    expect(kit.cache.current()).toEqual(BOTH);
    await settle();

    expect(kit.calls).toHaveLength(4);
  });

  it('never serves a value fetched more than 24 hours ago', async () => {
    const kit = setup();
    await firstRead(kit);
    kit.answerWith(() => Promise.reject(new Error('offline')));

    kit.clock.advanceMs(24 * HOUR_MS);
    expect(kit.cache.current()).toEqual(BOTH);
    kit.clock.advanceMs(MINUTE_MS);

    expect(kit.cache.current()).toEqual(NEITHER);
  });

  it('counts freshness from the fetch, not from the bank date', async () => {
    const kit = setup((url) =>
      url === NBU_URL ? json(nbu) : json({ rates: [{ mid: 3.6, effectiveDate: '2027-01-15' }] }),
    );
    await firstRead(kit);
    kit.clock.advanceMs(HOUR_MS);

    expect(kit.cache.current()?.pln?.rateDate).toBe('2027-01-15');
  });

  it('keeps each currency on its own', async () => {
    const kit = setup((url) => (url === NBU_URL ? new Response('', { status: 500 }) : json(nbp)));

    expect(await firstRead(kit)).toEqual({ uah: null, pln: BOTH.pln });
  });

  it.each([
    ['malformed JSON', () => new Response('{"rates":')],
    [
      'a rate out of range',
      (url: string) =>
        json(
          url === NBU_URL
            ? [{ rate: 4.2, exchangedate: '18.01.2027' }]
            : { rates: [{ mid: 36, effectiveDate: '2027-01-17' }] },
        ),
    ],
    ['a redirect', (url: string) => new Response(good(url).body, { status: 302 })],
    [
      'a body over the cap',
      (url: string) =>
        new Response(JSON.stringify(url === NBU_URL ? nbu : nbp) + ' '.repeat(FX_MAX_BODY_BYTES)),
    ],
  ])('serves nothing for %s', async (_name, answerFor) => {
    expect(await firstRead(setup(answerFor))).toEqual(NEITHER);
  });

  it('waits 15 minutes after a failure before trying again', async () => {
    const kit = setup(() => Promise.reject(new Error('offline')));
    await firstRead(kit);
    kit.clock.advanceMs(14 * MINUTE_MS);
    kit.cache.current();
    await settle();
    expect(kit.calls).toHaveLength(2);

    kit.answerWith(good);
    kit.clock.advanceMs(MINUTE_MS);
    kit.cache.current();
    await settle();

    expect(kit.cache.current()).toEqual(BOTH);
  });

  it('gives up on a source that does not answer in three seconds', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const hanging = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        const signal = init.signal as AbortSignal;
        signals.push(signal);
        signal.addEventListener('abort', () => reject(signal.reason));
      })) as unknown as typeof fetch;
    const cache = createFxCache({ fetch: hanging, now: () => new Date(), logger: silentLogger });
    cache.current();

    await vi.advanceTimersByTimeAsync(FX_TIMEOUT_MS - 1);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);

    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
    expect(cache.current()).toEqual(NEITHER);
  });
});
