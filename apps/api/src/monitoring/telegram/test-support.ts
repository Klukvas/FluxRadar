// What the Telegram DB tests share: a Bot API stand-in on loopback, the bot's environment and the
// updates a person's chat sends.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export const TOKEN = '424242:THE-real_bot-token';
export const SECRET = 'webhook_secret-value_0123456789-abcdef';
export const BOT = 'fluxradar_test_bot';
export const ORIGIN = 'https://app.example.com';
export const SECRET_HEADER = 'X-Telegram-Bot-Api-Secret-Token';

export interface SentMessage {
  readonly method: string;
  readonly chatId: string;
  readonly text: string;
}

/**
 * Records every call, answers 403 for blocked chats, and answers the next `failNext` calls with
 * 500 (they are recorded too).
 */
export async function startFakeTelegram() {
  const sent: SentMessage[] = [];
  const paths: string[] = [];
  const blocked = new Set<string>();
  const failures = { failNext: 0 };
  const server = createServer((req, res) => {
    let data = '';
    req.on('data', (chunk: Buffer) => (data += chunk.toString('utf8')));
    req.on('end', () => {
      const body = JSON.parse(data || '{}') as { chat_id?: string; text?: string };
      const chatId = String(body.chat_id ?? '');
      paths.push(req.url ?? '');
      sent.push({ method: (req.url ?? '').split('/').pop() ?? '', chatId, text: body.text ?? '' });
      let status = blocked.has(chatId) ? 403 : 200;
      if (failures.failNext > 0) {
        failures.failNext -= 1;
        status = 500;
      }
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(
          status === 200 ? { ok: true, result: {} } : { ok: false, error_code: status },
        ),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, sent, paths, blocked, failures, server };
}

/** Monitoring on, with the bot's variables unless `apiBaseUrl` is null. */
export function botEnv(apiBaseUrl: string | null): Record<string, string> {
  return {
    MONITORING_ENABLED: 'true',
    FRONTEND_ORIGIN: ORIGIN,
    ...(apiBaseUrl === null
      ? {}
      : {
          MONITORING_TELEGRAM_BOT_TOKEN: TOKEN,
          MONITORING_TELEGRAM_BOT_USERNAME: BOT,
          MONITORING_TELEGRAM_WEBHOOK_SECRET: SECRET,
          MONITORING_TELEGRAM_API_BASE_URL: apiBaseUrl,
        }),
  };
}

export function update(
  text: string,
  options: { chatId?: number; type?: string; lang?: string } = {},
) {
  return {
    update_id: 1,
    message: {
      message_id: 7,
      text,
      chat: { id: options.chatId ?? 5001, type: options.type ?? 'private', username: 'tg_person' },
      from: { id: 5001, is_bot: false, username: 'tg_person', language_code: options.lang ?? 'en' },
    },
  };
}
