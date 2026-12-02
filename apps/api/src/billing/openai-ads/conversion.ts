import type { FetchLike } from '../fetch-like.ts';
import { planPriceUsd, type PaidPlan } from '../plans.ts';
import type { OpenAiAdsConfig } from './config.ts';

// One `order_created` event to the OpenAI Ads Conversions API.
//
// What it carries is the whole disclosure the cookie and privacy policies make:
// the order's amount and plan, the ad click id the buyer landed with, and the
// page it happened on. No `user` object — no email, no IP address, no user
// agent — so nothing in it names the buyer beyond the click id itself.

export const OPENAI_ADS_EVENTS_URL = 'https://bzr.openai.com/v1/events';

/**
 * Short, because nothing waits for it that matters: the webhook was answered
 * and the scan queued before the report starts, and a slow OpenAI must only
 * cost a lost measurement, never a held connection.
 */
export const OPENAI_ADS_TIMEOUT_MS = 5_000;

const USER_AGENT = 'FluxRadar-OpenAiAds/1.0';

/** How much of a refusal's quoted fields the log line keeps. */
export const OPENAI_ADS_ERROR_DETAIL_CHARS = 300;

/**
 * The most of a refusal's body that is read. A body longer than this is not
 * read on and not quoted at all: only a complete body can be parsed, and only a
 * parsed one can be masked field by field without leaving a fragment behind.
 */
const ERROR_BODY_READ_CHARS = 4_096;

/**
 * The fields of OpenAI's error object a log line may quote, in this order: the
 * two that name a kind of error. The message is free text written about the
 * request, so it is never quoted — it may repeat the click id in any form.
 */
const QUOTED_ERROR_FIELDS = ['code', 'type'] as const;

export interface OpenAiOrderCreatedEvent {
  readonly id: string;
  readonly type: 'order_created';
  readonly timestamp_ms: number;
  readonly oppref: string;
  readonly source_url: string;
  readonly action_source: 'web';
  readonly data: {
    readonly type: 'contents';
    readonly amount: number;
    readonly currency: 'USD';
    readonly contents: readonly [
      {
        readonly id: PaidPlan;
        readonly name: PaidPlan;
        readonly content_type: 'plan';
        readonly quantity: 1;
      },
    ];
  };
}

export interface PaidOrder {
  /** Our checkout reference (`frcs_…`): stable across every retry and redelivery. */
  readonly reference: string;
  readonly plan: PaidPlan;
  readonly oppref: string;
  /** When the payment was recorded. */
  readonly paidAt: Date;
}

/**
 * The id is derived from our own checkout reference, so a retry of the same
 * order is the same event: OpenAI keeps the first one it sees for a pixel,
 * event type and id, and drops the rest.
 */
export function orderCreatedEvent(order: PaidOrder, sourceUrl: string): OpenAiOrderCreatedEvent {
  return {
    id: `fluxradar_checkout_${order.reference}`,
    type: 'order_created',
    timestamp_ms: order.paidAt.getTime(),
    oppref: order.oppref,
    source_url: sourceUrl,
    action_source: 'web',
    data: {
      type: 'contents',
      // Minor units, as the API requires: the catalogue price, not the charge,
      // so a coupon or a currency conversion does not make one plan look like
      // two different products.
      amount: Math.round(planPriceUsd(order.plan) * 100),
      currency: 'USD',
      contents: [{ id: order.plan, name: order.plan, content_type: 'plan', quantity: 1 }],
    },
  };
}

export type SendResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: number | null; readonly reason: string };

export interface SendDeps {
  readonly config: OpenAiAdsConfig;
  readonly fetchImpl?: FetchLike;
  /** Aborted when the process shuts down. */
  readonly signal?: AbortSignal;
}

/** A refusal's body as far as it was read, and whether that was all of it. */
export interface BodyHead {
  readonly text: string;
  readonly complete: boolean;
}

/** The start of a response body: at most `limit` characters, and whether it ended there. */
async function readBodyHead(response: Response, limit: number): Promise<BodyHead> {
  const reader = response.body?.getReader();
  if (reader === undefined) return { text: '', complete: true };
  const decoder = new TextDecoder();
  let text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        text += decoder.decode();
        return text.length <= limit ? { text, complete: true } : { text: '', complete: false };
      }
      text += decoder.decode(chunk.value, { stream: true });
      if (text.length > limit) return { text: '', complete: false };
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** C0 controls and DEL: nothing a single log line should carry. */
function isControl(character: string): boolean {
  const code = character.charCodeAt(0);
  return code < 0x20 || code === 0x7f;
}

/** The string fields of OpenAI's error object that may be quoted, or none. */
function quotableErrorFields(text: string): readonly string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null) return [];
  const error = (parsed as Readonly<Record<string, unknown>>).error;
  if (typeof error !== 'object' || error === null) return [];
  return QUOTED_ERROR_FIELDS.map(
    (field) => (error as Readonly<Record<string, unknown>>)[field],
  ).filter((value): value is string => typeof value === 'string' && value !== '');
}

/**
 * Why OpenAI refused an event, fit for a log line.
 *
 * Only a body that was read whole and parses as JSON is quoted, and of it only
 * the string fields `error.code` and `error.type`, never the free-text message.
 * They are masked after decoding, where the click id and the key can appear only in the
 * one spelling they were sent in: no escape or entity can disguise one, and no
 * read boundary can cut one into a fragment the mask would miss. Anything else
 * — a body too long to read whole, HTML, plain text, an unexpected shape — is
 * reported by its status alone.
 */
export function refusalReason(
  status: number,
  body: BodyHead,
  event: OpenAiOrderCreatedEvent,
  apiKey: string,
): string {
  const bare = `OpenAI refused the event (HTTP ${status})`;
  const fields = body.complete ? quotableErrorFields(body.text) : [];
  const secrets = [
    [event.oppref, '[oppref]'],
    [apiKey, '[api-key]'],
  ] as const;
  const masked = fields
    .map((field) => secrets.reduce((text, [secret, mask]) => text.split(secret).join(mask), field))
    .join(': ');
  const detail = Array.from(masked, (character) => (isControl(character) ? ' ' : character))
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, OPENAI_ADS_ERROR_DETAIL_CHARS);
  return detail === '' ? bare : `${bare}: ${detail}`;
}

/**
 * Sends one event and says how it went. It never throws: the caller is detached
 * background work and has nothing to do with an exception but log it, which is
 * what the result is for. A success's body is not read; a refusal's is read
 * only when it is short, and quoted only as `refusalReason` allows, because it
 * is the one place OpenAI says what was wrong with the event.
 */
export async function sendOrderCreated(
  deps: SendDeps,
  event: OpenAiOrderCreatedEvent,
): Promise<SendResult> {
  const doFetch = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const signal =
    deps.signal === undefined
      ? AbortSignal.timeout(OPENAI_ADS_TIMEOUT_MS)
      : AbortSignal.any([deps.signal, AbortSignal.timeout(OPENAI_ADS_TIMEOUT_MS)]);
  const url = `${OPENAI_ADS_EVENTS_URL}?pid=${encodeURIComponent(deps.config.pixelId)}`;
  try {
    const response = await doFetch(url, {
      method: 'POST',
      // The key goes to OpenAI's host and nowhere else: a redirect is a failure,
      // never a second request carrying the Authorization header elsewhere.
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${deps.config.apiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({ events: [event] }),
      signal,
    });
    if (response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: true };
    }
    const body = await readBodyHead(response, ERROR_BODY_READ_CHARS).catch((): BodyHead => ({
      text: '',
      complete: false,
    }));
    return {
      ok: false,
      status: response.status,
      reason: refusalReason(response.status, body, event, deps.config.apiKey),
    };
  } catch (error) {
    // The caught error may embed the request, Authorization header included,
    // so only its kind travels on.
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    return {
      ok: false,
      status: null,
      reason: timedOut ? 'OpenAI did not answer in time' : 'OpenAI could not be reached',
    };
  }
}
