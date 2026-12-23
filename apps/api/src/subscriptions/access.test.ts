import { describe, expect, it } from 'vitest';

import {
  allowsMonthlyWork,
  hasMonitoringAccess,
  monitoringAccess,
  type AccessSubscription,
} from './access.ts';

const DAY = 24 * 60 * 60 * 1000;
const OPTIONS = { graceDays: 7 };
const PERIOD_START = new Date('2027-01-10T12:00:00Z');
const PERIOD_END = new Date('2027-02-10T12:00:00Z');

function subscription(overrides: Partial<AccessSubscription> = {}): AccessSubscription {
  return {
    status: 'active',
    tier: 'Pro',
    currentPeriodStart: PERIOD_START,
    currentPeriodEnd: PERIOD_END,
    pastDueSince: null,
    siteLimit: 3,
    questionLimit: 100,
    ...overrides,
  };
}

const at = (iso: string) => new Date(iso);

describe('monitoringAccess', () => {
  it('has no access without a subscription', () => {
    expect(monitoringAccess(null, PERIOD_START, OPTIONS)).toEqual({
      state: 'none',
      reason: 'no-subscription',
    });
  });

  it.each([
    ['active', '2027-01-10T12:00:00Z', 'active'],
    ['active', '2027-02-10T11:59:59.999Z', 'active'],
    ['active', '2027-02-10T12:00:00Z', 'none'],
    ['active', '2027-03-01T00:00:00Z', 'none'],
    ['scheduled_cancel', '2027-02-10T11:59:59.999Z', 'active'],
    ['scheduled_cancel', '2027-02-10T12:00:00Z', 'none'],
  ])('%s at %s is %s', (status, now, expected) => {
    expect(monitoringAccess(subscription({ status }), at(now), OPTIONS).state).toBe(expected);
  });

  it('keeps a cancelled-at-period-end subscription fully active until the end of the period', () => {
    const result = monitoringAccess(
      subscription({ status: 'scheduled_cancel' }),
      at('2027-02-01T00:00:00Z'),
      OPTIONS,
    );
    expect(result).toMatchObject({
      state: 'active',
      tier: 'Pro',
      siteLimit: 3,
      accessEndsAt: PERIOD_END,
    });
  });

  it('reports why a period ended', () => {
    expect(monitoringAccess(subscription(), at('2027-02-10T12:00:00Z'), OPTIONS)).toEqual({
      state: 'none',
      reason: 'period-ended',
    });
  });

  describe('grace after a failed payment', () => {
    const since = at('2027-02-10T12:00:00Z');
    const pastDue = subscription({ status: 'past_due', pastDueSince: since });

    it('is grace until exactly graceDays after the first failure', () => {
      const justBefore = new Date(since.getTime() + 7 * DAY - 1);
      expect(monitoringAccess(pastDue, justBefore, OPTIONS)).toMatchObject({
        state: 'grace',
        accessEndsAt: new Date(since.getTime() + 7 * DAY),
      });
      expect(monitoringAccess(pastDue, new Date(since.getTime() + 7 * DAY), OPTIONS)).toEqual({
        state: 'none',
        reason: 'unpaid',
      });
    });

    it('starts the window at the period end when the failure time is unknown', () => {
      const unknown = subscription({ status: 'past_due', pastDueSince: null });
      expect(
        monitoringAccess(unknown, new Date(PERIOD_END.getTime() + 6 * DAY), OPTIONS).state,
      ).toBe('grace');
      expect(
        monitoringAccess(unknown, new Date(PERIOD_END.getTime() + 7 * DAY), OPTIONS).state,
      ).toBe('none');
    });

    it('has no grace at all when the window is zero days', () => {
      expect(monitoringAccess(pastDue, since, { graceDays: 0 }).state).toBe('none');
    });

    it('defers monthly work in grace but not weekly access', () => {
      const grace = monitoringAccess(pastDue, new Date(since.getTime() + DAY), OPTIONS);
      expect(hasMonitoringAccess(grace)).toBe(true);
      expect(allowsMonthlyWork(grace)).toBe(false);
      const active = monitoringAccess(subscription(), at('2027-01-20T00:00:00Z'), OPTIONS);
      expect(allowsMonthlyWork(active)).toBe(true);
    });
  });

  it.each([
    ['incomplete', 'not-started'],
    ['canceled', 'canceled'],
    ['paused', 'paused'],
  ])('%s has no access (%s)', (status, reason) => {
    expect(monitoringAccess(subscription({ status }), at('2027-01-20T00:00:00Z'), OPTIONS)).toEqual(
      {
        state: 'none',
        reason,
      },
    );
  });

  it('treats an unknown status as no subscription rather than granting access', () => {
    expect(
      monitoringAccess(
        subscription({ status: 'something-new' }),
        at('2027-01-20T00:00:00Z'),
        OPTIONS,
      ).state,
    ).toBe('none');
  });

  it('reads the limits from the subscription row, not from the tier name', () => {
    const result = monitoringAccess(
      subscription({ siteLimit: 4, questionLimit: 130 }),
      at('2027-01-20T00:00:00Z'),
      OPTIONS,
    );
    expect(result).toMatchObject({ siteLimit: 4, questionLimit: 130 });
  });
});
