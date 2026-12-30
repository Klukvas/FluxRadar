import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

export const EMAIL_TOKEN_TTL_MS = {
  verification: 24 * 60 * 60 * 1000,
  password_reset: 60 * 60 * 1000,
  // A mailed sign-in link opens the account outright, so it lives no longer
  // than a reset link does.
  sign_in: 60 * 60 * 1000,
} as const;
export const EMAIL_TOKEN_MAX_ATTEMPTS = 5;

export type EmailTokenKind = keyof typeof EMAIL_TOKEN_TTL_MS;

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export async function issueEmailToken(
  prisma: PrismaClient,
  accountId: string,
  kind: EmailTokenKind,
  now: Date,
  ttlMs: number = EMAIL_TOKEN_TTL_MS[kind],
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await prisma.$transaction(async (tx) => {
    // The account row is the shared lock for every token kind. Deleting a prior
    // link and creating its replacement must be one serial operation: two
    // concurrent resend requests otherwise both delete first and leave two
    // valid reset links behind.
    await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    await tx.emailToken.deleteMany({ where: { accountId, kind } });
    await tx.emailToken.create({
      data: {
        accountId,
        kind,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + ttlMs),
      },
    });
  });
  return token;
}

/**
 * Revokes every unused reset link while holding the same account lock issuance
 * uses. A reset that succeeded is a security boundary, so an older parallel
 * reset request cannot remain usable afterwards.
 */
export async function resetPasswordAndRevokeTokens(
  prisma: PrismaClient,
  accountId: string,
  passwordHash: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    await tx.account.update({ where: { id: accountId }, data: { passwordHash } });
    await tx.session.deleteMany({ where: { accountId } });
    await tx.emailToken.deleteMany({
      where: { accountId, kind: 'password_reset', usedAt: null },
    });
  });
}

export interface EmailProofRules {
  /** Addresses that carry extra rights: internal free access or admin. */
  readonly isPrivileged: (email: string) => boolean;
  /** Whether the first proof also ends the earlier sessions of every other address. */
  readonly endsEverySession: boolean;
}

/**
 * Records that the account's owner has just proven the address with a mailed
 * link, under the same account lock issuance uses. Later proofs change nothing.
 *
 * Sessions and a password set before the first proof were set on an unproven
 * address. A privileged address keeps neither, so its rights are reachable only
 * through the mailbox (a sign-in or reset link) or Google. Returns true when
 * they were removed, which means the caller has to sign in again.
 */
export async function recordEmailProof(
  prisma: PrismaClient,
  accountId: string,
  now: Date,
  rules: EmailProofRules,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ email: string; emailVerifiedAt: Date | null }[]>`
      SELECT "email", "emailVerifiedAt" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    if (locked === undefined || locked.emailVerifiedAt !== null) return false;
    const isPrivileged = rules.isPrivileged(locked.email);
    await tx.account.update({
      where: { id: accountId },
      data: { emailVerifiedAt: now, ...(isPrivileged ? { passwordHash: null } : {}) },
    });
    if (isPrivileged || rules.endsEverySession) {
      await tx.session.deleteMany({ where: { accountId } });
    }
    return isPrivileged;
  });
}

/**
 * Attaches a Google identity to a guest account: one with neither a password
 * nor a Google identity of its own. Google has proven the address, so this is
 * the same first proof as a mailed link and ends the guest's earlier sessions
 * when the address was not yet verified. Checked again under the account lock,
 * so a password set a moment ago is never bypassed. False when the account is
 * not (or is no longer) a guest.
 */
export async function linkGoogleToGuest(
  prisma: PrismaClient,
  accountId: string,
  googleSubject: string,
  now: Date,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<
      {
        passwordHash: string | null;
        googleSubject: string | null;
        emailVerifiedAt: Date | null;
      }[]
    >`
      SELECT "passwordHash", "googleSubject", "emailVerifiedAt"
      FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
    if (locked === undefined || locked.passwordHash !== null || locked.googleSubject !== null) {
      return false;
    }
    const isFirstProof = locked.emailVerifiedAt === null;
    await tx.account.update({
      where: { id: accountId },
      data: { googleSubject, ...(isFirstProof ? { emailVerifiedAt: now } : {}) },
    });
    if (isFirstProof) await tx.session.deleteMany({ where: { accountId } });
    return true;
  });
}

export async function consumeEmailToken(
  prisma: PrismaClient,
  token: string,
  kind: EmailTokenKind,
  now: Date,
): Promise<{ readonly accountId: string } | null> {
  const row = await prisma.emailToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (
    row === null ||
    row.kind !== kind ||
    row.usedAt !== null ||
    row.expiresAt.getTime() <= now.getTime() ||
    row.attempts >= EMAIL_TOKEN_MAX_ATTEMPTS
  ) {
    await recordEmailTokenAttempt(prisma, token, kind);
    return null;
  }
  const claimed = await prisma.emailToken.updateMany({
    where: {
      id: row.id,
      usedAt: null,
      attempts: { lt: EMAIL_TOKEN_MAX_ATTEMPTS },
      expiresAt: { gt: now },
    },
    data: { usedAt: now },
  });
  if (claimed.count === 1) return { accountId: row.accountId };
  await recordEmailTokenAttempt(prisma, token, kind);
  return null;
}

/** Records a failed attempt without revealing whether a token exists. */
export async function recordEmailTokenAttempt(
  prisma: PrismaClient,
  token: string,
  kind: EmailTokenKind,
): Promise<void> {
  await prisma.emailToken.updateMany({
    where: {
      tokenHash: hashToken(token),
      kind,
      usedAt: null,
      attempts: { lt: EMAIL_TOKEN_MAX_ATTEMPTS },
    },
    data: { attempts: { increment: 1 } },
  });
}
