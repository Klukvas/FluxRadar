// The Telegram link of an account, and the bot's webhook.
//
//  - `GET/DELETE /monitoring/telegram/link` and `POST/DELETE /monitoring/telegram/link-code` need
//    a session and only ever touch the caller's own row: there is no id in the path to point at
//    another account's link.
//  - `POST /monitoring/telegram/webhook` is public and is called by Telegram. It is trusted only
//    with the secret header, which is compared as two SHA-256 digests with `timingSafeEqual`, so a
//    wrong length neither throws nor answers faster. Wrong secrets are counted per IP; past the
//    limit the route answers 429 and stops comparing.
//
// Without the bot's three variables the account routes answer `configured: false` and the
// webhook is a 404, so a server without a bot shows nothing and accepts nothing.

import { createHash, timingSafeEqual } from 'node:crypto';

import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import type { NotificationLanguage, TelegramLinkView } from '@fluxradar/contracts';

import { accountIdFrom, requireAuth } from '../../auth/middleware.ts';
import { RequestRateLimiter, accountAndIpRules } from '../../auth/rate-limit.ts';
import { sendOk } from '../../http/envelope.ts';
import { ApiError, notFound, rateLimited, unauthorized } from '../../http/errors.ts';
import { silentLogger, type ApiLogger } from '../../http/logger.ts';
import { parseInput } from '../../http/validate.ts';
import { readNotificationSettingsView } from '../alerts/settings.ts';
import type { MonitoringAreaDeps } from '../area-deps.ts';
import type { MonitoringEnv } from '../config.ts';
import {
  cleanUsername,
  consumeLinkCode,
  deepLinkFor,
  issueLinkCode,
  readLinkView,
  revokeLinkCode,
  unlinkAccount,
  unlinkChat,
} from './link.ts';
import { languageOfCode, renderBotReply, type BotReply } from './messages.ts';
import { createTelegramClient, TelegramApiError, type TelegramClient } from './telegram-client.ts';
import { WEBHOOK_PATH } from './webhook-path.ts';

export { WEBHOOK_PATH };

const TEN_MINUTES_MS = 10 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
export const TELEGRAM_READ_LIMITS = { account: 600, ip: 1200, windowMs: TEN_MINUTES_MS } as const;
export const TELEGRAM_WRITE_LIMITS = { account: 30, ip: 90, windowMs: TEN_MINUTES_MS } as const;
export const TELEGRAM_CODE_LIMITS = { account: 5, ip: 30, windowMs: ONE_HOUR_MS } as const;
export const WEBHOOK_401_LIMIT = { requests: 30, windowMs: TEN_MINUTES_MS } as const;
export const START_PER_CHAT_LIMIT = { requests: 10, windowMs: ONE_HOUR_MS } as const;
const SECRET_HEADER = 'X-Telegram-Bot-Api-Secret-Token';
/** How many refused IPs the "stop comparing" list remembers; the limiter has the same ceiling. */
const MAX_REFUSED_IPS = 10_000;

const emptyBodySchema = z.strictObject({});

/** The part of an update this bot reads; every other field Telegram sends is ignored. */
const updateSchema = z.object({
  update_id: z.number().int(),
  message: z
    .object({
      text: z.string().max(4096).optional(),
      chat: z.object({
        id: z.union([z.number().int(), z.string().regex(/^-?\d{1,20}$/)]),
        type: z.string().max(32),
        username: z.string().max(64).optional(),
      }),
      from: z
        .object({
          username: z.string().max(64).optional(),
          language_code: z.string().max(35).optional(),
        })
        .optional(),
    })
    .optional(),
});
type IncomingMessage = NonNullable<z.infer<typeof updateSchema>['message']>;

const START_COMMAND = /^\/start(?:@\w+)?\s+(\S+)$/;
const STOP_COMMAND = /^\/stop(?:@\w+)?$/;

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** Equal digests of equal length: no throw on a different length, no early exit on a prefix. */
export function secretMatches(given: string | undefined, expected: string): boolean {
  return timingSafeEqual(digest(given ?? ''), digest(expected)) && given !== undefined;
}

const NOT_CONFIGURED: TelegramLinkView = {
  configured: false,
  status: 'none',
  username: null,
  code: null,
};

interface WebhookContext {
  readonly prisma: MonitoringAreaDeps['prisma'];
  readonly now: () => Date;
  readonly limiter: RequestRateLimiter;
  readonly logger: ApiLogger;
  readonly config: NonNullable<MonitoringEnv['telegram']>;
  readonly client: TelegramClient;
}

/** The bot's side: `/start <code>` links, `/stop` unlinks, everything else is acknowledged. */
function webhookHandler(context: WebhookContext): RequestHandler {
  const { prisma, now, limiter, logger, config, client } = context;
  /** IP → until when wrong secrets from it are refused without a comparison. */
  const refusedUntil = new Map<string, number>();

  /** Counts a wrong secret; the one over the limit marks the IP as refused for the window left. */
  function refuseWrongSecret(ip: string): never {
    try {
      limiter.assertAllowed(
        `telegram-webhook-401:${ip}`,
        WEBHOOK_401_LIMIT.requests,
        WEBHOOK_401_LIMIT.windowMs,
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) {
        if (refusedUntil.size >= MAX_REFUSED_IPS) refusedUntil.clear();
        const waitMs = (error.retryAfterSeconds ?? 60) * 1000;
        refusedUntil.set(ip, now().getTime() + waitMs);
      }
      throw error;
    }
    throw unauthorized('invalid webhook secret');
  }

  async function reply(chatId: string, message: BotReply, language: NotificationLanguage) {
    try {
      await client.sendMessage(chatId, renderBotReply(message, language));
    } catch (error) {
      // The update itself was handled; a reply that did not arrive is only worth a log line.
      logger.warn('monitoring.telegram-reply-failed', {
        status: error instanceof TelegramApiError ? error.status : null,
      });
    }
  }

  async function accountLanguage(accountId: string): Promise<NotificationLanguage> {
    return (await readNotificationSettingsView(prisma, accountId, true)).notificationLanguage;
  }

  async function handleStart(message: IncomingMessage, chatId: string, code: string) {
    try {
      limiter.assertAllowed(
        `telegram-start:${chatId}`,
        START_PER_CHAT_LIMIT.requests,
        START_PER_CHAT_LIMIT.windowMs,
      );
    } catch (error) {
      // Over the per-chat limit: answered 200 so Telegram does not redeliver, and not acted on.
      if (error instanceof ApiError && error.status === 429) return;
      throw error;
    }
    const username = cleanUsername(message.chat.username ?? message.from?.username);
    const result = await consumeLinkCode(prisma, code, { chatId, username }, now());
    const language =
      result.accountId === null
        ? languageOfCode(message.from?.language_code)
        : await accountLanguage(result.accountId);
    await reply(chatId, result.outcome === 'linked' ? 'linked' : 'invalid-code', language);
  }

  async function handleStop(message: IncomingMessage, chatId: string) {
    const accountIds = await unlinkChat(prisma, chatId, 'user-stop', now());
    const first = accountIds[0];
    if (first === undefined) {
      await reply(chatId, 'not-linked', languageOfCode(message.from?.language_code));
      return;
    }
    await reply(chatId, 'stopped', await accountLanguage(first));
  }

  return async (req, res) => {
    const ip = req.ip ?? 'unknown';
    const refused = refusedUntil.get(ip);
    const current = now().getTime();
    if (refused !== undefined && refused > current) {
      throw rateLimited('too many requests, try again later', (refused - current) / 1000);
    }
    if (!secretMatches(req.get(SECRET_HEADER), config.webhookSecret)) refuseWrongSecret(ip);

    const update = updateSchema.safeParse(req.body);
    const message = update.success ? update.data.message : undefined;
    const text = message?.text?.trim() ?? '';
    // Groups and channels never link: only a person's own chat with the bot does.
    if (message !== undefined && message.chat.type === 'private') {
      const chatId = String(message.chat.id);
      const start = START_COMMAND.exec(text);
      if (start?.[1] !== undefined) await handleStart(message, chatId, start[1]);
      else if (STOP_COMMAND.test(text)) await handleStop(message, chatId);
    }
    sendOk(res, { ok: true });
  };
}

export function monitoringTelegramRouter(deps: MonitoringAreaDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const limiter = deps.requestRateLimiter ?? new RequestRateLimiter(() => deps.now().getTime());
  const config = deps.plan.env?.telegram ?? null;

  function limitAccount(
    action: string,
    limits: { account: number; ip: number; windowMs: number },
    accountId: string,
    req: Request,
  ): void {
    limiter.assertAllowedAll(accountAndIpRules(action, accountId, req.ip ?? 'unknown', limits));
  }

  router.get('/monitoring/telegram/link', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limitAccount('monitoring-telegram-read', TELEGRAM_READ_LIMITS, accountId, req);
    res.setHeader('Cache-Control', 'no-store');
    sendOk(
      res,
      config === null ? NOT_CONFIGURED : await readLinkView(deps.prisma, accountId, true),
    );
  });

  router.post('/monitoring/telegram/link-code', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    parseInput(emptyBodySchema, req.body ?? {});
    res.setHeader('Cache-Control', 'no-store');
    if (config === null) return sendOk(res, NOT_CONFIGURED);
    limitAccount('telegram-link-code', TELEGRAM_CODE_LIMITS, accountId, req);
    const issued = await issueLinkCode(deps.prisma, accountId, deps.now());
    const view = await readLinkView(deps.prisma, accountId, true);
    sendOk(res, {
      ...view,
      code: {
        deepLink: deepLinkFor(config.botUsername, issued.code),
        expiresAt: issued.expiresAt.toISOString(),
      },
    });
  });

  router.delete('/monitoring/telegram/link-code', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    parseInput(emptyBodySchema, req.body ?? {});
    res.setHeader('Cache-Control', 'no-store');
    if (config === null) return sendOk(res, NOT_CONFIGURED);
    limitAccount('monitoring-telegram-write', TELEGRAM_WRITE_LIMITS, accountId, req);
    await revokeLinkCode(deps.prisma, accountId);
    // The answer is the link as it is now: a Start that beat the Cancel shows as linked.
    sendOk(res, await readLinkView(deps.prisma, accountId, true));
  });

  router.delete('/monitoring/telegram/link', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    parseInput(emptyBodySchema, req.body ?? {});
    res.setHeader('Cache-Control', 'no-store');
    if (config === null) return sendOk(res, NOT_CONFIGURED);
    limitAccount('monitoring-telegram-write', TELEGRAM_WRITE_LIMITS, accountId, req);
    await unlinkAccount(deps.prisma, accountId, 'user-disconnect', deps.now());
    sendOk(res, await readLinkView(deps.prisma, accountId, true));
  });

  if (config === null) {
    router.post(WEBHOOK_PATH, () => {
      throw notFound();
    });
  } else {
    router.post(
      WEBHOOK_PATH,
      webhookHandler({
        prisma: deps.prisma,
        now: deps.now,
        limiter,
        logger: deps.logger ?? silentLogger,
        config,
        client: createTelegramClient({
          botToken: config.botToken,
          apiBaseUrl: config.apiBaseUrl,
          fetch,
        }),
      }),
    );
  }
  return router;
}
