// What the alerts panel, the notification settings and the unsubscribe page ask the
// API, and the small pure functions that turn what comes back into what they show.
//
// The web app does not depend on the contracts package, so these shapes mirror
// monitoring-alerts.ts there by hand (interface F of the package plan), the same way
// actions-api.ts does. The API's own sample files are the reference payloads.

import { apiRequest } from '../api';
import { foldSearchText, localizedZoneText } from './time-zone-aliases';

export const NOTIFICATION_LANGUAGES = ['en', 'uk', 'ru'] as const;
export type NotificationLanguage = (typeof NOTIFICATION_LANGUAGES)[number];

export const UNSUBSCRIBE_KINDS = ['digest', 'alerts', 'all'] as const;
export type UnsubscribeKind = (typeof UNSUBSCRIBE_KINDS)[number];

/** `unsubscribeToken` is 32 random bytes, base64url without padding. */
export const UNSUBSCRIBE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type AlertSeverity = 'critical' | 'warning' | 'info';
export type TelegramLinkStatus = 'pending' | 'linked' | 'unlinked';

export interface AlertMetricView {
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
  /** A problem that went away once and came back. */
  readonly returned: boolean;
  readonly openedAt: string;
  readonly resolvedAt: string | null;
  /**
   * Closed without a passing re-check (its page left the checked pages): never "fixed". An answer
   * from before the field existed leaves it out, and the validator accepts that.
   */
  readonly retired?: boolean;
}

export interface AlertsListResponse {
  readonly items: readonly AlertView[];
  readonly displayTimeZone: string;
}

export interface NotificationSettingsView {
  readonly timezone: string;
  readonly notificationLanguage: NotificationLanguage;
  readonly digestEnabled: boolean;
  readonly emailAlertsEnabled: boolean;
  readonly telegramAlertsEnabled: boolean;
  readonly telegram: {
    readonly configured: boolean;
    readonly status: TelegramLinkStatus | 'none';
    readonly username: string | null;
  };
}

/** What the save sends: the five editable fields, nothing else (the API refuses extra keys). */
export type NotificationSettingsUpdate = Omit<NotificationSettingsView, 'telegram'>;

export function loadAlerts(siteId: string): Promise<AlertsListResponse> {
  return apiRequest<AlertsListResponse>(`/monitoring/alerts?siteId=${encodeURIComponent(siteId)}`);
}

export function loadNotificationSettings(): Promise<NotificationSettingsView> {
  return apiRequest<NotificationSettingsView>('/monitoring/notifications');
}

export function saveNotificationSettings(
  update: NotificationSettingsUpdate,
): Promise<NotificationSettingsView> {
  return apiRequest<NotificationSettingsView>('/monitoring/notifications', {
    method: 'PUT',
    body: JSON.stringify(update),
  });
}

/** One POST with token and kind in the JSON body; the answer carries nothing the page shows. */
export function unsubscribe(token: string, kind: UnsubscribeKind): Promise<unknown> {
  return apiRequest<unknown>('/monitoring/unsubscribe', {
    method: 'POST',
    body: JSON.stringify({ token, kind }),
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isAlertMetric(value: unknown): value is AlertMetricView {
  return (
    isRecord(value) &&
    typeof value['name'] === 'string' &&
    (typeof value['value'] === 'string' ||
      (typeof value['value'] === 'number' && Number.isFinite(value['value'])))
  );
}

function isAlertView(value: unknown): value is AlertView {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['kind'] === 'string' &&
    typeof value['openedAt'] === 'string' &&
    (value['resolvedAt'] === null || typeof value['resolvedAt'] === 'string') &&
    typeof value['returned'] === 'boolean' &&
    (value['retired'] === undefined || typeof value['retired'] === 'boolean') &&
    Array.isArray(value['metric']) &&
    value['metric'].every(isAlertMetric)
  );
}

/** The answer of another endpoint (or a half-written one) is not a list the panel can draw. */
export function isAlertsList(value: unknown): value is AlertsListResponse {
  return (
    isRecord(value) &&
    Array.isArray(value['items']) &&
    value['items'].every(isAlertView) &&
    typeof value['displayTimeZone'] === 'string'
  );
}

/**
 * A view the form can be drawn from. The zone is any non-empty text here, not only one this
 * browser knows: an older browser that lacks a zone the server stored shows the stored name
 * rather than an empty form.
 */
export function isNotificationSettingsView(value: unknown): value is NotificationSettingsView {
  if (!isRecord(value)) return false;
  const telegram = value['telegram'];
  return (
    typeof value['timezone'] === 'string' &&
    value['timezone'] !== '' &&
    (NOTIFICATION_LANGUAGES as readonly unknown[]).includes(value['notificationLanguage']) &&
    typeof value['digestEnabled'] === 'boolean' &&
    typeof value['emailAlertsEnabled'] === 'boolean' &&
    typeof value['telegramAlertsEnabled'] === 'boolean' &&
    isRecord(telegram) &&
    typeof telegram['configured'] === 'boolean'
  );
}

/**
 * The alerts a site has open, the newest first. A closed alert is not listed at all, whatever
 * closed it: a retired one (`retired`) was not fixed, and the others are not told apart on screen,
 * so nothing here is ever called fixed.
 */
export function openAlertsOf(items: readonly AlertView[]): readonly AlertView[] {
  const time = (alert: AlertView) => {
    const parsed = Date.parse(alert.openedAt);
    return Number.isNaN(parsed) ? 0 : parsed;
  };
  return items
    .filter((alert) => alert.resolvedAt === null)
    .map((alert, index) => ({ alert, index }))
    .sort((a, b) => time(b.alert) - time(a.alert) || a.index - b.index)
    .map(({ alert }) => alert);
}

/** A metric by name, the way an alert's text asks for it. */
export function metricOf(alert: AlertView, name: string): number | string | null {
  return alert.metric.find((entry) => entry.name === name)?.value ?? null;
}

export interface UnsubscribeRequest {
  readonly token: string;
  readonly kind: UnsubscribeKind;
}

/** `token` and `kind` of the link, or null when either is missing or not in the shape the server issues. */
export function readUnsubscribeRequest(search: string): UnsubscribeRequest | null {
  const params = new URLSearchParams(search);
  const token = params.get('token');
  const kind = params.get('kind');
  if (token === null || !UNSUBSCRIBE_TOKEN_PATTERN.test(token)) return null;
  if (kind === null || !(UNSUBSCRIBE_KINDS as readonly string[]).includes(kind)) return null;
  return { token, kind: kind as UnsubscribeKind };
}

// --- Time zones -------------------------------------------------------------------------

/** Some engines still list the old spelling of a renamed zone; the picker shows the current one. */
const CURRENT_ZONE_NAME: Readonly<Record<string, string>> = { 'Europe/Kiev': 'Europe/Kyiv' };

/** The account's default, which the API stores until the customer chooses another. */
export const DEFAULT_TIME_ZONE = 'UTC';

export function currentZoneName(zone: string): string {
  return CURRENT_ZONE_NAME[zone] ?? zone;
}

/** Every name a browser or a system gives to plain UTC; none of them is "somewhere else". */
const UTC_ZONE_NAMES: ReadonlySet<string> = new Set([
  'UTC',
  'Etc/UTC',
  'Etc/UCT',
  'UCT',
  'Etc/Universal',
  'Universal',
  'Etc/Zulu',
  'Zulu',
  'GMT',
  'Etc/GMT',
  'Etc/GMT0',
  'GMT0',
  'Etc/GMT+0',
  'Etc/GMT-0',
  'GMT+0',
  'GMT-0',
  'Etc/Greenwich',
  'Greenwich',
]);

export function isUtcZone(zone: string): boolean {
  return UTC_ZONE_NAMES.has(zone);
}

/** The time zone this browser is in, as the picker names it; null when it cannot say. */
export function browserTimeZone(): string | null {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone === '' ? null : currentZoneName(zone);
  } catch {
    return null;
  }
}

function supportedZones(): readonly string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] };
  try {
    return intl.supportedValuesOf?.('timeZone') ?? [];
  } catch {
    return [];
  }
}

/**
 * Every zone the picker offers: what this browser lists, UTC, and the stored value when the
 * list lacks it (an older browser, or a zone this one does not list), sorted by name. The
 * browser's own zone is added too, so the button that selects it always finds it listed.
 */
export function timeZoneChoices(stored: string, browser: string | null = null): readonly string[] {
  const names = new Set([...supportedZones().map(currentZoneName), DEFAULT_TIME_ZONE]);
  names.add(currentZoneName(stored));
  if (browser !== null) names.add(browser);
  return [...names].sort((a, b) => a.localeCompare(b, 'en'));
}

function searchable(zone: string): string {
  return `${foldSearchText(zone)} ${localizedZoneText(zone)}`;
}

/** The zones whose name holds every word typed; every zone for an empty search. */
export function matchingTimeZones(zones: readonly string[], query: string): readonly string[] {
  const words = foldSearchText(query)
    .split(/\s+/)
    .filter((word) => word !== '');
  if (words.length === 0) return zones;
  return zones.filter((zone) => {
    const text = searchable(zone);
    return words.every((word) => text.includes(word));
  });
}

/** The matching zones, with the selected one always kept in the list so the control never lies. */
export function filterTimeZones(
  zones: readonly string[],
  query: string,
  selected: string,
): readonly string[] {
  const matches = matchingTimeZones(zones, query);
  return matches.includes(selected) ? matches : [selected, ...matches];
}

/**
 * Whether to offer the browser's zone as a one-press choice. The API answers 'UTC' both for
 * an account that never chose a zone and for one that chose UTC, so the form cannot tell the
 * two apart and never moves the selection by itself: it only offers the browser's zone, and
 * only while the stored zone is UTC and the browser is somewhere else.
 */
export function offeredBrowserZone(
  stored: string,
  selected: string,
  browser: string | null,
): string | null {
  if (browser === null || !isUtcZone(currentZoneName(stored))) return null;
  return isUtcZone(browser) || browser === selected ? null : browser;
}

/** How many open alerts the panel shows before the rest sit behind "Show N more". */
export const OPEN_ALERTS_SHOWN = 3;
