// The two Bot API calls monitoring makes: `sendMessage` (alerts and webhook replies) and
// `setWebhook` (the owner registers the webhook once; no request path calls it).
//
// The bot token is part of every request URL, so the URL is built here and nowhere else, and it
// never reaches a log line or an error: an error names the method and the HTTP status only. Text
// is sent plain, with no `parse_mode`, so nothing in it is read as markup.

import { DEFAULT_TELEGRAM_API_BASE_URL, isAllowedTelegramApiBaseUrl } from '../config.ts';

/** The part of `fetch` this client uses; tests hand in a stub, the server the global one. */
export type TelegramFetch = (
  input: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
    redirect: 'error';
  },
) => Promise<{ readonly status: number; json(): Promise<unknown> }>;

export const TELEGRAM_TIMEOUT_MS = 10_000;
/** Telegram's own cap on one message. */
export const TELEGRAM_MESSAGE_MAX_LENGTH = 4096;

export type TelegramMethod = 'sendMessage' | 'setWebhook';

/** Telegram's own words for a refused `setWebhook`, cut here: a longer text is not a reason. */
export const TELEGRAM_DESCRIPTION_MAX_LENGTH = 200;

/** Invisible format characters (zero-width, direction marks): dropped, so none can split a secret. */
const FORMAT_CHARACTERS = /\p{Cf}+/gu;
/** C0 and C1 control characters, newlines and tabs included, and Unicode's line separators. */
const CONTROL_CHARACTERS = /[\p{Cc}\u2028\u2029]+/gu;

/** A Bot API call that did not succeed. Safe to log: it holds no token, no URL, no body. */
export class TelegramApiError extends Error {
  readonly method: TelegramMethod;
  /** The HTTP status, or 0 when no answer arrived (network, timeout). */
  readonly status: number;
  /** From a 429's `parameters.retry_after`; null otherwise. */
  readonly retryAfterSeconds: number | null;
  /**
   * Telegram's reason, kept for `setWebhook` only (the owner's script prints it); null for every
   * request path. The bot token and the webhook secret are cut out of it.
   */
  readonly description: string | null;

  constructor(
    method: TelegramMethod,
    status: number,
    retryAfterSeconds: number | null = null,
    description: string | null = null,
  ) {
    super(
      status === 0
        ? `Telegram ${method} request failed before an answer`
        : `Telegram ${method} answered HTTP ${status}`,
    );
    this.name = 'TelegramApiError';
    this.method = method;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.description = description;
  }
}

export interface TelegramClient {
  sendMessage(chatId: string, text: string): Promise<void>;
  setWebhook(url: string, secretToken: string): Promise<void>;
}

export interface TelegramClientOptions {
  readonly botToken: string;
  readonly apiBaseUrl?: string;
  readonly fetch: TelegramFetch;
  readonly timeoutMs?: number;
}

function retryAfterOf(payload: unknown): number | null {
  if (typeof payload !== 'object' || payload === null || !('parameters' in payload)) return null;
  const { parameters } = payload;
  if (typeof parameters !== 'object' || parameters === null || !('retry_after' in parameters)) {
    return null;
  }
  const value = parameters.retry_after;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Every spelling of a secret that could come back in Telegram's words: as is, URL-encoded (the
 * token travels in a URL), and, for a bot token, its part after the ":" on its own (the part that
 * lets anyone act as the bot, and the one that survives a text that cuts the number off).
 */
function spellingsOf(secret: string): string[] {
  const parts = secret.includes(':') ? [secret, secret.slice(secret.indexOf(':') + 1)] : [secret];
  const spellings = parts.flatMap((part) => [part, encodeURIComponent(part)]);
  // Longest first, so a whole token is replaced before the piece of it.
  return [...new Set(spellings)]
    .filter((value) => value !== '')
    .sort((a, b) => b.length - a.length);
}

function descriptionOf(payload: unknown, secrets: readonly string[]): string | null {
  if (typeof payload !== 'object' || payload === null || !('description' in payload)) return null;
  const { description } = payload;
  if (typeof description !== 'string') return null;
  const redacted = secrets
    .flatMap(spellingsOf)
    .reduce(
      (text, spelling) => text.replaceAll(spelling, '[redacted]'),
      description.replace(FORMAT_CHARACTERS, ''),
    );
  // The line is printed by the owner's script: a newline or an escape code in Telegram's words
  // must not shape the terminal. Cut after the redaction, so a cut cannot leave half a secret.
  return redacted.replace(CONTROL_CHARACTERS, ' ').slice(0, TELEGRAM_DESCRIPTION_MAX_LENGTH);
}

function isAccepted(payload: unknown): boolean {
  return typeof payload === 'object' && payload !== null && 'ok' in payload && payload.ok === true;
}

async function readJson(response: { json(): Promise<unknown> }): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    // A body that is not JSON says nothing beyond the HTTP status the caller already has.
    return null;
  }
}

/**
 * A client for one bot. It refuses a base URL that is neither Telegram nor plain http on this
 * machine, so a misbuilt config can never carry the token to another host (D-C62 (a)).
 */
export function createTelegramClient(options: TelegramClientOptions): TelegramClient {
  const baseUrl = (options.apiBaseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL).replace(/\/+$/, '');
  if (!isAllowedTelegramApiBaseUrl(baseUrl)) {
    throw new Error('Telegram API base URL must be Telegram or a loopback http origin');
  }
  const timeoutMs = options.timeoutMs ?? TELEGRAM_TIMEOUT_MS;

  async function call(
    method: TelegramMethod,
    body: Record<string, unknown>,
    secrets: readonly string[] = [],
  ): Promise<void> {
    let response: { readonly status: number; json(): Promise<unknown> };
    try {
      response = await options.fetch(`${baseUrl}/bot${options.botToken}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
    } catch {
      // Nothing of the caught error travels on: its text can quote the URL, and the URL holds
      // the token. The method name is all a log needs.
      throw new TelegramApiError(method, 0);
    }
    const payload = await readJson(response);
    if (response.status >= 200 && response.status < 300 && isAccepted(payload)) return;
    throw new TelegramApiError(
      method,
      response.status,
      response.status === 429 ? retryAfterOf(payload) : null,
      method === 'setWebhook' ? descriptionOf(payload, [options.botToken, ...secrets]) : null,
    );
  }

  return {
    sendMessage: (chatId, text) =>
      call('sendMessage', {
        chat_id: chatId,
        text: text.slice(0, TELEGRAM_MESSAGE_MAX_LENGTH),
        link_preview_options: { is_disabled: true },
      }),
    setWebhook: (url, secretToken) =>
      call(
        'setWebhook',
        {
          url,
          secret_token: secretToken,
          allowed_updates: ['message'],
          drop_pending_updates: true,
        },
        [secretToken],
      ),
  };
}
