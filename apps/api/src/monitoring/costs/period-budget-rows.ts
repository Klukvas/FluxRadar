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

/** The columns of a budget row that say how much it can still spend. */
export interface BudgetRowFigures {
  readonly capMicroUsd: bigint;
  readonly committedMicroUsd: bigint;
  readonly boundViolationAt: Date | null;
}

/**
 * What the row's cap still holds, whether or not a bound violation shut the row: the figure
 * that tells a row that is really short from one that is merely held for review.
 */
export function budgetRowCapLeftMicroUsd(
  row: Pick<BudgetRowFigures, 'capMicroUsd' | 'committedMicroUsd'>,
): bigint {
  const left = row.capMicroUsd - row.committedMicroUsd;
  return left > 0n ? left : 0n;
}

/**
 * The one rule for what a budget row can still spend: nothing once a bound violation shut it,
 * otherwise its cap less what is committed, never below zero. Every reader of "what is left"
 * (the scheduler, the monthly handler, a grant's retry check) goes through here.
 */
export function budgetRowLeftMicroUsd(row: BudgetRowFigures): bigint {
  return row.boundViolationAt !== null ? 0n : budgetRowCapLeftMicroUsd(row);
}

/** A row shut by a bound violation (held for the owner's review), as opposed to one that is just short. */
export function isBudgetRowHeld(row: Pick<BudgetRowFigures, 'boundViolationAt'>): boolean {
  return row.boundViolationAt !== null;
}

/** What is left of a period's budget, and whether it is left at nothing because the row is held. */
export interface PeriodBudgetStanding {
  readonly leftMicroUsd: bigint;
  /** The cap less what is committed, ignoring a hold: what the row holds if it is released. */
  readonly capLeftMicroUsd: bigint;
  readonly isHeld: boolean;
}

/** The standing of a period's row; null when the period has no row of this kind. */
export async function readBudgetStanding(
  db: Pick<PrismaClient, 'monitoringBudget'>,
  subscriptionId: string,
  billingPeriodStart: Date,
  kind: AccountBudgetKind,
): Promise<PeriodBudgetStanding | null> {
  const row = await db.monitoringBudget.findUnique({
    where: { subscriptionId_billingPeriodStart_kind: { subscriptionId, billingPeriodStart, kind } },
    select: { capMicroUsd: true, committedMicroUsd: true, boundViolationAt: true },
  });
  if (row === null) return null;
  return {
    leftMicroUsd: budgetRowLeftMicroUsd(row),
    capLeftMicroUsd: budgetRowCapLeftMicroUsd(row),
    isHeld: isBudgetRowHeld(row),
  };
}

export async function budgetRemaining(
  db: Pick<PrismaClient, 'monitoringBudget'>,
  subscriptionId: string,
  billingPeriodStart: Date,
  kind: AccountBudgetKind,
): Promise<bigint | null> {
  const standing = await readBudgetStanding(db, subscriptionId, billingPeriodStart, kind);
  return standing === null ? null : standing.leftMicroUsd;
}
