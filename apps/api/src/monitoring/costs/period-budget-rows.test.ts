import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import {
  budgetRemaining,
  budgetRowCapLeftMicroUsd,
  budgetRowLeftMicroUsd,
  isBudgetRowHeld,
  readBudgetStanding,
  type BudgetRowFigures,
} from './period-budget-rows.ts';

const violation = new Date('2027-01-15T09:00:00Z');
const start = new Date('2027-01-10T12:00:00Z');

function row(overrides: Partial<BudgetRowFigures> = {}): BudgetRowFigures {
  return {
    capMicroUsd: 3_900_000n,
    committedMicroUsd: 0n,
    boundViolationAt: null,
    ...overrides,
  };
}

/** The one query the readers make, answered from memory. */
function dbWith(found: BudgetRowFigures | null): Pick<PrismaClient, 'monitoringBudget'> {
  return {
    monitoringBudget: { findUnique: async () => found },
  } as unknown as Pick<PrismaClient, 'monitoringBudget'>;
}

describe('what a budget row can still spend', () => {
  it('is the cap for a row that is just opened', () => {
    expect(budgetRowLeftMicroUsd(row())).toBe(3_900_000n);
  });

  it('is the cap less what is committed', () => {
    expect(budgetRowLeftMicroUsd(row({ committedMicroUsd: 900_000n }))).toBe(3_000_000n);
  });

  it('is zero for an overshoot, never negative', () => {
    expect(budgetRowLeftMicroUsd(row({ committedMicroUsd: 3_900_000n }))).toBe(0n);
    expect(budgetRowLeftMicroUsd(row({ committedMicroUsd: 5_000_000n }))).toBe(0n);
  });

  it('is zero for a row a bound violation shut, whatever it still holds', () => {
    expect(budgetRowLeftMicroUsd(row({ boundViolationAt: violation }))).toBe(0n);
  });

  it('reads the cap alone, hold aside, for the reading of a held row that is also short', () => {
    expect(budgetRowCapLeftMicroUsd(row({ boundViolationAt: violation }))).toBe(3_900_000n);
    expect(
      budgetRowCapLeftMicroUsd(row({ boundViolationAt: violation, committedMicroUsd: 3_850_000n })),
    ).toBe(50_000n);
    expect(budgetRowCapLeftMicroUsd(row({ committedMicroUsd: 5_000_000n }))).toBe(0n);
  });
});

describe('a held row against a short one', () => {
  it('is held only by a bound violation', () => {
    expect(isBudgetRowHeld(row({ boundViolationAt: violation }))).toBe(true);
    expect(isBudgetRowHeld(row({ committedMicroUsd: 5_000_000n }))).toBe(false);
  });

  it('reads a held row as held with nothing left', async () => {
    const standing = await readBudgetStanding(
      dbWith(row({ boundViolationAt: violation })),
      'sub',
      start,
      'grant-scans',
    );
    // The hold zeroes what can be spent, and the cap alone still says the money was there.
    expect(standing).toEqual({ leftMicroUsd: 0n, capLeftMicroUsd: 3_900_000n, isHeld: true });
  });

  it('reads a short row as not held, with nothing left', async () => {
    const standing = await readBudgetStanding(
      dbWith(row({ committedMicroUsd: 4_000_000n })),
      'sub',
      start,
      'grant-scans',
    );
    expect(standing).toEqual({ leftMicroUsd: 0n, capLeftMicroUsd: 0n, isHeld: false });
  });

  it('reads an unopened period as no standing', async () => {
    expect(await readBudgetStanding(dbWith(null), 'sub', start, 'grant-scans')).toBeNull();
    expect(await budgetRemaining(dbWith(null), 'sub', start, 'grant-scans')).toBeNull();
  });

  it('keeps budgetRemaining on the same rule', async () => {
    const held = dbWith(row({ boundViolationAt: violation }));
    const open = dbWith(row({ committedMicroUsd: 900_000n }));
    expect(await budgetRemaining(held, 'sub', start, 'grant-scans')).toBe(0n);
    expect(await budgetRemaining(open, 'sub', start, 'grant-scans')).toBe(3_000_000n);
  });
});
