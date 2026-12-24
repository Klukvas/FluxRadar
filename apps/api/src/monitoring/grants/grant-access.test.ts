import { describe, expect, it } from 'vitest';

import { grantReadDenial, grantWorkDenial, type GrantAccessInput } from './grant-access.ts';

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
