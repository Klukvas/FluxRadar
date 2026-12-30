// Daily ceilings for paid AI calls, counted in the database so a restart or a
// deploy does not hand the budget out again.
//
// A slot is reserved before the provider is asked and is never returned: a call
// that timed out can still be billed, so counting attempts is the only number
// that bounds the spend.

import type { Prisma, PrismaClient } from '@prisma/client';

export type AiBudgetFeature = 'profile-suggestions' | 'free-geo-preview';

export type DailyLimitScope = 'account' | 'product';

export interface DailyLimits {
  /** Null for a feature that has no per-account ceiling. */
  readonly account: number | null;
  readonly product: number;
}

export type Reservation =
  { readonly kind: 'reserved' } | { readonly kind: 'limited'; readonly scope: DailyLimitScope };

export const AI_DAILY_USAGE_RETENTION_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const PRODUCT_SUBJECT = 'product';
const TRANSACTION_OPTIONS = { maxWait: 5_000, timeout: 5_000 } as const;

/** The calendar day a call is charged to: UTC, whatever the host or database zone is. */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

interface Slot {
  readonly feature: AiBudgetFeature;
  readonly subject: string;
  readonly day: string;
  readonly limit: number;
  readonly now: Date;
}

/** Thrown inside the transaction so the account bump is rolled back with it. */
class ProductLimitReached extends Error {}

/**
 * One statement per counter. A conflicting insert locks the row and re-checks
 * the `WHERE` against its committed value, so parallel callers cannot push a
 * counter past its limit. The first insert of a day is not covered by that
 * `WHERE`, which is why a limit below one is refused before reaching this.
 */
async function takeSlot(tx: Prisma.TransactionClient, slot: Slot): Promise<boolean> {
  const rows = await tx.$queryRaw<{ count: number }[]>`
    INSERT INTO "AiDailyUsage" ("feature", "subject", "day", "count", "updatedAt")
    VALUES (${slot.feature}, ${slot.subject}, ${slot.day}, 1, ${slot.now})
    ON CONFLICT ("feature", "subject", "day") DO UPDATE
      SET "count" = "AiDailyUsage"."count" + 1, "updatedAt" = ${slot.now}
      WHERE "AiDailyUsage"."count" < ${slot.limit}
    RETURNING "count"`;
  return rows.length > 0;
}

/**
 * Reserves one paid call against the account and the product ceilings together:
 * either both counters move or neither does. Always account first, then product,
 * so two reservations can never wait on each other in a circle.
 */
export async function reserveAiCall(
  prisma: PrismaClient,
  input: {
    readonly feature: AiBudgetFeature;
    readonly accountId: string | null;
    readonly now: Date;
    readonly limits: DailyLimits;
  },
): Promise<Reservation> {
  const { feature, accountId, now, limits } = input;
  const account =
    accountId === null || limits.account === null
      ? null
      : { subject: `account:${accountId}`, limit: limits.account };
  if (limits.product <= 0) return { kind: 'limited', scope: 'product' };
  if (account !== null && account.limit <= 0) return { kind: 'limited', scope: 'account' };

  const slot = { feature, day: utcDay(now), now };
  try {
    return await prisma.$transaction(async (tx): Promise<Reservation> => {
      if (account !== null && !(await takeSlot(tx, { ...slot, ...account }))) {
        return { kind: 'limited', scope: 'account' };
      }
      const product = { subject: PRODUCT_SUBJECT, limit: limits.product };
      if (!(await takeSlot(tx, { ...slot, ...product }))) throw new ProductLimitReached();
      return { kind: 'reserved' };
    }, TRANSACTION_OPTIONS);
  } catch (error) {
    if (error instanceof ProductLimitReached) return { kind: 'limited', scope: 'product' };
    throw error;
  }
}

interface ProductSlot {
  readonly feature: AiBudgetFeature;
  readonly now: Date;
  readonly limit: number;
}

/**
 * The product-wide reservation of a feature that has no account ceiling, inside
 * a transaction of the caller's own, so the slot commits together with whatever
 * it pays for. False writes nothing; the caller decides what to roll back.
 */
export async function reserveProductCall(
  tx: Prisma.TransactionClient,
  slot: ProductSlot,
): Promise<boolean> {
  if (slot.limit <= 0) return false;
  const { feature, now, limit } = slot;
  return takeSlot(tx, { feature, subject: PRODUCT_SUBJECT, day: utcDay(now), limit, now });
}

/**
 * Whether today's product ceiling is already spent. A read, not a reservation:
 * it only spares work that would end in a refusal.
 */
export async function isProductLimitReached(
  prisma: PrismaClient,
  slot: ProductSlot,
): Promise<boolean> {
  if (slot.limit <= 0) return true;
  const row = await prisma.aiDailyUsage.findUnique({
    where: {
      feature_subject_day: {
        feature: slot.feature,
        subject: PRODUCT_SUBJECT,
        day: utcDay(slot.now),
      },
    },
    select: { count: true },
  });
  return row !== null && row.count >= slot.limit;
}

/** Deletes counters past the retention window. Days in ISO form sort as text. */
export async function purgeOldAiDailyUsage(prisma: PrismaClient, now: Date): Promise<number> {
  const oldestKeptDay = utcDay(new Date(now.getTime() - AI_DAILY_USAGE_RETENTION_DAYS * DAY_MS));
  const { count } = await prisma.aiDailyUsage.deleteMany({ where: { day: { lt: oldestKeptDay } } });
  return count;
}
