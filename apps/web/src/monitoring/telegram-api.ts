// What the Telegram link panel asks the monitoring API: the account's link, a new one-time
// code, revoking that code, and Disconnect.
//
// The web app does not depend on the contracts package, so the shape mirrors
// `TelegramLinkView` in monitoring-alerts.ts there by hand (interface F of the package plan).
// The API's own sample file is the reference payload. Every answer is checked before use: a
// deep link that does not open Telegram is never shown.

import { apiRequest } from '../api';

export const TELEGRAM_LINK_STATUSES = ['none', 'pending', 'linked', 'unlinked'] as const;
export type TelegramLinkStatus = (typeof TELEGRAM_LINK_STATUSES)[number];

export interface TelegramLinkCode {
  /** `https://t.me/<bot>?start=<code>`. */
  readonly deepLink: string;
  readonly expiresAt: string;
}

export interface TelegramLinkView {
  readonly configured: boolean;
  readonly status: TelegramLinkStatus;
  readonly username: string | null;
  /** Only in the answer that creates a code; never read back. */
  readonly code: TelegramLinkCode | null;
}

const LINK_PATH = '/monitoring/telegram/link';
const CODE_PATH = '/monitoring/telegram/link-code';
const DEEP_LINK = /^https:\/\/t\.me\/[A-Za-z0-9_]{1,64}\?start=[A-Za-z0-9_-]{1,64}$/;

function isCode(value: unknown): value is TelegramLinkCode {
  if (typeof value !== 'object' || value === null) return false;
  const { deepLink, expiresAt } = value as Record<string, unknown>;
  return (
    typeof deepLink === 'string' &&
    DEEP_LINK.test(deepLink) &&
    typeof expiresAt === 'string' &&
    !Number.isNaN(Date.parse(expiresAt))
  );
}

export function isTelegramLinkView(value: unknown): value is TelegramLinkView {
  if (typeof value !== 'object' || value === null) return false;
  const view = value as Record<string, unknown>;
  return (
    typeof view['configured'] === 'boolean' &&
    (TELEGRAM_LINK_STATUSES as readonly unknown[]).includes(view['status']) &&
    (view['username'] === null || typeof view['username'] === 'string') &&
    (view['code'] === null || isCode(view['code']))
  );
}

async function checked(answer: Promise<unknown>): Promise<TelegramLinkView> {
  const view = await answer;
  if (!isTelegramLinkView(view)) throw new Error('unexpected Telegram link answer');
  return view;
}

export function loadTelegramLink(): Promise<TelegramLinkView> {
  return checked(apiRequest<unknown>(LINK_PATH));
}

export function createTelegramCode(): Promise<TelegramLinkView> {
  return checked(apiRequest<unknown>(CODE_PATH, { method: 'POST', body: '{}' }));
}

/** Makes the live code stop working; a linked chat stays linked. */
export function revokeTelegramCode(): Promise<TelegramLinkView> {
  return checked(apiRequest<unknown>(CODE_PATH, { method: 'DELETE' }));
}

export function disconnectTelegram(): Promise<TelegramLinkView> {
  return checked(apiRequest<unknown>(LINK_PATH, { method: 'DELETE' }));
}
