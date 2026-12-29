import { randomUUID } from 'node:crypto';

import { usesMockMailbox } from './mock-email.ts';
import { readResendConfig } from './resend-config.ts';

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  /** Only the names in `ALLOWED_EMAIL_HEADERS`, with values free of line breaks. */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * The custom headers a message may carry: the two of RFC 8058 one-click unsubscribe. A
 * closed list, so a value that came from data can never add `Bcc`, `From` or any other
 * header to a message.
 */
export const ALLOWED_EMAIL_HEADERS: readonly string[] = [
  'List-Unsubscribe',
  'List-Unsubscribe-Post',
];

/** Throws unless every header is on the allow-list and its value cannot split the header block. */
export function assertSafeEmailHeaders(headers: EmailMessage['headers']): void {
  if (headers === undefined) return;
  for (const [name, value] of Object.entries(headers)) {
    if (!ALLOWED_EMAIL_HEADERS.includes(name)) {
      throw new Error(`email header is not allowed: ${name}`);
    }
    if (/[\r\n\0]/.test(value)) {
      throw new Error(`email header value contains a line break: ${name}`);
    }
  }
}

const MAX_IDEMPOTENCY_KEY_LENGTH = 256;

/** The provider accepts up to 256 characters; a key is data-derived, so line breaks are refused. */
function assertSafeIdempotencyKey(key: string): string {
  if (key === '' || key.length > MAX_IDEMPOTENCY_KEY_LENGTH || /[^\x21-\x7e]/.test(key)) {
    throw new Error('email idempotency key is not valid');
  }
  return key;
}

export type EmailDeliveryStatus = 'sent' | 'not-configured' | 'provider-error';
/** The `id` of a send the provider refused as a repeat of one it had already accepted. */
export const IDEMPOTENT_DUPLICATE_ID = 'idempotent-duplicate';
const RESEND_IDEMPOTENCY_CONFLICT = 'invalid_idempotent_request';
export const RESEND_TIMEOUT_MS = 10_000;

export interface SendOptions {
  /**
   * A key the provider uses to drop a repeated request: a retry of a send that did arrive but whose
   * answer was lost then mails nobody twice. It travels as a request header to the provider, never
   * as a header of the email.
   */
  readonly idempotencyKey?: string;
}

export interface Mailer {
  readonly configured: boolean;
  send(
    message: EmailMessage,
    options?: SendOptions,
  ): Promise<{
    readonly status: EmailDeliveryStatus;
    readonly id?: string;
    /** True when the provider said this idempotency key was already used: the first send stands. */
    readonly idempotentDuplicate?: boolean;
  }>;
}

export class MockMailer implements Mailer {
  readonly configured = true;
  readonly messages: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<{ readonly status: 'sent'; readonly id: string }> {
    assertSafeEmailHeaders(message.headers);
    this.messages.push(message);
    return { status: 'sent', id: `mock-${randomUUID()}` };
  }
}

export class NotConfiguredMailer implements Mailer {
  readonly configured = false;

  async send(): Promise<{ readonly status: 'not-configured' }> {
    return { status: 'not-configured' };
  }
}

/** Resend answers a reused key with another body with 409 and `name: invalid_idempotent_request`. */
async function isIdempotencyConflict(response: Response): Promise<boolean> {
  try {
    const body: unknown = await response.json();
    return (
      typeof body === 'object' &&
      body !== null &&
      'name' in body &&
      body.name === RESEND_IDEMPOTENCY_CONFLICT
    );
  } catch {
    return false;
  }
}

export class ResendMailer implements Mailer {
  readonly configured = true;
  private readonly apiKey: string;
  private readonly from: string;
  private readonly replyTo: string | undefined;
  private readonly fetcher: typeof fetch;

  constructor(options: {
    readonly apiKey: string;
    readonly from: string;
    readonly replyTo?: string;
    readonly fetcher?: typeof fetch;
  }) {
    this.apiKey = options.apiKey;
    this.from = options.from;
    this.replyTo = options.replyTo;
    this.fetcher = options.fetcher ?? fetch;
  }

  async send(
    message: EmailMessage,
    options: SendOptions = {},
  ): Promise<{
    readonly status: 'sent';
    readonly id: string;
    readonly idempotentDuplicate?: true;
  }> {
    assertSafeEmailHeaders(message.headers);
    const response = await this.fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        ...(options.idempotencyKey === undefined
          ? {}
          : { 'Idempotency-Key': assertSafeIdempotencyKey(options.idempotencyKey) }),
      },
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(this.replyTo === undefined ? {} : { reply_to: this.replyTo }),
        ...(message.headers === undefined ? {} : { headers: message.headers }),
      }),
    });
    if (response.status === 409 && (await isIdempotencyConflict(response))) {
      // The key was used by a send the provider accepted (this email's content has changed since,
      // which is why it is a conflict and not a replay). Retrying can never succeed, and the first
      // send stands, so the caller treats it as delivered.
      return { status: 'sent', id: IDEMPOTENT_DUPLICATE_ID, idempotentDuplicate: true };
    }
    if (!response.ok) {
      throw new Error(`Resend request failed with HTTP ${response.status}`);
    }
    const payload: unknown = await response.json();
    const id =
      typeof payload === 'object' &&
      payload !== null &&
      'id' in payload &&
      typeof payload.id === 'string'
        ? payload.id
        : 'resend-accepted';
    return { status: 'sent', id };
  }
}

/**
 * The mailbox this process sends through.
 *
 * The fake one is only ever handed out where `usesMockMailbox` says it is safe —
 * the automated test run, or a development machine that asked for it by name.
 * Every other environment, production and staging alike, gets Resend when it is
 * completely configured and a `NotConfiguredMailer` when it is not. That last
 * case reports `not-configured` to its caller rather than `sent`: email is
 * optional in this product, but claiming to have delivered a verification link
 * that was thrown away is not one of the ways it is allowed to be optional.
 *
 * What counts as complete is decided once, in `readResendConfig`, which is also
 * what the startup diagnostics report — so "email is off" and "email is
 * reported as off" can never disagree.
 */
export function createMailer(
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
): Mailer {
  if (usesMockMailbox(env)) return new MockMailer();
  const result = readResendConfig(env);
  if (result.state !== 'configured') return new NotConfiguredMailer();
  return new ResendMailer({ ...result.config, fetcher });
}

export function emailText(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;',
    };
    return entities[character] ?? character;
  });
}
