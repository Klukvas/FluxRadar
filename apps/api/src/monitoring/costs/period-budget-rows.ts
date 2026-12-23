// The rows of one billing period's budgets: opening them, adding to their caps and
// reading what is left. Kept apart from the ledger so the scheduler (which opens
// the money) and the ledger (which spends it) can both use them without importing
// each other.

import type { PrismaClient } from '@prisma/client';
import type { SpendScopeKind } from '@fluxradar/ai';

export type AccountBudgetKind = Exclude<SpendScopeKind, 'snapshot'>;
export const ACCOUNT_BUDGET_KINDS: readonly AccountBudgetKind[] = [
  'weekly-runs',
  'monthly-runs',
  'grant-scans',
  'generation',
];

export interface PeriodBudgetKey {
  readonly accountId: string;
  readonly subscriptionId: string;
  readonly billingPeriodStart: Date;
}

/**
 * Opens a budget row with `capMicroUsd`; an existing row is left exactly as it is.
 * True when this call created the row. It never raises on a race: two schedulers
 * (or a scheduler and the ledger) opening the same row both succeed, one creates.
 */
export async function ensureBudget(
  db: Pick<PrismaClient, 'monitoringBudget'>,
  key: PeriodBudgetKey,
  kind: AccountBudgetKind,
  capMicroUsd: bigint,
): Promise<boolean> {
  const { count } = await db.monitoringBudget.createMany({
    data: [{ ...key, kind, capMicroUsd }],
    skipDuplicates: true,
  });
  return count === 1;
}

/** Adds to a cap: the allowance of one service month, applied when its first row is created. */
export async function addToBudgetCap(
  db: Pick<PrismaClient, 'monitoringBudget'>,
  key: PeriodBudgetKey,
  kind: AccountBudgetKind,
  addMicroUsd: bigint,
): Promise<void> {
  await db.monitoringBudget.updateMany({
    where: {
      subscriptionId: key.subscriptionId,
      billingPeriodStart: key.billingPeriodStart,
      kind,
    },
    data: { capMicroUsd: { increment: addMicroUsd } },
  });
}

export async function budgetRemaining(
  db: Pick<PrismaClient, 'monitoringBudget'>,
  subscriptionId: string,
  billingPeriodStart: Date,
  kind: AccountBudgetKind,
): Promise<bigint | null> {
  const row = await db.monitoringBudget.findUnique({
    where: { subscriptionId_billingPeriodStart_kind: { subscriptionId, billingPeriodStart, kind } },
    select: { capMicroUsd: true, committedMicroUsd: true, boundViolationAt: true },
  });
  if (row === null) return null;
  if (row.boundViolationAt !== null) return 0n;
  const left = row.capMicroUsd - row.committedMicroUsd;
  return left > 0n ? left : 0n;
}
