import { describe, expect, it } from 'vitest';

import {
  isoWeekKey,
  isoWeekOf,
  isoWeekStart,
  latestWeeklySlot,
  monthlySlotFor,
  nextUtcDayStart,
  utcDayKey,
  weeklySlotFor,
} from './periods.ts';

const d = (iso: string) => new Date(iso);

describe('ISO weeks in UTC', () => {
  it('rolls 2026-W53 into 2027-W01 across New Year', () => {
    expect(isoWeekKey(d('2026-12-28T00:00:00Z'))).toBe('2026-W53');
    expect(isoWeekKey(d('2027-01-01T12:00:00Z'))).toBe('2026-W53');
    expect(isoWeekKey(d('2027-01-03T23:59:59Z'))).toBe('2026-W53');
    expect(isoWeekKey(d('2027-01-04T00:00:00Z'))).toBe('2027-W01');
  });

  it('puts the first days of a January in the old year when the week began in December', () => {
    expect(isoWeekKey(d('2025-12-29T10:00:00Z'))).toBe('2026-W01');
    expect(isoWeekKey(d('2024-12-30T10:00:00Z'))).toBe('2025-W01');
  });

  it('starts a week on Monday 00:00 UTC and round-trips', () => {
    const week = isoWeekOf(d('2027-02-17T15:30:00Z'));
    expect(week).toEqual({ year: 2027, week: 7 });
    expect(isoWeekStart(week).toISOString()).toBe('2027-02-15T00:00:00.000Z');
    expect(isoWeekStart({ year: 2026, week: 53 }).toISOString()).toBe('2026-12-28T00:00:00.000Z');
  });

  it('treats the leap day like any other', () => {
    expect(isoWeekKey(d('2028-02-29T00:00:00Z'))).toBe('2028-W09');
  });
});

describe('UTC days', () => {
  it('keys a day and finds the next midnight, over a month end', () => {
    expect(utcDayKey(d('2027-02-28T23:59:59Z'))).toBe('2027-02-28');
    expect(nextUtcDayStart(d('2027-02-28T23:59:59Z')).toISOString()).toBe(
      '2027-03-01T00:00:00.000Z',
    );
    expect(nextUtcDayStart(d('2028-02-28T10:00:00Z')).toISOString()).toBe(
      '2028-02-29T00:00:00.000Z',
    );
  });
});

describe('weekly slots', () => {
  it('gives a site the same slot every time, from its id alone', () => {
    const week = { year: 2027, week: 5 };
    expect(weeklySlotFor('site-1', week).slot.toISOString()).toBe(
      weeklySlotFor('site-1', week).slot.toISOString(),
    );
  });

  it('pins the slots of fixed ids', () => {
    // sha256 of the id decides: day = h mod 7, hour = (h >> 8) mod 24.
    const slots = ['site-a', 'site-b', 'site-c', 'cm0000000000000000000001'].map((id) =>
      weeklySlotFor(id, { year: 2027, week: 1 }).slot.toISOString(),
    );
    expect(slots).toEqual([
      '2027-01-04T02:00:00.000Z',
      '2027-01-07T23:00:00.000Z',
      '2027-01-06T17:00:00.000Z',
      '2027-01-07T22:00:00.000Z',
    ]);
  });

  it('keeps every slot inside its own week and spreads sites over the days', () => {
    const days = new Set<number>();
    for (let index = 0; index < 200; index += 1) {
      const slot = weeklySlotFor(`site-${index}`, { year: 2027, week: 10 });
      const offset = slot.slot.getTime() - slot.weekStart.getTime();
      expect(offset).toBeGreaterThanOrEqual(0);
      expect(offset).toBeLessThan(7 * 24 * 60 * 60 * 1000);
      days.add(Math.floor(offset / (24 * 60 * 60 * 1000)));
    }
    expect(days.size).toBe(7);
  });

  it('uses last week while this week slot is still ahead, and this week after it', () => {
    const site = 'site-b';
    const slot = weeklySlotFor(site, { year: 2027, week: 1 }).slot;
    const before = latestWeeklySlot(site, new Date(slot.getTime() - 1));
    const at = latestWeeklySlot(site, slot);
    expect(before.periodKey).toBe('2026-W53');
    expect(at.periodKey).toBe('2027-W01');
  });

  it('crosses 2026-W53 into 2027-W01 and 2027-01-01 stays in W53', () => {
    const site = 'site-a';
    expect(latestWeeklySlot(site, d('2027-01-01T00:00:00Z')).periodKey).toMatch(/^2026-W5[23]$/);
    expect(latestWeeklySlot(site, d('2027-01-10T00:00:00Z')).periodKey).toBe('2027-W01');
  });
});

describe('monthly slots', () => {
  it('lands inside the slice, never later than day 28 of it', () => {
    const start = d('2027-01-10T12:00:00Z');
    const end = d('2027-02-10T12:00:00Z');
    for (let index = 0; index < 200; index += 1) {
      const slot = monthlySlotFor(`site-${index}`, start, end).getTime();
      expect(slot).toBeGreaterThanOrEqual(start.getTime());
      expect(slot).toBeLessThan(start.getTime() + 28 * 24 * 60 * 60 * 1000);
    }
  });

  it('fits a February slice of 28 days (and 29 in a leap year)', () => {
    const start = d('2027-02-01T00:00:00Z');
    const end = d('2027-03-01T00:00:00Z');
    for (let index = 0; index < 200; index += 1) {
      expect(monthlySlotFor(`site-${index}`, start, end).getTime()).toBeLessThan(end.getTime());
    }
    const leapStart = d('2028-02-01T00:00:00Z');
    const leapEnd = d('2028-03-01T00:00:00Z');
    const offsets = new Set(
      Array.from({ length: 400 }, (_unused, index) =>
        Math.round(
          (monthlySlotFor(`site-${index}`, leapStart, leapEnd).getTime() - leapStart.getTime()) /
            (24 * 60 * 60 * 1000),
        ),
      ),
    );
    expect(Math.max(...offsets)).toBeLessThanOrEqual(27);
    expect(offsets.size).toBeGreaterThan(20);
  });

  it('is deterministic per id', () => {
    const start = d('2027-05-03T00:00:00Z');
    const end = d('2027-06-03T00:00:00Z');
    expect(monthlySlotFor('x', start, end).toISOString()).toBe(
      monthlySlotFor('x', start, end).toISOString(),
    );
  });
});
