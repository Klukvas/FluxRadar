import { describe, expect, it } from 'vitest';

import {
  TELEGRAM_DESCRIPTION_MAX_LENGTH,
  TELEGRAM_MESSAGE_MAX_LENGTH,
  TelegramApiError,
  createTelegramClient,
  type TelegramFetch,
} from './telegram-client.ts';

const TOKEN = '987654:SECRET-bot_token';

interface Call {
  readonly url: string;
  readonly body: Record<string, unknown>;
  readonly redirect: string;
}

function stubFetch(answer: { status: number; body?: unknown; throws?: Error }) {
  const calls: Call[] = [];
  const fetch: TelegramFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), redirect: init.redirect });
    if (answer.throws !== undefined) throw answer.throws;
    return {
      status: answer.status,
      json: async () => {
        if (answer.body === undefined) throw new SyntaxError('not json');
        return answer.body;
      },
    };
  };
  return { calls, fetch };
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
}

/** Everything an error can show a log: its message, stack, own fields and JSON. */
function serialised(error: unknown): string {
  const record = error as Record<string, unknown>;
  return [
    String(error),
    (error as Error).stack ?? '',
    JSON.stringify(error),
    JSON.stringify(Object.fromEntries(Object.entries(record))),
    String((error as { cause?: unknown }).cause ?? ''),
  ].join('\n');
}

describe('sendMessage', () => {
  it('posts plain text with no parse_mode to the bot URL and refuses redirects', async () => {
    const { calls, fetch } = stubFetch({ status: 200, body: { ok: true, result: {} } });
    await createTelegramClient({ botToken: TOKEN, fetch }).sendMessage('42', '<b>hi</b>');
    expect(calls).toEqual([
      {
        url: `https://api.telegram.org/bot${TOKEN}/sendMessage`,
        body: { chat_id: '42', text: '<b>hi</b>', link_preview_options: { is_disabled: true } },
        redirect: 'error',
      },
    ]);
    expect(calls[0]?.body).not.toHaveProperty('parse_mode');
  });

  it('cuts a message at Telegram’s 4096 characters', async () => {
    const { calls, fetch } = stubFetch({ status: 200, body: { ok: true } });
    await createTelegramClient({ botToken: TOKEN, fetch }).sendMessage('1', 'x'.repeat(5000));
    expect(String(calls[0]?.body['text'])).toHaveLength(TELEGRAM_MESSAGE_MAX_LENGTH);
  });

  it('goes to a loopback base URL when one is configured', async () => {
    const { calls, fetch } = stubFetch({ status: 200, body: { ok: true } });
    await createTelegramClient({
      botToken: TOKEN,
      apiBaseUrl: 'http://127.0.0.1:4020/',
      fetch,
    }).sendMessage('1', 'x');
    expect(calls[0]?.url).toBe(`http://127.0.0.1:4020/bot${TOKEN}/sendMessage`);
  });

  it('refuses a base URL that is neither Telegram nor loopback http, before any request', () => {
    const { calls, fetch } = stubFetch({ status: 200, body: { ok: true } });
    for (const apiBaseUrl of ['https://evil.example', 'http://192.168.1.2:80', 'ftp://127.0.0.1']) {
      expect(() => createTelegramClient({ botToken: TOKEN, apiBaseUrl, fetch })).toThrow(
        /base URL/,
      );
    }
    expect(calls).toEqual([]);
  });

  it('reads retry_after from a 429', async () => {
    const { fetch } = stubFetch({
      status: 429,
      body: { ok: false, error_code: 429, parameters: { retry_after: 37 } },
    });
    const error = await caught(
      createTelegramClient({ botToken: TOKEN, fetch }).sendMessage('1', 'x'),
    );
    expect(error).toBeInstanceOf(TelegramApiError);
    expect(error).toMatchObject({ method: 'sendMessage', status: 429, retryAfterSeconds: 37 });
  });

  it('names the method and the status of a refusal, and nothing else', async () => {
    const { fetch } = stubFetch({
      status: 403,
      body: { ok: false, description: `Forbidden: bot ${TOKEN} was blocked` },
    });
    const error = await caught(
      createTelegramClient({ botToken: TOKEN, fetch }).sendMessage('1', 'x'),
    );
    expect(error).toMatchObject({ status: 403, retryAfterSeconds: null });
    expect((error as Error).message).toBe('Telegram sendMessage answered HTTP 403');
  });

  it('treats a 200 without ok:true, or with a body that is not JSON, as a failure', async () => {
    for (const body of [{ ok: false }, undefined]) {
      const { fetch } = stubFetch({ status: 200, body });
      const error = await caught(
        createTelegramClient({ botToken: TOKEN, fetch }).sendMessage('1', 'x'),
      );
      expect(error).toMatchObject({ status: 200 });
    }
  });
});

describe('the bot token', () => {
  it('is never in an error, whatever went wrong', async () => {
    const failures = [
      stubFetch({
        status: 0,
        throws: new TypeError(`fetch failed for https://api.telegram.org/bot${TOKEN}/sendMessage`),
      }),
      stubFetch({ status: 401, body: { ok: false, description: `Unauthorized ${TOKEN}` } }),
      stubFetch({ status: 500 }),
    ];
    for (const { fetch } of failures) {
      const error = await caught(
        createTelegramClient({ botToken: TOKEN, fetch }).sendMessage('1', 'x'),
      );
      expect(error).toBeInstanceOf(TelegramApiError);
      expect(serialised(error)).not.toContain(TOKEN);
      expect(serialised(error)).not.toContain('SECRET');
    }
  });

  it('is not in the message of a network failure, which says only the method', async () => {
    const { fetch } = stubFetch({ status: 0, throws: new Error(`connect ECONNREFUSED ${TOKEN}`) });
    const error = await caught(
      createTelegramClient({ botToken: TOKEN, fetch }).setWebhook(
        'https://x.example/hook',
        'hook_secret-2',
      ),
    );
    expect(error).toMatchObject({ method: 'setWebhook', status: 0 });
    expect((error as Error).message).toBe('Telegram setWebhook request failed before an answer');
  });
});

describe('setWebhook', () => {
  it('registers the URL with the secret and message updates only', async () => {
    const { calls, fetch } = stubFetch({ status: 200, body: { ok: true, result: true } });
    await createTelegramClient({ botToken: TOKEN, fetch }).setWebhook(
      'https://app.example/api/monitoring/telegram/webhook',
      'hook_secret-1',
    );
    expect(calls[0]?.url).toBe(`https://api.telegram.org/bot${TOKEN}/setWebhook`);
    expect(calls[0]?.body).toEqual({
      url: 'https://app.example/api/monitoring/telegram/webhook',
      secret_token: 'hook_secret-1',
      allowed_updates: ['message'],
      drop_pending_updates: true,
    });
  });
});

describe('the reason Telegram gives', () => {
  it('is kept for a refused setWebhook, with the token and the secret cut out and a length cap', async () => {
    const { fetch } = stubFetch({
      status: 400,
      body: {
        ok: false,
        description: `Bad Request: bad webhook ${TOKEN} hook_secret-1 ${'x'.repeat(400)}`,
      },
    });
    const error = await caught(
      createTelegramClient({ botToken: TOKEN, fetch }).setWebhook(
        'https://x.example/hook',
        'hook_secret-1',
      ),
    );
    const { description } = error as TelegramApiError;
    expect(description).toMatch(/^Bad Request: bad webhook \[redacted\] \[redacted\] x+$/);
    expect(description?.length).toBe(TELEGRAM_DESCRIPTION_MAX_LENGTH);
    expect(serialised(error)).not.toContain(TOKEN);
    expect(serialised(error)).not.toContain('hook_secret-1');
  });

  it('also cuts the token’s secret part on its own and every URL-encoded spelling', async () => {
    const secret = 'hook secret/with+marks-0123456789';
    const { fetch } = stubFetch({
      status: 400,
      body: {
        ok: false,
        description: [
          'secret part SECRET-bot_token alone',
          `encoded ${encodeURIComponent(TOKEN)}`,
          `encoded secret ${encodeURIComponent(secret)}`,
          `plain secret ${secret}`,
        ].join(' | '),
      },
    });
    const error = await caught(
      createTelegramClient({ botToken: TOKEN, fetch }).setWebhook('https://x.example/hook', secret),
    );
    const { description } = error as TelegramApiError;
    expect(description).not.toContain('SECRET-bot_token');
    expect(description).not.toContain('987654');
    expect(description).not.toContain(encodeURIComponent(secret));
    expect(description).not.toContain(secret);
    expect(description).toContain('[redacted]');
  });

  it('turns newlines and control characters into spaces before it caps the reason', async () => {
    const { fetch } = stubFetch({
      status: 400,
      body: {
        ok: false,
        description: `Bad\nRequest\r\n\u001b[31mred\u0000\u009f${'y'.repeat(400)}`,
      },
    });
    const error = await caught(
      createTelegramClient({ botToken: TOKEN, fetch }).setWebhook(
        'https://x.example/hook',
        'hook_secret-2',
      ),
    );
    const { description } = error as TelegramApiError;
    expect(description).not.toMatch(/\p{Cc}/u);
    expect(description).toMatch(/^Bad Request \[31mred y+$/);
    expect(description?.length).toBeLessThanOrEqual(TELEGRAM_DESCRIPTION_MAX_LENGTH);
  });

  it('drops invisible format characters and line separators, so none can split a secret', async () => {
    const split = `${TOKEN.slice(0, 9)}\u200b${TOKEN.slice(9)}`;
    const { fetch } = stubFetch({
      status: 400,
      body: { ok: false, description: `Bad\u2028Request\u2029\u202eabout ${split}\ufeff` },
    });
    const error = await caught(
      createTelegramClient({ botToken: TOKEN, fetch }).setWebhook(
        'https://x.example/hook',
        'hook_secret-3',
      ),
    );
    expect((error as TelegramApiError).description).toBe('Bad Request about [redacted]');
  });

  it('is never kept for sendMessage, which runs on every alert', async () => {
    const { fetch } = stubFetch({
      status: 400,
      body: { ok: false, description: 'Bad Request: x' },
    });
    const error = await caught(
      createTelegramClient({ botToken: TOKEN, fetch }).sendMessage('1', 'x'),
    );
    expect((error as TelegramApiError).description).toBeNull();
  });
});
