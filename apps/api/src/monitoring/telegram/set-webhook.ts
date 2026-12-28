// The owner's one-time registration of the bot's webhook with Telegram (`setWebhook`). No request
// path calls it: `scripts/telegram-set-webhook.ts` runs it by hand after a deploy, with the same
// MONITORING_TELEGRAM_* variables the server reads.
//
// The answer is a line of words: it never carries the bot token or the webhook secret, whatever
// Telegram says (the client cuts both out of the reason it hands back).

import { readMonitoringEnv } from '../config.ts';
import { TelegramApiError, createTelegramClient, type TelegramFetch } from './telegram-client.ts';
import { WEBHOOK_PATH } from './webhook-path.ts';

/** Caddy serves the API under /api and strips it, so Telegram must call the prefixed address. */
export const PUBLIC_API_PREFIX = '/api';

export interface SetWebhookInput {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The command-line arguments after the script name. */
  readonly args: readonly string[];
  readonly fetch: TelegramFetch;
}

export interface SetWebhookOutcome {
  readonly ok: boolean;
  /** One line, safe to print. */
  readonly message: string;
}

const fail = (message: string): SetWebhookOutcome => ({ ok: false, message: `fail: ${message}` });

/** For a failure with no answer: whether Telegram got the request is unknown. */
export const CHECK_WEBHOOK_HINT =
  'the request may have reached Telegram, so check getWebhookInfo before running this again';

/** The URL after `--url`, or the first argument that is not a flag; null when there is none. */
function urlArgument(args: readonly string[]): string | null {
  const flagAt = args.indexOf('--url');
  if (flagAt !== -1) return args[flagAt + 1] ?? null;
  return args.find((argument) => !argument.startsWith('--')) ?? null;
}

/** A public https address with no credentials: the only kind Telegram can call. */
function parsedHttpsUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const isPlain = url.username === '' && url.password === '' && url.hash === '';
  return url.protocol === 'https:' && isPlain ? url : null;
}

type WebhookAddress = { readonly url: string } | { readonly problem: string };

function webhookAddress(
  args: readonly string[],
  env: SetWebhookInput['env'],
  frontendOrigin: string,
): WebhookAddress {
  const given = urlArgument(args);
  if (given !== null) return { url: given };
  // The default origin is a development address; only a configured one names the real site.
  const origin = env['FRONTEND_ORIGIN']?.trim();
  if (origin === undefined || origin === '') {
    return { problem: 'pass the public webhook URL as an argument, or set FRONTEND_ORIGIN' };
  }
  // Only the origin counts: a path, query or fragment on FRONTEND_ORIGIN must not end up in the
  // address Telegram is told to call.
  try {
    return { url: `${new URL(frontendOrigin).origin}${PUBLIC_API_PREFIX}${WEBHOOK_PATH}` };
  } catch {
    return {
      problem: 'FRONTEND_ORIGIN is not a valid URL: fix it, or pass the webhook URL as an argument',
    };
  }
}

export async function registerTelegramWebhook(input: SetWebhookInput): Promise<SetWebhookOutcome> {
  const read = readMonitoringEnv(input.env);
  if (read.state === 'invalid') {
    return fail(`the monitoring settings are not valid: ${read.problems.join('; ')}`);
  }
  const telegram = read.env.telegram;
  if (telegram === null) {
    return fail(
      'the bot is not configured: set MONITORING_TELEGRAM_BOT_TOKEN, ' +
        'MONITORING_TELEGRAM_BOT_USERNAME and MONITORING_TELEGRAM_WEBHOOK_SECRET',
    );
  }
  const address = webhookAddress(input.args, input.env, telegram.frontendOrigin);
  if ('problem' in address) return fail(address.problem);
  const url = parsedHttpsUrl(address.url);
  if (url === null) return fail('the webhook URL must be https, with no login and no #fragment');
  const client = createTelegramClient({
    botToken: telegram.botToken,
    apiBaseUrl: telegram.apiBaseUrl,
    fetch: input.fetch,
  });
  try {
    await client.setWebhook(url.href, telegram.webhookSecret);
  } catch (error) {
    if (!(error instanceof TelegramApiError)) {
      return fail(`setWebhook did not finish; ${CHECK_WEBHOOK_HINT}`);
    }
    const reason = error.description === null ? '' : `: ${error.description}`;
    return fail(
      error.status === 0
        ? `setWebhook got no answer from Telegram; ${CHECK_WEBHOOK_HINT}`
        : `setWebhook answered HTTP ${error.status}${reason}`,
    );
  }
  return { ok: true, message: `ok: Telegram will send updates to ${url.origin}${url.pathname}` };
}
