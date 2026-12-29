import { describe, expect, it } from 'vitest';

import { CHECK_WEBHOOK_HINT, registerTelegramWebhook } from './set-webhook.ts';
import type { TelegramFetch } from './telegram-client.ts';

const TOKEN = '555000:SET-webhook_token';
const SECRET = 'set_webhook_secret-0123456789-abcdefgh';
const BOT_ENV = {
  MONITORING_TELEGRAM_BOT_TOKEN: TOKEN,
  MONITORING_TELEGRAM_BOT_USERNAME: 'fluxradar_test_bot',
  MONITORING_TELEGRAM_WEBHOOK_SECRET: SECRET,
};

interface Seen {
  readonly url: string;
  readonly body: Record<string, unknown>;
}

function stubFetch(answer: { status: number; body?: unknown; throws?: boolean }) {
  const seen: Seen[] = [];
  const fetch: TelegramFetch = async (url, init) => {
    seen.push({ url, body: JSON.parse(init.body) });
    if (answer.throws === true) throw new Error(`connect ECONNREFUSED ${url}`);
    return { status: answer.status, json: async () => answer.body };
  };
  return { seen, fetch };
}

const accepted = { status: 200, body: { ok: true, result: true } };

describe('registerTelegramWebhook', () => {
  it('registers the address given as an argument, with the secret and message updates only', async () => {
    const { seen, fetch } = stubFetch(accepted);
    const outcome = await registerTelegramWebhook({
      env: BOT_ENV,
      args: ['https://fluxradar.net/api/monitoring/telegram/webhook'],
      fetch,
    });
    expect(outcome).toEqual({
      ok: true,
      message:
        'ok: Telegram will send updates to https://fluxradar.net/api/monitoring/telegram/webhook',
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe(`https://api.telegram.org/bot${TOKEN}/setWebhook`);
    expect(seen[0]?.body).toMatchObject({
      url: 'https://fluxradar.net/api/monitoring/telegram/webhook',
      secret_token: SECRET,
      allowed_updates: ['message'],
    });
  });

  it('builds the address from FRONTEND_ORIGIN behind the /api prefix Caddy strips', async () => {
    const { seen, fetch } = stubFetch(accepted);
    const outcome = await registerTelegramWebhook({
      env: { ...BOT_ENV, FRONTEND_ORIGIN: 'https://fluxradar.net/' },
      args: [],
      fetch,
    });
    expect(outcome.ok).toBe(true);
    expect(seen[0]?.body['url']).toBe('https://fluxradar.net/api/monitoring/telegram/webhook');
  });

  it('uses only the origin of FRONTEND_ORIGIN, whatever path, query or fragment it carries', async () => {
    const { seen, fetch } = stubFetch(accepted);
    const outcome = await registerTelegramWebhook({
      env: { ...BOT_ENV, FRONTEND_ORIGIN: 'https://fluxradar.net/app/?x=1#top' },
      args: [],
      fetch,
    });
    expect(outcome.ok).toBe(true);
    expect(seen[0]?.body['url']).toBe('https://fluxradar.net/api/monitoring/telegram/webhook');
  });

  it('takes --url as well as a bare argument', async () => {
    const { seen, fetch } = stubFetch(accepted);
    await registerTelegramWebhook({
      env: BOT_ENV,
      args: ['--url', 'https://hooks.example/telegram'],
      fetch,
    });
    expect(seen[0]?.body['url']).toBe('https://hooks.example/telegram');
  });

  it('asks for an address when there is none and no FRONTEND_ORIGIN', async () => {
    const { seen, fetch } = stubFetch(accepted);
    const outcome = await registerTelegramWebhook({ env: BOT_ENV, args: [], fetch });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain('FRONTEND_ORIGIN');
    expect(seen).toEqual([]);
  });

  it('refuses anything but a plain https address, before any request', async () => {
    for (const address of [
      'http://fluxradar.net/hook',
      'ftp://fluxradar.net/hook',
      'https://user:pass@fluxradar.net/hook',
      'https://fluxradar.net/hook#x',
      'not a url',
    ]) {
      const { seen, fetch } = stubFetch(accepted);
      const outcome = await registerTelegramWebhook({ env: BOT_ENV, args: [address], fetch });
      expect(outcome.ok, address).toBe(false);
      expect(outcome.message).toContain('https');
      expect(seen).toEqual([]);
    }
  });

  it('needs the bot variables and a valid secret, and says which by name', async () => {
    const { seen, fetch } = stubFetch(accepted);
    const none = await registerTelegramWebhook({ env: {}, args: ['https://a.example/h'], fetch });
    expect(none.ok).toBe(false);
    expect(none.message).toContain('MONITORING_TELEGRAM_BOT_TOKEN');
    const weak = await registerTelegramWebhook({
      env: { ...BOT_ENV, MONITORING_TELEGRAM_WEBHOOK_SECRET: 'too-short' },
      args: ['https://a.example/h'],
      fetch,
    });
    expect(weak.ok).toBe(false);
    expect(weak.message).toContain('MONITORING_TELEGRAM_WEBHOOK_SECRET');
    expect(weak.message).not.toContain('too-short');
    expect(seen).toEqual([]);
  });

  it('prints Telegram’s reason for a refusal and never the token or the secret', async () => {
    const { fetch } = stubFetch({
      status: 400,
      body: {
        ok: false,
        description: `Bad Request: bad webhook: HTTPS url must be provided ${TOKEN} ${SECRET}`,
      },
    });
    const outcome = await registerTelegramWebhook({
      env: BOT_ENV,
      args: ['https://a.example/h'],
      fetch,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain(
      'HTTP 400: Bad Request: bad webhook: HTTPS url must be provided',
    );
    expect(outcome.message).not.toContain(TOKEN);
    expect(outcome.message).not.toContain(SECRET);
  });

  it('says the call may have reached Telegram, without the token, when something else breaks', async () => {
    // A failure that is not a Telegram answer: here the response object itself throws.
    const fetch: TelegramFetch = async () => ({
      get status(): number {
        throw new Error(`broken response for bot${TOKEN} and ${SECRET}`);
      },
      json: async () => ({}),
    });
    const outcome = await registerTelegramWebhook({
      env: BOT_ENV,
      args: ['https://a.example/h'],
      fetch,
    });
    expect(outcome).toEqual({
      ok: false,
      message: `fail: setWebhook did not finish; ${CHECK_WEBHOOK_HINT}`,
    });
    expect(CHECK_WEBHOOK_HINT).toContain('getWebhookInfo');
    expect(outcome.message).not.toContain(TOKEN);
    expect(outcome.message).not.toContain(SECRET);
  });

  it('says there was no answer when the network fails, without the address it tried', async () => {
    const { fetch } = stubFetch({ status: 0, throws: true });
    const outcome = await registerTelegramWebhook({
      env: BOT_ENV,
      args: ['https://a.example/h'],
      fetch,
    });
    expect(outcome).toEqual({
      ok: false,
      message: `fail: setWebhook got no answer from Telegram; ${CHECK_WEBHOOK_HINT}`,
    });
  });

  it('says a FRONTEND_ORIGIN that cannot be read is not a URL, rather than asking to set it', async () => {
    const { fetch, seen } = stubFetch({ status: 200, body: { ok: true } });
    const outcome = await registerTelegramWebhook({
      env: { ...BOT_ENV, FRONTEND_ORIGIN: 'not a url' },
      args: [],
      fetch,
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain('FRONTEND_ORIGIN is not a valid URL');
    expect(seen).toEqual([]);
  });
});
