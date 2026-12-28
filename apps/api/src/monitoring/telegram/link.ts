// The link between an account and one Telegram chat: issuing a one-time code, consuming it from
// the bot's `/start <code>`, revoking a code nobody used, and unlinking.
//
// Rules that tests pin:
//  - a code is 16 random bytes as base64url (22 characters, inside Telegram's 64-character
//    deep-link limit); only its SHA-256 is stored, and it expires after 15 minutes;
//  - an account has one row and so one live code: a new code replaces the old one;
//  - a new code does not unlink a linked chat. Alerts keep going to that chat until the new code
//    is consumed, and then the one row moves to the new chat;
//  - a code is used once: consuming it is a compare-and-set on the unexpired hash that clears it,
//    so of two concurrent `/start` messages exactly one links. `update_id` is not stored (D-C15):
//    a replayed `/start` finds the code already gone.

import { createHash, randomBytes } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import type { TelegramLinkView } from '@fluxradar/contracts';

import { telegramStatusOf } from '../alerts/settings.ts';

export const LINK_CODE_BYTES = 16;
export const LINK_CODE_TTL_MS = 15 * 60 * 1000;
/** What a code can look like when it comes back from a chat: base64url, as Telegram allows. */
const CODE_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * A Telegram username: 4-32 of letters, digits and _; anything else is not stored. Ordinary
 * usernames start at 5, but collectible ones (bought on Fragment) can be 4 long, and a person
 * with one would otherwise be shown as "a Telegram chat".
 */
const USERNAME_SHAPE = /^[A-Za-z0-9_]{4,32}$/;

export type UnlinkReason = 'user-disconnect' | 'user-stop' | 'blocked';

export function hashLinkCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

export function generateLinkCode(): string {
  return randomBytes(LINK_CODE_BYTES).toString('base64url');
}

export function deepLinkFor(botUsername: string, code: string): string {
  return `https://t.me/${encodeURIComponent(botUsername)}?start=${encodeURIComponent(code)}`;
}

/** A username fit to show in the panel, or null. */
export function cleanUsername(value: string | undefined): string | null {
  return value !== undefined && USERNAME_SHAPE.test(value) ? value : null;
}

export interface IssuedCode {
  readonly code: string;
  readonly expiresAt: Date;
}

/**
 * A fresh code for the account. The row keeps `linked` and its chat when it has one; any other
 * row reads `pending` while the code is live.
 */
export async function issueLinkCode(
  prisma: PrismaClient,
  accountId: string,
  now: Date,
): Promise<IssuedCode> {
  const code = generateLinkCode();
  const expiresAt = new Date(now.getTime() + LINK_CODE_TTL_MS);
  const linkCodeHash = hashLinkCode(code);
  // One statement for the row and its code, so two first codes at once still make one row.
  await prisma.telegramLink.upsert({
    where: { accountId },
    create: { accountId, status: 'pending', linkCodeHash, codeExpiresAt: expiresAt },
    update: { linkCodeHash, codeExpiresAt: expiresAt },
  });
  // A linked chat stays linked; only a row that has no chat reads as waiting for this code.
  await prisma.telegramLink.updateMany({
    where: { accountId, status: 'unlinked' },
    data: { status: 'pending' },
  });
  return { code, expiresAt };
}

export interface ChatIdentity {
  readonly chatId: string;
  readonly username: string | null;
}

export type ConsumeResult =
  | { readonly outcome: 'linked'; readonly accountId: string }
  /** `accountId` is set when the code named an account (an expired code), else null. */
  | { readonly outcome: 'invalid'; readonly accountId: string | null };

/** Links the chat to the account whose live code this is. A used or expired code links nothing. */
export async function consumeLinkCode(
  prisma: PrismaClient,
  code: string,
  chat: ChatIdentity,
  now: Date,
): Promise<ConsumeResult> {
  if (!CODE_SHAPE.test(code)) return { outcome: 'invalid', accountId: null };
  const linkCodeHash = hashLinkCode(code);
  const row = await prisma.telegramLink.findUnique({
    where: { linkCodeHash },
    select: { id: true, accountId: true },
  });
  if (row === null) return { outcome: 'invalid', accountId: null };
  const { count } = await prisma.telegramLink.updateMany({
    where: {
      id: row.id,
      linkCodeHash,
      codeExpiresAt: { gt: now },
      status: { in: ['pending', 'linked'] },
    },
    data: {
      status: 'linked',
      chatId: chat.chatId,
      telegramUsername: chat.username,
      linkedAt: now,
      linkCodeHash: null,
      codeExpiresAt: null,
      unlinkedAt: null,
      unlinkedReason: null,
    },
  });
  return count === 1
    ? { outcome: 'linked', accountId: row.accountId }
    : { outcome: 'invalid', accountId: row.accountId };
}

/** The account's own "Cancel": the live code stops working. A linked chat stays linked. */
export async function revokeLinkCode(prisma: PrismaClient, accountId: string): Promise<void> {
  await prisma.telegramLink.updateMany({
    where: { accountId, linkCodeHash: { not: null } },
    data: { linkCodeHash: null, codeExpiresAt: null },
  });
}

const UNLINKED_FIELDS = {
  status: 'unlinked',
  chatId: null,
  telegramUsername: null,
  linkCodeHash: null,
  codeExpiresAt: null,
} as const;

/** The account's own "Disconnect": the chat and any live code are dropped. */
export async function unlinkAccount(
  prisma: PrismaClient,
  accountId: string,
  reason: UnlinkReason,
  now: Date,
): Promise<void> {
  await prisma.telegramLink.updateMany({
    where: { accountId, status: { not: 'unlinked' } },
    data: { ...UNLINKED_FIELDS, unlinkedAt: now, unlinkedReason: reason },
  });
}

/**
 * Unlinks every account linked to this chat (`/stop`, or the bot was blocked) and says which
 * accounts they were. Only rows still on that chat change, so a link that moved meanwhile stays.
 */
export async function unlinkChat(
  prisma: PrismaClient,
  chatId: string,
  reason: UnlinkReason,
  now: Date,
): Promise<readonly string[]> {
  const linked = await prisma.telegramLink.findMany({
    where: { chatId, status: 'linked' },
    select: { accountId: true },
  });
  if (linked.length === 0) return [];
  await prisma.telegramLink.updateMany({
    where: { chatId, status: 'linked' },
    data: { ...UNLINKED_FIELDS, unlinkedAt: now, unlinkedReason: reason },
  });
  return linked.map((row) => row.accountId);
}

/** What `GET /monitoring/telegram/link` answers. A code is never read back. */
export async function readLinkView(
  prisma: PrismaClient,
  accountId: string,
  configured: boolean,
): Promise<TelegramLinkView> {
  const link = await prisma.telegramLink.findUnique({
    where: { accountId },
    select: { status: true, telegramUsername: true },
  });
  return { ...telegramStatusOf(link, configured), code: null };
}
