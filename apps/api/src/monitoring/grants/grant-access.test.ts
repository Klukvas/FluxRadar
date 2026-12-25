import { describe, expect, it } from 'vitest';

import { GRANT_SCAN_REQUEST_BOUND_MICRO_USD } from '../monthly/grant-capabilities.ts';
import {
  grantReadDenial,
  grantWorkDenial,
  isAccountBudgetSpent,
  type AccountBudgetRow,
  type GrantAccessInput,
} from './grant-access.ts';

const PERIOD_START = new Date('2027-01-10T12:00:00Z');
const PERIOD_END = new Date('2027-02-10T12:00:00Z');

function grant(overrides: Partial<GrantAccessInput> = {}): GrantAccessInput {
  return {
    status: 'granted',
    periodKey: 'sm-2027-01-10',
    budgetMicroUsd: 1_300_000n,
    committedMicroUsd: 0n,
    subscription: {
      status: 'active',
      tier: 'Pro',
      billingPeriod: 'month',
      currentPeriodStart: PERIOD_START,
      currentPeriodEnd: PERIOD_END,
      pastDueSince: null,
      siteLimit: 3,
      questionLimit: 100,
    },
    ...overrides,
  };
}

const during = new Date('2027-01-20T00:00:00Z');

describe('grant read access', () => {
  it('is open for every state except void', () => {
    expect(grantReadDenial(grant())).toBeNull();
    expect(grantReadDenial(grant({ status: 'exhausted' }))).toBeNull();
    expect(grantReadDenial(grant({ subscription: null }))).toBeNull();
    expect(grantReadDenial(grant({ status: 'void' }))).toBe('void');
  });
});

describe('grant work access', () => {
  it('is allowed in the grant month with budget left', () => {
    expect(grantWorkDenial(grant(), during)).toBeNull();
  });

  it('is denied for a void grant first', () => {
    expect(grantWorkDenial(grant({ status: 'void' }), during)).toBe('void');
  });

  it('is denied once the subscription has no access, or in grace', () => {
    const base = grant();
    const subscription = base.subscription!;
    expect(grantWorkDenial(grant({ subscription: null }), during)).toBe('inactive');
    expect(
      grantWorkDenial(grant({ subscription: { ...subscription, status: 'canceled' } }), during),
    ).toBe('inactive');
    expect(
      grantWorkDenial(
        grant({ subscription: { ...subscription, status: 'past_due', pastDueSince: during } }),
        new Date(during.getTime() + 1000),
      ),
    ).toBe('inactive');
    expect(grantWorkDenial(grant(), PERIOD_END)).toBe('inactive');
  });

  it('is denied for a grant of another service month', () => {
    expect(grantWorkDenial(grant({ periodKey: 'sm-2026-12-10' }), during)).toBe('wrong-period');
  });

  it('follows the service month of an annual period', () => {
    const annual = grant({
      periodKey: 'sm-2027-01-10',
      subscription: {
        ...grant().subscription!,
        billingPeriod: 'year',
        currentPeriodEnd: new Date('2028-01-10T12:00:00Z'),
      },
    });
    expect(grantWorkDenial(annual, new Date('2027-02-09T00:00:00Z'))).toBeNull();
    expect(grantWorkDenial(annual, new Date('2027-02-10T12:00:00Z'))).toBe('wrong-period');
  });

  it('is denied once the budget cannot cover one more request (98,000 micro-USD)', () => {
    expect(grantWorkDenial(grant({ committedMicroUsd: 1_202_000n }), during)).toBeNull();
    expect(grantWorkDenial(grant({ committedMicroUsd: 1_202_001n }), during)).toBe('budget-spent');
    expect(grantWorkDenial(grant({ committedMicroUsd: 1_300_000n }), during)).toBe('budget-spent');
    expect(grantWorkDenial(grant({ committedMicroUsd: 2_000_000n }), during)).toBe('budget-spent');
  });
});

describe('the 98,000 micro-USD threshold', () => {
  // Pinned by literals, not by the bound check: a grant with exactly one request's bound left
  // may start one more, and one micro-USD less may not.
  const grantWithLeft = (left: bigint) =>
    grant({ budgetMicroUsd: 500_000n, committedMicroUsd: 500_000n - left });

  it('is the dearest request one grant scan can make', () => {
    expect(GRANT_SCAN_REQUEST_BOUND_MICRO_USD).toBe(98_000);
  });

  it('calls the grant spent at 97,999 left and not spent at 98,000', () => {
    expect(grantWorkDenial(grantWithLeft(97_999n), during)).toBe('budget-spent');
    expect(grantWorkDenial(grantWithLeft(98_000n), during)).toBeNull();
    expect(grantWorkDenial(grantWithLeft(98_001n), during)).toBeNull();
  });

  it('calls a row spent at 97,999 left and not spent at 98,000', () => {
    expect(isAccountBudgetSpent(97_999n)).toBe(true);
    expect(isAccountBudgetSpent(98_000n)).toBe(false);
    expect(isAccountBudgetSpent(null)).toBe(false);
  });
});

describe('grant work access and the account row', () => {
  const budgetStart = PERIOD_START;
  const row = (overrides: Partial<AccountBudgetRow> = {}): AccountBudgetRow => ({
    billingPeriodStart: budgetStart,
    capMicroUsd: 3_900_000n,
    committedMicroUsd: 0n,
    boundViolationAt: null,
    ...overrides,
  });
  const withRows = (...rows: AccountBudgetRow[]) =>
    grant({
      billingPeriodStart: budgetStart,
      subscription: { ...grant().subscription!, budgets: rows },
    });

  it('is allowed while the row of the grant period has one more request left', () => {
    expect(grantWorkDenial(withRows(row()), during)).toBeNull();
    expect(
      grantWorkDenial(withRows(row({ committedMicroUsd: 3_900_000n - 98_000n })), during),
    ).toBeNull();
  });

  it('is denied when the row has less than 98,000 micro-USD left, however rich the grant is', () => {
    expect(
      grantWorkDenial(withRows(row({ committedMicroUsd: 3_900_000n - 97_999n })), during),
    ).toBe('budget-spent');
    expect(grantWorkDenial(withRows(row({ committedMicroUsd: 4_000_000n })), during)).toBe(
      'budget-spent',
    );
  });

  it('is denied as account-blocked when a bound violation holds the row, whatever it still holds', () => {
    expect(grantWorkDenial(withRows(row({ boundViolationAt: during })), during)).toBe(
      'account-blocked',
    );
  });

  it('reads a held row that is also short as budget-spent: the money is really missing', () => {
    const shortAndHeld = row({
      boundViolationAt: during,
      committedMicroUsd: 3_900_000n - 97_999n,
    });
    expect(grantWorkDenial(withRows(shortAndHeld), during)).toBe('budget-spent');
    // Exactly one more request fits: only the hold stops it.
    const holdOnly = row({ boundViolationAt: during, committedMicroUsd: 3_900_000n - 98_000n });
    expect(grantWorkDenial(withRows(holdOnly), during)).toBe('account-blocked');
  });

  it('answers wrong-period or inactive, not the hold, for a held row once the month is over', () => {
    const held = withRows(row({ boundViolationAt: during }));
    const nextMonth = { ...held, periodKey: 'sm-2026-12-10' };
    expect(grantWorkDenial(nextMonth, during)).toBe('wrong-period');
    expect(grantWorkDenial(held, PERIOD_END)).toBe('inactive');
  });

  it('is denied as budget-spent, not account-blocked, when the grant itself is also spent', () => {
    const rich = withRows(row({ boundViolationAt: during }));
    const spent = { ...rich, committedMicroUsd: 1_300_000n };
    expect(grantWorkDenial(spent, during)).toBe('budget-spent');
  });

  it('judges only the row of its own period', () => {
    const otherPeriod = row({
      billingPeriodStart: new Date('2026-12-10T12:00:00Z'),
      boundViolationAt: during,
    });
    expect(grantWorkDenial(withRows(otherPeriod, row()), during)).toBeNull();
  });

  it('does not judge the account when the rows were not loaded', () => {
    expect(grantWorkDenial(grant(), during)).toBeNull();
    expect(grantWorkDenial(grant({ billingPeriodStart: budgetStart }), during)).toBeNull();
  });

  it('counts the grant period as spent when the rows were loaded and hold none for it', () => {
    expect(grantWorkDenial(withRows(), during)).toBe('budget-spent');
    expect(
      grantWorkDenial(
        withRows(row({ billingPeriodStart: new Date('2026-12-10T12:00:00Z') })),
        during,
      ),
    ).toBe('budget-spent');
  });
});
