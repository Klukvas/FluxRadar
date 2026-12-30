// Сессии: opaque token в httpOnly-куке, в БД — только SHA-256 токена
// (утечка таблицы Session не даёт готовых кук). TTL 7 дней, скользящего
// продления в v0.1 нет.

import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

export const SESSION_COOKIE_NAME = 'fluxradar_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export interface CreatedSession {
  readonly token: string;
  readonly expiresAt: Date;
}

export async function createSession(
  prisma: Pick<PrismaClient, 'session'>,
  accountId: string,
  now: Date,
): Promise<CreatedSession> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await prisma.session.create({
    data: { accountId, tokenHash: hashToken(token), expiresAt },
  });
  return { token, expiresAt };
}

/** null — кука отсутствует/невалидна/просрочена; различие наружу не отдаём. */
export async function findSessionAccountId(
  prisma: Pick<PrismaClient, 'session'>,
  token: string,
  now: Date,
): Promise<string | null> {
  const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) } });
  if (session === null || session.expiresAt.getTime() <= now.getTime()) {
    return null;
  }
  return session.accountId;
}

export interface SessionAccount {
  readonly accountId: string;
  readonly email: string;
  readonly emailVerifiedAt: Date | null;
}

/**
 * The account behind a live session, read in one statement. Privilege checks use
 * it: the first email proof confirms the address and ends the sessions in one
 * transaction, so two separate reads could pair an earlier session with the
 * confirmed address.
 */
export async function findSessionAccount(
  prisma: PrismaClient,
  token: string,
  now: Date,
): Promise<SessionAccount | null> {
  const [row] = await prisma.$queryRaw<(SessionAccount & { readonly expiresAt: Date })[]>`
    SELECT "Session"."accountId", "Session"."expiresAt",
           "Account"."email", "Account"."emailVerifiedAt"
    FROM "Session" JOIN "Account" ON "Account"."id" = "Session"."accountId"
    WHERE "Session"."tokenHash" = ${hashToken(token)}`;
  if (row === undefined || row.expiresAt.getTime() <= now.getTime()) return null;
  return { accountId: row.accountId, email: row.email, emailVerifiedAt: row.emailVerifiedAt };
}

export async function deleteSessionByToken(prisma: PrismaClient, token: string): Promise<void> {
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

/**
 * Signs the account out everywhere except the session that asked. A password
 * change is the moment an owner who suspects someone else is signed in acts on
 * it, so the other sessions must end — but not the one they are looking at.
 */
export async function deleteOtherSessions(
  prisma: Pick<PrismaClient, 'session'>,
  accountId: string,
  keepToken: string | null,
): Promise<void> {
  await prisma.session.deleteMany({
    where: {
      accountId,
      ...(keepToken === null ? {} : { tokenHash: { not: hashToken(keepToken) } }),
    },
  });
}
