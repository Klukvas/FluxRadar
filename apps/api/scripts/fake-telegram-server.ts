// A stand-in for the Telegram Bot API on localhost, for QA runs that must never message a real
// chat (D-C62 (a)). Point the API at it with MONITORING_TELEGRAM_API_BASE_URL (refused in
// production) and run the link → alert → block → unlink path through the real webhook code.
//
// Run the server (it listens on 127.0.0.1 only) and record every call to a JSON file:
//   node scripts/fake-telegram-server.ts --record /path/to/sent.json [--port 4020]
//
// Play a person who opens the deep link: post `/start <code>` to the local webhook with the
// secret from MONITORING_TELEGRAM_WEBHOOK_SECRET (read from the environment, never an argument):
//   node --env-file-if-exists=../../.env scripts/fake-telegram-server.ts --send-start <code> \
//     [--webhook http://127.0.0.1:3001/monitoring/telegram/webhook] [--chat-id 777001] [--language uk]
//
// Make later sends to a chat answer 403, as Telegram does once a person blocks the bot:
//   node scripts/fake-telegram-server.ts --block <chatId> [--port 4020]
//
// The record holds the method, chat id, text and time of each call; never the bot token, which
// arrives in the request path and is dropped there.

import { writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { readFlag } from './qa-local-database.ts';

const DEFAULT_PORT = 4020;
const DEFAULT_WEBHOOK = 'http://127.0.0.1:3001/monitoring/telegram/webhook';
const DEFAULT_CHAT_ID = '777001';
const MAX_BODY_BYTES = 64 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

interface RecordedCall {
  readonly at: string;
  readonly method: string;
  readonly chatId: string | null;
  readonly text: string | null;
  readonly status: number;
}

function loopbackUrl(value: string, flag: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(`--${flag} must be a plain http URL on this machine`);
  }
  return url;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseJson(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text === '' ? '{}' : text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function answer(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function runServer(args: readonly string[]): void {
  const recordPath = readFlag(args, 'record');
  if (recordPath === null) throw new Error('--record <file.json> is required to run the server');
  const port = Number(readFlag(args, 'port') ?? DEFAULT_PORT);
  const calls: RecordedCall[] = [];
  const blocked = new Set<string>();
  writeFileSync(recordPath, '[]\n');

  const server = createServer(async (req, res) => {
    try {
      const body = parseJson(await readBody(req));
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (req.method === 'POST' && path === '/__block') {
        blocked.add(String(body['chatId'] ?? ''));
        return answer(res, 200, { ok: true, blocked: [...blocked] });
      }
      if (req.method === 'GET' && path === '/__sent') return answer(res, 200, calls);
      // /bot<token>/<method>: the token segment is dropped unread.
      const method = /^\/bot[^/]+\/([A-Za-z]+)$/.exec(path)?.[1];
      if (req.method !== 'POST' || method === undefined) {
        return answer(res, 404, { ok: false, error_code: 404, description: 'Not Found' });
      }
      const chatId = body['chat_id'] === undefined ? null : String(body['chat_id']);
      const refused = method === 'sendMessage' && chatId !== null && blocked.has(chatId);
      const status = refused ? 403 : 200;
      calls.push({
        at: new Date().toISOString(),
        method,
        chatId,
        text: typeof body['text'] === 'string' ? body['text'] : null,
        status,
      });
      writeFileSync(recordPath, `${JSON.stringify(calls, null, 2)}\n`);
      if (refused) {
        return answer(res, 403, {
          ok: false,
          error_code: 403,
          description: 'Forbidden: bot was blocked by the user',
        });
      }
      return answer(res, 200, { ok: true, result: method === 'setWebhook' ? true : {} });
    } catch (error) {
      return answer(res, 400, { ok: false, description: (error as Error).message });
    }
  });

  server.listen(port, '127.0.0.1', () => {
    const { port: bound } = server.address() as AddressInfo;
    process.stdout.write(
      `fake Telegram listening on http://127.0.0.1:${bound}, recording to ${recordPath}\n`,
    );
  });
}

async function sendStart(args: readonly string[], code: string): Promise<void> {
  const webhook = loopbackUrl(readFlag(args, 'webhook') ?? DEFAULT_WEBHOOK, 'webhook');
  const secret = process.env['MONITORING_TELEGRAM_WEBHOOK_SECRET']?.trim() ?? '';
  if (secret === '') throw new Error('MONITORING_TELEGRAM_WEBHOOK_SECRET must be set');
  const chatId = Number(readFlag(args, 'chat-id') ?? DEFAULT_CHAT_ID);
  const language = readFlag(args, 'language') ?? 'en';
  const update = {
    update_id: Math.floor(Date.now() / 1000),
    message: {
      message_id: 1,
      date: Math.floor(Date.now() / 1000),
      text: `/start ${code}`,
      chat: { id: chatId, type: 'private', username: 'qa_person' },
      from: { id: chatId, is_bot: false, username: 'qa_person', language_code: language },
    },
  };
  const response = await fetch(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
    body: JSON.stringify(update),
    redirect: 'error',
  });
  process.stdout.write(`webhook answered HTTP ${response.status}\n`);
}

async function block(args: readonly string[], chatId: string): Promise<void> {
  const port = Number(readFlag(args, 'port') ?? DEFAULT_PORT);
  const response = await fetch(`http://127.0.0.1:${port}/__block`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chatId }),
  });
  process.stdout.write(`fake Telegram answered HTTP ${response.status}: chat ${chatId} blocked\n`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const code = readFlag(args, 'send-start');
  const blockChat = readFlag(args, 'block');
  if (code !== null) return sendStart(args, code);
  if (blockChat !== null) return block(args, blockChat);
  runServer(args);
}

main().catch((error: unknown) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
});
