import { describe, expect, it } from 'vitest';

import { monitoringTiers } from '../config.ts';
import {
  currentServiceMonthSlice,
  generationBudgetFor,
  grantBudgetFor,
  previousServiceMonthSlice,
  serviceMonthSlices,
  weeklyRunsBudgetFor,
  weeklyRunsPerPeriod,
  type BillingPeriod,
} from './billing-periods.ts';

const d = (iso: string) => new Date(iso);
const period = (billingPeriod: 'month' | 'year', start: string, end: string): BillingPeriod => ({
  billingPeriod,
  start: d(start),
  end: d(end),
});

describe('weekly runs per billing period', () => {
  it('is ceil(days / 7): 5 for 31 days, 4 for 28, 53 for a year', () => {
    expect(
      weeklyRunsPerPeriod(period('month', '2027-01-10T12:00:00Z', '2027-02-10T12:00:00Z')),
    ).toBe(5);
    expect(
      weeklyRunsPerPeriod(period('month', '2027-02-01T00:00:00Z', '2027-03-01T00:00:00Z')),
    ).toBe(4);
    expect(
      weeklyRunsPerPeriod(period('year', '2027-03-15T00:00:00Z', '2028-03-15T00:00:00Z')),
    ).toBe(53);
    expect(
      weeklyRunsPerPeriod(period('year', '2027-01-01T00:00:00Z', '2028-01-01T00:00:00Z')),
    ).toBe(53);
  });

  it('prices the period at the tier run bound (COSTS section 7)', () => {
    const tiers = monitoringTiers();
    const monthly31 = period('month', '2027-01-10T12:00:00Z', '2027-02-10T12:00:00Z');
    expect(weeklyRunsBudgetFor(tiers, 'Monitor', monthly31)).toBe(5_400_000n);
    expect(weeklyRunsBudgetFor(tiers, 'Pro', monthly31)).toBe(10_750_000n);
    expect(weeklyRunsBudgetFor(tiers, 'Agency', monthly31)).toBe(21_450_000n);
    const yearly = period('year', '2027-03-15T00:00:00Z', '2028-03-15T00:00:00Z');
    expect(weeklyRunsBudgetFor(tiers, 'Monitor', yearly)).toBe(57_240_000n);
  });
});

describe('service months of a billing period', () => {
  it('has one slice for a monthly plan, covering the whole period', () => {
    const monthly = period('month', '2027-01-10T12:00:00Z', '2027-02-10T12:00:00Z');
    const slices = serviceMonthSlices(monthly);
    expect(slices).toHaveLength(1);
    expect(slices[0]).toMatchObject({ index: 0, key: 'sm-2027-01-10' });
    expect(slices[0]?.end.toISOString()).toBe('2027-02-10T12:00:00.000Z');
  });

  it('cuts an annual plan into twelve slices that tile the year, across a leap day', () => {
    const yearly = period('year', '2027-03-15T00:00:00Z', '2028-03-15T00:00:00Z');
    const slices = serviceMonthSlices(yearly);
    expect(slices).toHaveLength(12);
    expect(slices[11]?.start.toISOString()).toBe('2028-02-15T00:00:00.000Z');
    // The 29 February sits inside the last slice: 29 days long.
    expect((slices[11]!.end.getTime() - slices[11]!.start.getTime()) / 86_400_000).toBe(29);
    slices.slice(1).forEach((slice, index) => {
      expect(slice.start.toISOString()).toBe(slices[index]!.end.toISOString());
    });
  });

  it('clamps a 31st-of-the-month start to the shorter months', () => {
    const slices = serviceMonthSlices(
      period('year', '2027-01-31T00:00:00Z', '2028-01-31T00:00:00Z'),
    );
    expect(slices[1]?.start.toISOString()).toBe('2027-02-28T00:00:00.000Z');
    expect(slices[2]?.start.toISOString()).toBe('2027-03-31T00:00:00.000Z');
    const leap = serviceMonthSlices(period('year', '2028-01-31T00:00:00Z', '2029-01-31T00:00:00Z'));
    expect(leap[1]?.start.toISOString()).toBe('2028-02-29T00:00:00.000Z');
  });

  it('finds the current and the previous slice, and stays on the last during grace', () => {
    const yearly = period('year', '2027-03-15T00:00:00Z', '2028-03-15T00:00:00Z');
    const current = currentServiceMonthSlice(yearly, d('2027-06-20T00:00:00Z'));
    expect(current.index).toBe(3);
    expect(previousServiceMonthSlice(yearly, current)?.index).toBe(2);
    expect(previousServiceMonthSlice(yearly, serviceMonthSlices(yearly)[0]!)).toBeNull();
    expect(currentServiceMonthSlice(yearly, d('2028-03-20T00:00:00Z')).index).toBe(11);
  });
});

describe('site budgets beyond the tier limit', () => {
  it('prices extra Agency sites with the extra-site budgets', () => {
    const tiers = monitoringTiers();
    expect(grantBudgetFor(tiers, 'Agency', 9)).toBe(1_300_000);
    expect(grantBudgetFor(tiers, 'Agency', 10)).toBe(tiers.extraSite.grantScanBudgetMicroUsd);
    expect(grantBudgetFor(tiers, 'Monitor', 0)).toBe(1_200_000);
    expect(generationBudgetFor(tiers, 'Pro', 2)).toBe(70_000);
  });
});
