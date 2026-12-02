import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { API_PACKAGE_ROOT } from '../../test-utils/template-db.ts';

import type { FetchLike, FetchRedirect } from '../fetch-like.ts';
import { readOpenAiAdsConfig, type OpenAiAdsConfig } from './config.ts';
import {
  OPENAI_ADS_ERROR_DETAIL_CHARS,
  OPENAI_ADS_EVENTS_URL,
  orderCreatedEvent,
  sendOrderCreated,
  type PaidOrder,
} from './conversion.ts';
import { OPENAI_OPPREF_PATTERN, isWellFormedOppref, openAiOpprefSchema } from './oppref.ts';

// OPENAI-ADS-001: what one confirmed order tells OpenAI, and what it never does.
//
// Pure: no database and no network. The webhook path that decides WHEN this
// runs is pinned in openai-ads-002 against a real database.

const API_KEY = 'oa-conv-key-value';

const CONFIG: OpenAiAdsConfig = {
  pixelId: 'px_123',
  apiKey: API_KEY,
  sourceUrl: 'https://fluxradar.net/checkout/return',
};

const ORDER: PaidOrder = {
  reference: 'frcs_7b0c1f9e-1111-4222-8333-944455556666',
  plan: 'Complete',
  oppref: 'opp_AbC-123.x~y=',
  paidAt: new Date('2026-12-01T10:00:00.000Z'),
};

interface Captured {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

function answering(status: number, captured: Captured[]): FetchLike {
  return (url, init) => {
    captured.push({ url, headers: init.headers, body: JSON.parse(init.body) as unknown });
    return Promise.resolve(new Response('{}', { status }));
  };
}

/**
 * The web app's copy of the rule, read from its source: the web app does not
 * depend on any package the API could share it through, so this is how the two
 * are held to one rule.
 */
function webOpprefPattern(): RegExp {
  const source = readFileSync(
    join(API_PACKAGE_ROOT, '..', 'web', 'src', 'analytics-attribution.ts'),
    'utf8',
  );
  const literal = /const OPENAI_CLICK_ID = \/(.+)\/([a-z]*);/.exec(source);
  if (literal === null) throw new Error('OPENAI_CLICK_ID is gone from analytics-attribution.ts');
  return new RegExp(literal[1] ?? '', literal[2]);
}

/** Opaque means any printable token: these are all click ids OpenAI could send. */
const ACCEPTED = [
  'opp_AbC-123.x~y=',
  'a+b/c=d',
  'a%2Bb',
  '"quoted"\\back<>{}[]|^`',
  '!',
  'a'.repeat(512),
];

/** Whitespace, control characters, non-ASCII, nothing, and too much. */
const REJECTED = [
  '',
  'has space',
  'tab\there',
  'line\nbreak',
  'é',
  'ключ',
  '\u0000',
  'a'.repeat(513),
];

describe('OPENAI-ADS-001 the oppref rule', () => {
  it('accepts any printable token and refuses anything else', () => {
    for (const value of ACCEPTED) expect(isWellFormedOppref(value), value).toBe(true);
    for (const value of REJECTED) expect(isWellFormedOppref(value), value).toBe(false);
    expect(isWellFormedOppref(['opp_1'])).toBe(false);
  });

  it('is the same rule the web app keeps a click id by', () => {
    const web = webOpprefPattern();
    expect(web.source).toBe(OPENAI_OPPREF_PATTERN.source);
    expect(web.flags).toBe(OPENAI_OPPREF_PATTERN.flags);
    for (const value of ACCEPTED) expect(web.test(value), value).toBe(true);
    for (const value of REJECTED) expect(web.test(value), value).toBe(false);
  });

  it('drops a malformed value instead of failing the request it came with', () => {
    expect(openAiOpprefSchema.parse('opp_1')).toBe('opp_1');
    expect(openAiOpprefSchema.parse(undefined)).toBeUndefined();
    expect(openAiOpprefSchema.parse('opp 1')).toBeUndefined();
    expect(openAiOpprefSchema.parse(['opp_1'])).toBeUndefined();
  });
});

describe('OPENAI-ADS-001 configuration', () => {
  it('is off, naming what is missing, unless both variables are set', () => {
    expect(readOpenAiAdsConfig({ FRONTEND_ORIGIN: 'https://fluxradar.net' })).toEqual({
      state: 'not_configured',
      reason: 'OPENAI_ADS_PIXEL_ID and OPENAI_ADS_CONVERSIONS_API_KEY not set',
    });
    expect(
      readOpenAiAdsConfig({
        OPENAI_ADS_PIXEL_ID: 'px_1',
        FRONTEND_ORIGIN: 'https://fluxradar.net',
      }),
    ).toEqual({ state: 'not_configured', reason: 'OPENAI_ADS_CONVERSIONS_API_KEY not set' });
    expect(
      readOpenAiAdsConfig({
        OPENAI_ADS_PIXEL_ID: '  ',
        OPENAI_ADS_CONVERSIONS_API_KEY: API_KEY,
        FRONTEND_ORIGIN: 'https://fluxradar.net',
      }).state,
    ).toBe('not_configured');
  });

  it('reports from the web app’s checkout return page', () => {
    expect(
      readOpenAiAdsConfig({
        OPENAI_ADS_PIXEL_ID: ' px_1 ',
        OPENAI_ADS_CONVERSIONS_API_KEY: API_KEY,
        FRONTEND_ORIGIN: 'https://fluxradar.net/',
      }),
    ).toEqual({
      state: 'configured',
      config: {
        pixelId: 'px_1',
        apiKey: API_KEY,
        sourceUrl: 'https://fluxradar.net/checkout/return',
      },
    });
  });

  it('stays off without a usable web origin, and never puts the key in the reason', () => {
    for (const origin of [undefined, 'not a url', 'ftp://fluxradar.net']) {
      const result = readOpenAiAdsConfig({
        OPENAI_ADS_PIXEL_ID: 'px_1',
        OPENAI_ADS_CONVERSIONS_API_KEY: API_KEY,
        ...(origin === undefined ? {} : { FRONTEND_ORIGIN: origin }),
      });
      expect(result.state).toBe('not_configured');
      expect(JSON.stringify(result)).not.toContain(API_KEY);
    }
  });
});

describe('OPENAI-ADS-001 the order_created event', () => {
  it('carries the order, the click id and the page, and nothing about the buyer', () => {
    expect(orderCreatedEvent(ORDER, CONFIG.sourceUrl)).toEqual({
      id: `fluxradar_checkout_${ORDER.reference}`,
      type: 'order_created',
      timestamp_ms: Date.parse('2026-12-01T10:00:00.000Z'),
      oppref: 'opp_AbC-123.x~y=',
      source_url: 'https://fluxradar.net/checkout/return',
      action_source: 'web',
      data: {
        type: 'contents',
        amount: 8700,
        currency: 'USD',
        contents: [{ id: 'Complete', name: 'Complete', content_type: 'plan', quantity: 1 }],
      },
    });
    expect(orderCreatedEvent({ ...ORDER, plan: 'Basic' }, CONFIG.sourceUrl).data.amount).toBe(3900);
  });

  it('is the same event for the same order, so OpenAI can drop a repeat', () => {
    const later = { ...ORDER, paidAt: new Date('2026-12-01T11:00:00.000Z') };
    expect(orderCreatedEvent(later, CONFIG.sourceUrl).id).toBe(
      orderCreatedEvent(ORDER, CONFIG.sourceUrl).id,
    );
  });
});

describe('OPENAI-ADS-001 sending', () => {
  const event = orderCreatedEvent(ORDER, CONFIG.sourceUrl);

  it('posts one batch to the pixel with the key as a bearer token', async () => {
    const captured: Captured[] = [];
    const result = await sendOrderCreated(
      { config: CONFIG, fetchImpl: answering(200, captured) },
      event,
    );

    expect(result).toEqual({ ok: true });
    expect(captured).toHaveLength(1);
    expect(captured[0]?.url).toBe(`${OPENAI_ADS_EVENTS_URL}?pid=px_123`);
    expect(captured[0]?.headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(captured[0]?.headers['Content-Type']).toBe('application/json');
    expect(captured[0]?.body).toEqual({ events: [event] });
    // Not a validation dry run, and no user object of any kind.
    expect(JSON.stringify(captured[0]?.body)).not.toContain('validate_only');
    expect(JSON.stringify(captured[0]?.body)).not.toContain('"user"');
  });

  /** OpenAI answering 400 with exactly this body. */
  function refusingWith(body: string): FetchLike {
    return () => Promise.resolve(new Response(body, { status: 400 }));
  }

  async function reasonFor(body: string, sent = event): Promise<string> {
    const result = await sendOrderCreated({ config: CONFIG, fetchImpl: refusingWith(body) }, sent);
    expect(result).toMatchObject({ ok: false, status: 400 });
    return result.ok ? '' : result.reason;
  }

  it('quotes the code and type of a JSON refusal, never its message', async () => {
    const reason = await reasonFor(
      JSON.stringify({
        error: {
          code: 'invalid_timestamp',
          type: 'invalid_request_error',
          message: `timestamp_ms is too old for oppref ${event.oppref}`,
          param: 'events[0].oppref',
        },
      }),
    );
    expect(reason).toBe(
      'OpenAI refused the event (HTTP 400): invalid_timestamp: invalid_request_error',
    );
  });

  it('masks the click id and the key inside a quoted field', async () => {
    const awkward = { ...event, oppref: 'a"b\\c/d+e<&>' };
    const reason = await reasonFor(
      JSON.stringify({
        error: {
          code: `x${awkward.oppref}`,
          type: `key\nBearer ${API_KEY}`,
          message: `oppref ${awkward.oppref}`,
        },
      }),
      awkward,
    );
    expect(reason).toBe('OpenAI refused the event (HTTP 400): x[oppref]: key Bearer [api-key]');
  });

  it('reports only the status for a body that is not a JSON error object', async () => {
    for (const body of [
      `<html>oppref ${event.oppref} &#x61; ${API_KEY}</html>`,
      `oppref=${event.oppref}`,
      '',
      '[]',
      JSON.stringify({ error: 'flat string' }),
      JSON.stringify({ error: { code: 42, details: event.oppref } }),
      JSON.stringify({ error: { message: `oppref ${event.oppref} is unknown` } }),
      JSON.stringify({ message: event.oppref }),
    ]) {
      expect(await reasonFor(body), body).toBe('OpenAI refused the event (HTTP 400)');
    }
  });

  // A repeated echo used to slide a fragment cut at the read boundary into the
  // quoted text. A body too long to read whole is now not quoted at all.
  it('quotes nothing from a body too long to read whole', async () => {
    const echo = JSON.stringify({ error: { message: `${event.oppref} `.repeat(400) } });
    expect(echo.length).toBeGreaterThan(4096);
    const reason = await reasonFor(echo);
    expect(reason).toBe('OpenAI refused the event (HTTP 400)');
    for (let length = 4; length <= event.oppref.length; length += 1) {
      expect(reason).not.toContain(event.oppref.slice(0, length));
    }
  });

  it('keeps no more of a quoted field than a log line needs', async () => {
    const code = `${'x'.repeat(OPENAI_ADS_ERROR_DETAIL_CHARS - 3)}${event.oppref}${'y'.repeat(500)}`;
    const reason = await reasonFor(JSON.stringify({ error: { code } }));
    const quoted = reason.replace('OpenAI refused the event (HTTP 400): ', '');
    expect(quoted).toHaveLength(OPENAI_ADS_ERROR_DETAIL_CHARS);
    expect(quoted).not.toContain(event.oppref.slice(0, 4));
    expect(reason).not.toContain(API_KEY);
  });

  // A redirect would carry the Authorization header to a host nobody named.
  // The request asks fetch to refuse one, and a redirect answer is a failure.
  it('refuses to be redirected, and does not follow a redirect answer', async () => {
    const requests: { readonly url: string; readonly redirect: FetchRedirect | undefined }[] = [];
    const redirecting: FetchLike = (url, init) => {
      requests.push({ url, redirect: init.redirect });
      return Promise.resolve(
        new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/' } }),
      );
    };
    const result = await sendOrderCreated({ config: CONFIG, fetchImpl: redirecting }, event);

    expect(result).toEqual({
      ok: false,
      status: 302,
      reason: 'OpenAI refused the event (HTTP 302)',
    });
    expect(requests).toEqual([{ url: `${OPENAI_ADS_EVENTS_URL}?pid=px_123`, redirect: 'error' }]);

    // What real fetch does with `redirect: 'error'`: it rejects, and that is a
    // failure like any unreachable host.
    const rejecting: FetchLike = () => Promise.reject(new TypeError('fetch failed: redirect'));
    expect(await sendOrderCreated({ config: CONFIG, fetchImpl: rejecting }, event)).toEqual({
      ok: false,
      status: null,
      reason: 'OpenAI could not be reached',
    });
  });

  it('gives up on a hanging request, and keeps the key out of what it reports', async () => {
    const hanging: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        if (init.signal.aborted) reject(init.signal.reason);
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      });
    const shutdown = new AbortController();
    const pending = sendOrderCreated(
      { config: CONFIG, fetchImpl: hanging, signal: shutdown.signal },
      event,
    );
    shutdown.abort();
    const result = await pending;
    expect(result).toMatchObject({ ok: false, status: null });

    const leaking: FetchLike = () => Promise.reject(new Error(`boom Bearer ${API_KEY}`));
    const failed = await sendOrderCreated({ config: CONFIG, fetchImpl: leaking }, event);
    expect(failed).toEqual({ ok: false, status: null, reason: 'OpenAI could not be reached' });
    expect(JSON.stringify(failed)).not.toContain(API_KEY);
  });
});
