import { describe, expect, it } from 'vitest';

import {
  addUtcMonths,
  currentServiceMonthKey,
  nextServiceMonthStart,
  serviceMonthIndex,
  serviceMonthKey,
} from './service-month.ts';

const d = (iso: string) => new Date(iso);

describe('addUtcMonths', () => {
  it('clamps to the last day of a shorter month', () => {
    expect(addUtcMonths(d('2027-01-31T10:00:00Z'), 1).toISOString()).toBe(
      '2027-02-28T10:00:00.000Z',
    );
    expect(addUtcMonths(d('2028-01-31T10:00:00Z'), 1).toISOString()).toBe(
      '2028-02-29T10:00:00.000Z',
    );
  });

  it('rolls over the year', () => {
    expect(addUtcMonths(d('2027-11-15T00:00:00Z'), 3).toISOString()).toBe(
      '2028-02-15T00:00:00.000Z',
    );
  });
});

describe('serviceMonthIndex', () => {
  const start = d('2027-01-31T08:00:00Z');

  it('is always 0 for a monthly period', () => {
    expect(serviceMonthIndex('month', start, d('2027-02-20T00:00:00Z'))).toBe(0);
  });

  it('counts slices of an annual period from the period start, with clamping', () => {
    expect(serviceMonthIndex('year', start, d('2027-02-27T23:59:59Z'))).toBe(0);
    expect(serviceMonthIndex('year', start, d('2027-02-28T08:00:00Z'))).toBe(1);
    expect(serviceMonthIndex('year', start, d('2027-12-30T00:00:00Z'))).toBe(10);
  });

  it('never goes below 0 or above 11', () => {
    expect(serviceMonthIndex('year', start, d('2026-12-01T00:00:00Z'))).toBe(0);
    expect(serviceMonthIndex('year', start, d('2030-01-01T00:00:00Z'))).toBe(11);
  });
});

describe('service month keys', () => {
  it('are the slice start date, stable across the whole slice', () => {
    const start = d('2027-03-05T09:00:00Z');
    expect(serviceMonthKey(start, 0)).toBe('sm-2027-03-05');
    expect(serviceMonthKey(start, 2)).toBe('sm-2027-05-05');
    expect(currentServiceMonthKey('year', start, d('2027-05-04T00:00:00Z'))).toBe('sm-2027-04-05');
    expect(currentServiceMonthKey('year', start, d('2027-05-05T09:00:00Z'))).toBe('sm-2027-05-05');
  });
});

describe('nextServiceMonthStart (D-C17)', () => {
  const start = d('2027-01-15T08:00:00Z');

  it('is the end of the period for a monthly subscription, even on its last day', () => {
    const end = d('2027-02-15T08:00:00Z');
    expect(nextServiceMonthStart('month', start, end, d('2027-02-14T08:00:00Z'))).toEqual(end);
  });

  it('is the next slice start inside an annual period', () => {
    const end = d('2028-01-15T08:00:00Z');
    expect(nextServiceMonthStart('year', start, end, d('2027-03-20T00:00:00Z')).toISOString()).toBe(
      '2027-04-15T08:00:00.000Z',
    );
  });

  it('moves to the following slice exactly on a slice boundary', () => {
    const end = d('2028-01-15T08:00:00Z');
    expect(nextServiceMonthStart('year', start, end, d('2027-04-15T08:00:00Z')).toISOString()).toBe(
      '2027-05-15T08:00:00.000Z',
    );
  });

  it('is the end of the period in the last slice of an annual period', () => {
    const end = d('2028-01-15T08:00:00Z');
    expect(nextServiceMonthStart('year', start, end, d('2027-12-20T00:00:00Z'))).toEqual(end);
  });
});
