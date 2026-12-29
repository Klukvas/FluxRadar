// Alerts, notification settings, the one-click unsubscribe and the Telegram link.
// The API answers with these shapes and the web mirrors them; the three samples next to
// the alerts code are validated against them, and the web renders the same samples.

import { z } from 'zod';

export const TELEGRAM_LINK_STATUSES = ['pending', 'linked', 'unlinked'] as const;
export type TelegramLinkStatus = (typeof TELEGRAM_LINK_STATUSES)[number];

export const NOTIFICATION_LANGUAGES = ['en', 'uk', 'ru'] as const;
export type NotificationLanguage = (typeof NOTIFICATION_LANGUAGES)[number];

/** What a one-click unsubscribe turns off: the weekly digest, the alert emails, or both. */
export const UNSUBSCRIBE_KINDS = ['digest', 'alerts', 'all'] as const;
export type UnsubscribeKind = (typeof UNSUBSCRIBE_KINDS)[number];

export const ALERT_SEVERITIES = ['critical', 'warning', 'info'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

/** `unsubscribeToken` is 32 random bytes, base64url without padding. */
export const UNSUBSCRIBE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const MAX_ALERTS_LISTED = 50;

const IANA_NAME = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

/**
 * Whether a name is an IANA time zone this runtime knows. `Intl.supportedValuesOf('timeZone')` lists
 * canonical ids only (it says `Asia/Calcutta` and `Europe/Kiev`), so a name is tried on the
 * formatter instead; an offset such as `+03:00` is not a zone name and fails the shape check.
 */
function isKnownTimeZone(value: string): boolean {
  if (!IANA_NAME.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Fixes the letter case of a known zone and nothing else: `america/new_york` becomes
 * `America/New_York`. The runtime's resolved name is used only when it is the same name apart from
 * case. Where the runtime resolves to another name (this one says `Europe/Kiev` for `Europe/Kyiv`,
 * `Asia/Calcutta` for `Asia/Kolkata`) the submitted name is kept: it is already valid, and storing
 * the alias would silently rename the customer's zone.
 */
function correctTimeZoneCase(value: string): string {
  const resolved = new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  return resolved.toLowerCase() === value.toLowerCase() ? resolved : value;
}

const timeZoneNameSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(isKnownTimeZone, { message: 'unknown IANA time zone' });

/** For input: the name is checked and its letter case corrected. */
export const timeZoneSchema = timeZoneNameSchema.transform(correctTimeZoneCase);

export interface TelegramStatusView {
  /** Whether the bot is set up on this server at all; the web hides the block when it is not. */
  readonly configured: boolean;
  readonly status: TelegramLinkStatus | 'none';
  readonly username: string | null;
}

export interface NotificationSettingsView {
  readonly timezone: string;
  readonly notificationLanguage: NotificationLanguage;
  readonly digestEnabled: boolean;
  readonly emailAlertsEnabled: boolean;
  readonly telegramAlertsEnabled: boolean;
  /** Read from the Telegram link; the token of the bot is never part of an answer. */
  readonly telegram: TelegramStatusView;
}

export const notificationSettingsUpdateSchema = z.strictObject({
  timezone: timeZoneSchema,
  notificationLanguage: z.enum(NOTIFICATION_LANGUAGES),
  digestEnabled: z.boolean(),
  emailAlertsEnabled: z.boolean(),
  telegramAlertsEnabled: z.boolean(),
});
export type NotificationSettingsUpdate = z.infer<typeof notificationSettingsUpdateSchema>;

export const notificationSettingsViewSchema = z.strictObject({
  // Checked, never rewritten: reading a view must hand back what the server stored.
  timezone: timeZoneNameSchema,
  notificationLanguage: z.enum(NOTIFICATION_LANGUAGES),
  digestEnabled: z.boolean(),
  emailAlertsEnabled: z.boolean(),
  telegramAlertsEnabled: z.boolean(),
  telegram: z.strictObject({
    configured: z.boolean(),
    status: z.enum([...TELEGRAM_LINK_STATUSES, 'none']),
    username: z.string().nullable(),
  }),
});

export interface AlertMetricView {
  /** `daysLeft`, `ttfbMs`, `medianMs`, `httpStatus` or `agents`. */
  readonly name: string;
  readonly value: number | string;
}

export interface AlertView {
  readonly id: string;
  readonly siteId: string;
  readonly domain: string;
  readonly kind: string;
  readonly severity: AlertSeverity;
  readonly metric: readonly AlertMetricView[];
  /** A problem that was fixed once and came back. */
  readonly returned: boolean;
  readonly openedAt: string;
  readonly resolvedAt: string | null;
  /**
   * The episode closed without a passing re-check: its page left the pages we check, or retention
   * removed what it could be judged against. `resolvedAt` is set, but the problem was not fixed, so
   * no screen may call a retired alert fixed or resolved.
   */
  readonly retired: boolean;
}

/** At most 50, open ones first; dates are shown in `displayTimeZone`. */
export interface AlertsListResponse {
  readonly items: readonly AlertView[];
  readonly displayTimeZone: string;
}

export const alertsListQuerySchema = z.strictObject({
  siteId: z.string().min(1).max(64).optional(),
});

export const alertViewSchema = z.strictObject({
  id: z.string().min(1),
  siteId: z.string().min(1),
  domain: z.string().min(1),
  kind: z.string().min(1),
  severity: z.enum(ALERT_SEVERITIES),
  metric: z.array(
    z.strictObject({ name: z.string().min(1), value: z.union([z.number(), z.string()]) }),
  ),
  returned: z.boolean(),
  openedAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable(),
  retired: z.boolean(),
});

export const alertsListResponseSchema = z.strictObject({
  items: z.array(alertViewSchema).max(MAX_ALERTS_LISTED),
  displayTimeZone: z.string().min(1),
});

/** The JSON body the web unsubscribe page posts. */
export const unsubscribeBodySchema = z.strictObject({
  token: z.string().regex(UNSUBSCRIBE_TOKEN_PATTERN),
  kind: z.enum(UNSUBSCRIBE_KINDS),
});
export type UnsubscribeBody = z.infer<typeof unsubscribeBodySchema>;

/**
 * The query of the link: `List-Unsubscribe`, the link in the email body and the web page
 * `/unsubscribe` all carry exactly these two keys.
 */
export const unsubscribeQuerySchema = unsubscribeBodySchema;

export interface TelegramLinkView {
  readonly configured: boolean;
  readonly status: TelegramLinkStatus | 'none';
  readonly username: string | null;
  /** Only in the answer that creates a code; never read back. */
  readonly code: { readonly deepLink: string; readonly expiresAt: string } | null;
}

export const telegramLinkViewSchema = z.strictObject({
  configured: z.boolean(),
  status: z.enum([...TELEGRAM_LINK_STATUSES, 'none']),
  username: z.string().nullable(),
  code: z.strictObject({ deepLink: z.string().url(), expiresAt: z.string().datetime() }).nullable(),
});
