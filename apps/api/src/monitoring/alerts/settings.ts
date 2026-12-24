// Notification settings of an account: the row, created the first time something needs it.
//
// The row holds the one secret that the one-click unsubscribe is addressed by: 32 random bytes
// as base64url, unique, never returned by the API and never logged. A person who has no row yet
// is treated as having the defaults: every channel on, UTC, and the language of their site.

import { randomBytes } from 'node:crypto';

import type { Prisma, PrismaClient } from '@prisma/client';
import {
  NOTIFICATION_LANGUAGES,
  type NotificationLanguage,
  type NotificationSettingsUpdate,
  type NotificationSettingsView,
  type TelegramStatusView,
  type UnsubscribeKind,
} from '@fluxradar/contracts';

type Db = PrismaClient | Prisma.TransactionClient;

export interface NotificationSettings {
  readonly timezone: string;
  readonly notificationLanguage: NotificationLanguage;
  readonly digestEnabled: boolean;
  readonly emailAlertsEnabled: boolean;
  readonly telegramAlertsEnabled: boolean;
  readonly unsubscribeToken: string;
}

const UNSUBSCRIBE_TOKEN_BYTES = 32;
const DEFAULT_LANGUAGE: NotificationLanguage = 'en';
const DEFAULT_TIMEZONE = 'UTC';

export function generateUnsubscribeToken(): string {
  return randomBytes(UNSUBSCRIBE_TOKEN_BYTES).toString('base64url');
}

export function toNotificationLanguage(value: string | null | undefined): NotificationLanguage {
  return (NOTIFICATION_LANGUAGES as readonly string[]).includes(value ?? '')
    ? (value as NotificationLanguage)
    : DEFAULT_LANGUAGE;
}

/** The language of the account's oldest active site when it is one we write in, else English. */
async function defaultLanguageOf(db: Db, accountId: string): Promise<NotificationLanguage> {
  const site = await db.monitoredSite.findFirst({
    where: { accountId, status: 'active' },
    orderBy: { createdAt: 'asc' },
    select: { marketLanguage: true },
  });
  return toNotificationLanguage(site?.marketLanguage);
}

function toSettings(row: {
  timezone: string;
  notificationLanguage: string;
  digestEnabled: boolean;
  emailAlertsEnabled: boolean;
  telegramAlertsEnabled: boolean;
  unsubscribeToken: string;
}): NotificationSettings {
  return {
    timezone: row.timezone,
    notificationLanguage: toNotificationLanguage(row.notificationLanguage),
    digestEnabled: row.digestEnabled,
    emailAlertsEnabled: row.emailAlertsEnabled,
    telegramAlertsEnabled: row.telegramAlertsEnabled,
    unsubscribeToken: row.unsubscribeToken,
  };
}

/**
 * The account's settings, creating the row with a fresh token on first use. Two callers that
 * race both end up reading the one row that won: the insert skips a duplicate account.
 */
export async function ensureNotificationSettings(
  db: Db,
  accountId: string,
): Promise<NotificationSettings> {
  const existing = await db.monitoringSettings.findUnique({ where: { accountId } });
  if (existing !== null) return toSettings(existing);
  await db.monitoringSettings.createMany({
    data: [
      {
        accountId,
        notificationLanguage: await defaultLanguageOf(db, accountId),
        unsubscribeToken: generateUnsubscribeToken(),
      },
    ],
    skipDuplicates: true,
  });
  return toSettings(await db.monitoringSettings.findUniqueOrThrow({ where: { accountId } }));
}

export function telegramStatusOf(
  link: { status: string; telegramUsername: string | null } | null,
  configured: boolean,
): TelegramStatusView {
  if (link === null) return { configured, status: 'none', username: null };
  const status = link.status === 'linked' || link.status === 'unlinked' ? link.status : 'pending';
  return { configured, status, username: link.telegramUsername };
}

/** What `GET /monitoring/notifications` answers: stored settings, or the defaults. Writes nothing. */
export async function readNotificationSettingsView(
  db: Db,
  accountId: string,
  telegramConfigured: boolean,
): Promise<NotificationSettingsView> {
  const [row, link] = await Promise.all([
    db.monitoringSettings.findUnique({ where: { accountId } }),
    db.telegramLink.findUnique({
      where: { accountId },
      select: { status: true, telegramUsername: true },
    }),
  ]);
  const telegram = telegramStatusOf(link, telegramConfigured);
  if (row !== null) {
    const settings = toSettings(row);
    return {
      timezone: settings.timezone,
      notificationLanguage: settings.notificationLanguage,
      digestEnabled: settings.digestEnabled,
      emailAlertsEnabled: settings.emailAlertsEnabled,
      telegramAlertsEnabled: settings.telegramAlertsEnabled,
      telegram,
    };
  }
  return {
    timezone: DEFAULT_TIMEZONE,
    notificationLanguage: await defaultLanguageOf(db, accountId),
    digestEnabled: true,
    emailAlertsEnabled: true,
    telegramAlertsEnabled: true,
    telegram,
  };
}

export async function updateNotificationSettings(
  db: Db,
  accountId: string,
  update: NotificationSettingsUpdate,
): Promise<void> {
  await ensureNotificationSettings(db, accountId);
  await db.monitoringSettings.update({ where: { accountId }, data: { ...update } });
}

/**
 * Turns off what the token's owner asked to stop. An unknown token changes nothing and says
 * nothing: the caller answers the same either way, so a token cannot be probed.
 */
export async function unsubscribeByToken(
  db: Db,
  token: string,
  kind: UnsubscribeKind,
): Promise<void> {
  const data: Prisma.MonitoringSettingsUpdateManyMutationInput =
    kind === 'digest'
      ? { digestEnabled: false }
      : kind === 'alerts'
        ? { emailAlertsEnabled: false }
        : { digestEnabled: false, emailAlertsEnabled: false };
  await db.monitoringSettings.updateMany({ where: { unsubscribeToken: token }, data });
}
