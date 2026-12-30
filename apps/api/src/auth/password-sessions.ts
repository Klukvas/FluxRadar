// Writes that rest on a password check. bcrypt runs outside any transaction, so
// the account may change while it does: the first email proof of a privileged
// address removes the password and ends the sessions, and a reset replaces them.
// Each write here takes the account lock those two take and looks again.

import type { PrismaClient } from '@prisma/client';

import {
  createSession,
  deleteOtherSessions,
  findSessionAccountId,
  type CreatedSession,
} from './sessions.ts';

/** Null when the account no longer holds the password hash that was verified. */
export async function createPasswordSession(
  prisma: PrismaClient,
  accountId: string,
  verifiedPasswordHash: string,
  now: Date,
): Promise<CreatedSession | null> {
  return prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ passwordHash: string | null }[]>`
      SELECT "passwordHash" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    if (locked?.passwordHash !== verifiedPasswordHash) return null;
    return createSession(tx, accountId, now);
  });
}

export interface PasswordReplacement {
  readonly accountId: string;
  /** The session that asked; it is the one that stays signed in. */
  readonly sessionToken: string;
  readonly verifiedPasswordHash: string;
  readonly newPasswordHash: string;
}

export type PasswordReplacementOutcome = 'changed' | 'session-ended' | 'password-changed';

/**
 * Writes the new password and ends every other session, provided the asking
 * session is still live and the account still holds the verified password hash.
 * Otherwise nothing is written.
 */
export async function replacePassword(
  prisma: PrismaClient,
  replacement: PasswordReplacement,
  now: Date,
): Promise<PasswordReplacementOutcome> {
  const { accountId, sessionToken, verifiedPasswordHash, newPasswordHash } = replacement;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    if ((await findSessionAccountId(tx, sessionToken, now)) !== accountId) return 'session-ended';
    const written = await tx.account.updateMany({
      where: { id: accountId, passwordHash: verifiedPasswordHash },
      data: { passwordHash: newPasswordHash },
    });
    if (written.count === 0) return 'password-changed';
    await deleteOtherSessions(tx, accountId, sessionToken);
    return 'changed';
  });
}
