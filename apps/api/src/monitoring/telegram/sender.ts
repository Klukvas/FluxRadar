// The Telegram side of an alert: one message per site per health run, through an outbox on
// `TelegramNotification` that shares the email sweep's tick (6b's `runNotificationSweeps`).
//
// A row is written first (`telegram-alert:<healthRunId>`, unique) and sent second, so a crash in
// between leaves a row a later sweep sends, and two callers never message a chat twice. What the
// message says is built from the stored `Alert` rows at send time, in the language and zone the
// customer has then. Rules that tests pin:
//  - a message goes out only while the link is `linked` and `telegramAlertsEnabled` is on;
//  - a 403 from Telegram (the bot was blocked) unlinks the chat with reason `blocked` and ends
//    every retry of it;
//  - a 429 waits the `retry_after` Telegram asked for, between 1 second and an hour; other
//    failures back off as email does. Every try counts, a 429 too, at most 5 attempts: a chat
//    that stays throttled would otherwise keep a row retrying with nothing to end it;
//  - the bot token reaches the client only; no log line carries it.

import type { PrismaClient } from '@prisma/client';

import { describeError, type ApiLogger } from '../../http/logger.ts';
import { alertsOfRun } from '../alerts/alert-email-build.ts';
import { retryDelayMs } from '../alerts/email-outbox.ts';
import { sitePageUrl } from '../alerts/notification-links.ts';
import { readNotificationSettingsView } from '../alerts/settings.ts';
import type { MonitoringEnv } from '../config.ts';
import { unlinkChat } from './link.ts';
import { renderAlertMessage } from './messages.ts';
import {
  TelegramApiError,
  createTelegramClient,
  type TelegramClient,
  type TelegramFetch,
} from './telegram-client.ts';

export interface TelegramSender {
  /** Enqueues (eventKey = 'telegram-alert:<healthRunId>') and attempts one send; 403 unlinks. */
  sendRunAlerts(
    accountId: string,
    healthRunId: string,
  ): Promise<'sent' | 'queued' | 'not-linked' | 'disabled'>;
  retryDue(limit: number): Promise<number>;
}

export interface TelegramSenderDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly logger: ApiLogger;
  /** Test seam; the server sends with the global `fetch`. */
  readonly fetch?: TelegramFetch;
}

export const TELEGRAM_ALERT_KIND = 'telegram-alert';
export const TELEGRAM_MAX_ATTEMPTS = 5;
export const TELEGRAM_LEASE_MS = 2 * 60 * 1000;
/** A `retry_after` outside 1 s .. 1 h is clamped: no wait is dropped, and none outlives the alert. */
export const TELEGRAM_MIN_RETRY_AFTER_SECONDS = 1;
export const TELEGRAM_MAX_RETRY_AFTER_SECONDS = 60 * 60;
const SENDABLE_STATUSES = ['pending', 'failed'];
const LAST_ERROR_MAX_LENGTH = 200;

export function telegramAlertEventKey(healthRunId: string): string {
  return `${TELEGRAM_ALERT_KIND}:${healthRunId}`;
}

interface ClaimedRow {
  readonly id: string;
  readonly accountId: string;
  readonly eventKey: string;
  readonly attemptCount: number;
}

type SkipReason = 'disabled' | 'not-linked' | 'no-alerts';

type SendOutcome =
  | { readonly kind: 'sent' }
  | { readonly kind: 'skipped'; readonly reason: SkipReason }
  | { readonly kind: 'failed' };

const CANDIDATE_SELECT = { id: true, accountId: true, eventKey: true, attemptCount: true } as const;

/** Takes the row with a compare-and-swap on its attempt count and a 2-minute lease; null if lost. */
async function claim(
  prisma: PrismaClient,
  candidate: ClaimedRow,
  now: Date,
): Promise<ClaimedRow | null> {
  const { count } = await prisma.telegramNotification.updateMany({
    where: {
      id: candidate.id,
      kind: TELEGRAM_ALERT_KIND,
      status: { in: SENDABLE_STATUSES },
      attemptCount: candidate.attemptCount,
      nextAttemptAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    },
    data: {
      leaseUntil: new Date(now.getTime() + TELEGRAM_LEASE_MS),
      attemptCount: { increment: 1 },
    },
  });
  return count === 0 ? null : { ...candidate, attemptCount: candidate.attemptCount + 1 };
}

function healthRunIdOf(eventKey: string): string {
  return eventKey.slice(telegramAlertEventKey('').length);
}

async function finish(
  prisma: PrismaClient,
  row: ClaimedRow,
  data: { status: string; lastError: string | null; sentAt?: Date; nextAttemptAt?: Date },
): Promise<void> {
  await prisma.telegramNotification.update({
    where: { id: row.id },
    data: {
      ...data,
      lastError: data.lastError?.slice(0, LAST_ERROR_MAX_LENGTH) ?? null,
      leaseUntil: null,
    },
  });
}

type PreparedMessage =
  | { readonly kind: 'ready'; readonly chatId: string; readonly text: string }
  | { readonly kind: 'skip'; readonly reason: SkipReason };

/** The message of a run for this account, or why there is none to send now. */
async function prepareMessage(
  prisma: PrismaClient,
  frontendOrigin: string,
  row: ClaimedRow,
): Promise<PreparedMessage> {
  const [link, settings] = await Promise.all([
    prisma.telegramLink.findUnique({
      where: { accountId: row.accountId },
      select: { status: true, chatId: true },
    }),
    readNotificationSettingsView(prisma, row.accountId, true),
  ]);
  if (!settings.telegramAlertsEnabled) return { kind: 'skip', reason: 'disabled' };
  if (link?.status !== 'linked' || link.chatId === null) {
    return { kind: 'skip', reason: 'not-linked' };
  }
  const runAlerts = (await alertsOfRun(prisma, healthRunIdOf(row.eventKey))).filter(
    ({ row: alert, payload }) => alert.accountId === row.accountId && payload.notify,
  );
  const first = runAlerts[0];
  const siteId = first?.row.monitoredSiteId ?? null;
  if (first === undefined || siteId === null) return { kind: 'skip', reason: 'no-alerts' };
  // One run belongs to one site; anything else naming the run is not part of this message.
  const alerts = runAlerts.filter(({ row: alert }) => alert.monitoredSiteId === siteId);
  const site = await prisma.monitoredSite.findUnique({
    where: { id: siteId },
    select: { domain: true },
  });
  const text = renderAlertMessage({
    language: settings.notificationLanguage,
    domain: first.payload.domain || site?.domain || '',
    openedAt: first.row.createdAt,
    timeZone: settings.timezone,
    alerts: alerts.map(({ row: alert, payload }) => ({
      kind: alert.kind,
      metric: payload.metric,
      returned: payload.returned,
    })),
    siteUrl: sitePageUrl(frontendOrigin, siteId),
  });
  return { kind: 'ready', chatId: link.chatId, text };
}

interface SenderContext {
  readonly deps: TelegramSenderDeps;
  readonly client: TelegramClient;
  readonly frontendOrigin: string;
  readonly botToken: string;
}

/** The bot was blocked in this chat: the link ends, and so does every retry for it. */
async function handleBlocked(context: SenderContext, row: ClaimedRow, chatId: string) {
  const { prisma, now } = context.deps;
  const accountIds = await unlinkChat(prisma, chatId, 'blocked', now());
  await finish(prisma, row, { status: 'skipped', lastError: 'blocked' });
  if (accountIds.length > 0) {
    await prisma.telegramNotification.updateMany({
      where: { accountId: { in: [...accountIds] }, status: { in: SENDABLE_STATUSES } },
      data: { status: 'skipped', lastError: 'blocked', leaseUntil: null },
    });
  }
}

function clampRetryAfterSeconds(seconds: number): number {
  return Math.min(
    Math.max(TELEGRAM_MIN_RETRY_AFTER_SECONDS, seconds),
    TELEGRAM_MAX_RETRY_AFTER_SECONDS,
  );
}

async function handleFailure(context: SenderContext, row: ClaimedRow, error: unknown) {
  const { prisma, now, logger } = context.deps;
  const status = error instanceof TelegramApiError ? error.status : null;
  const waitMs =
    error instanceof TelegramApiError && error.retryAfterSeconds !== null
      ? clampRetryAfterSeconds(error.retryAfterSeconds) * 1000
      : retryDelayMs(row.attemptCount);
  // A described error is redacted all the same: a bug elsewhere must not put the token in a log.
  const reason =
    error instanceof TelegramApiError
      ? `http-${error.status}`
      : describeError(error).replaceAll(context.botToken, '[bot token]');
  logger.warn('monitoring.telegram-send-failed', { eventKey: row.eventKey, status, reason });
  await finish(prisma, row, {
    status: 'failed',
    lastError: reason,
    nextAttemptAt: new Date(now().getTime() + waitMs),
  });
}

async function sendClaimed(context: SenderContext, row: ClaimedRow): Promise<SendOutcome> {
  const { prisma, now } = context.deps;
  let chatId: string | null = null;
  try {
    const prepared = await prepareMessage(prisma, context.frontendOrigin, row);
    if (prepared.kind === 'skip') {
      await finish(prisma, row, { status: 'skipped', lastError: prepared.reason });
      return { kind: 'skipped', reason: prepared.reason };
    }
    chatId = prepared.chatId;
    await context.client.sendMessage(prepared.chatId, prepared.text);
    await finish(prisma, row, { status: 'sent', lastError: null, sentAt: now() });
    return { kind: 'sent' };
  } catch (error) {
    if (error instanceof TelegramApiError && error.status === 403 && chatId !== null) {
      await handleBlocked(context, row, chatId);
      return { kind: 'skipped', reason: 'not-linked' };
    }
    await handleFailure(context, row, error);
    return { kind: 'failed' };
  }
}

/** Rows that ran out of attempts while a lease was held (a crash on the last one) end as failed. */
async function closeExhaustedRows(prisma: PrismaClient, now: Date): Promise<void> {
  await prisma.telegramNotification.updateMany({
    where: {
      kind: TELEGRAM_ALERT_KIND,
      status: 'pending',
      attemptCount: { gte: TELEGRAM_MAX_ATTEMPTS },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    },
    data: { status: 'failed', lastError: 'attempts-exhausted', leaseUntil: null },
  });
}

async function claimNextDue(prisma: PrismaClient, now: Date): Promise<ClaimedRow | null> {
  const candidate = await prisma.telegramNotification.findFirst({
    where: {
      kind: TELEGRAM_ALERT_KIND,
      status: { in: SENDABLE_STATUSES },
      attemptCount: { lt: TELEGRAM_MAX_ATTEMPTS },
      nextAttemptAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    },
    orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
    select: CANDIDATE_SELECT,
  });
  return candidate === null ? null : claim(prisma, candidate, now);
}

function answerOf(outcome: SendOutcome): 'sent' | 'queued' | 'not-linked' | 'disabled' {
  if (outcome.kind === 'sent') return 'sent';
  if (outcome.kind === 'failed') return 'queued';
  return outcome.reason === 'not-linked' ? 'not-linked' : 'disabled';
}

async function sendRunAlerts(
  context: SenderContext,
  accountId: string,
  healthRunId: string,
): Promise<'sent' | 'queued' | 'not-linked' | 'disabled'> {
  const { prisma, now } = context.deps;
  const [link, settings] = await Promise.all([
    prisma.telegramLink.findUnique({ where: { accountId }, select: { id: true, status: true } }),
    readNotificationSettingsView(prisma, accountId, true),
  ]);
  if (!settings.telegramAlertsEnabled) return 'disabled';
  if (link === null || link.status !== 'linked') return 'not-linked';
  const eventKey = telegramAlertEventKey(healthRunId);
  const { count } = await prisma.telegramNotification.createMany({
    data: [
      {
        accountId,
        telegramLinkId: link.id,
        eventKey,
        kind: TELEGRAM_ALERT_KIND,
        payloadJson: JSON.stringify({ healthRunId }),
        status: 'pending',
        attemptCount: 0,
        nextAttemptAt: now(),
      },
    ],
    skipDuplicates: true,
  });
  // A row that already exists belongs to whoever wrote it: the sweep, or an earlier call.
  if (count === 0) return 'queued';
  const candidate = await prisma.telegramNotification.findUnique({
    where: { eventKey },
    select: CANDIDATE_SELECT,
  });
  const row = candidate === null ? null : await claim(prisma, candidate, now());
  return row === null ? 'queued' : answerOf(await sendClaimed(context, row));
}

/** Null means Telegram is not configured: no alert is sent there and no sweep retries. */
export function createTelegramSender(
  config: MonitoringEnv['telegram'],
  deps: TelegramSenderDeps,
): TelegramSender | null {
  if (config === null) return null;
  const context: SenderContext = {
    deps,
    client: createTelegramClient({
      botToken: config.botToken,
      apiBaseUrl: config.apiBaseUrl,
      fetch: deps.fetch ?? fetch,
    }),
    frontendOrigin: config.frontendOrigin,
    botToken: config.botToken,
  };
  return {
    sendRunAlerts: (accountId, healthRunId) => sendRunAlerts(context, accountId, healthRunId),
    async retryDue(limit) {
      await closeExhaustedRows(deps.prisma, deps.now());
      let sent = 0;
      for (let handled = 0; handled < limit; handled += 1) {
        // One row at a time, claimed right before its send, so a lease never outlives a wait.
        const row = await claimNextDue(deps.prisma, deps.now());
        if (row === null) break;
        if ((await sendClaimed(context, row)).kind === 'sent') sent += 1;
      }
      return sent;
    },
  };
}
