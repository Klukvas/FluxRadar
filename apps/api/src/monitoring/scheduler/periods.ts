// Calendar arithmetic of the scheduler: ISO weeks in UTC and the deterministic
// slot a site runs at inside a week or a service month.
//
// Everything is pure and takes the time as an argument. A site's slot comes from
// its id alone, so a restart, a second process or a QA replay computes the same
// moment, and a thousand sites do not all fire at midnight on Monday.

import { createHash } from 'node:crypto';

export const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const HOUR_MS = 60 * 60 * 1000;
/** A monthly slot never lands beyond day 28 of its slice, whatever the slice length. */
const MAX_MONTHLY_SLOT_DAYS = 28;

export interface IsoWeek {
  readonly year: number;
  readonly week: number;
}

function utcMidnight(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Days since Monday, 0..6. */
function mondayBasedWeekday(timestamp: number): number {
  return (new Date(timestamp).getUTCDay() + 6) % 7;
}

/** Monday 00:00 UTC of ISO week 1 of `isoYear` (the week holding 4 January). */
function firstIsoWeekStart(isoYear: number): number {
  const januaryFourth = Date.UTC(isoYear, 0, 4);
  return januaryFourth - mondayBasedWeekday(januaryFourth) * DAY_MS;
}

/** The ISO week a moment falls in, in UTC: 2027-01-01 is 2026-W53, 2027-01-04 is 2027-W01. */
export function isoWeekOf(date: Date): IsoWeek {
  const midnight = utcMidnight(date);
  const monday = midnight - mondayBasedWeekday(midnight) * DAY_MS;
  // The Thursday of a week decides which ISO year the week belongs to.
  const isoYear = new Date(monday + 3 * DAY_MS).getUTCFullYear();
  const week = Math.round((monday - firstIsoWeekStart(isoYear)) / WEEK_MS) + 1;
  return { year: isoYear, week };
}

export function isoWeekKey(date: Date): string {
  const { year, week } = isoWeekOf(date);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Monday 00:00 UTC of the week. */
export function isoWeekStart({ year, week }: IsoWeek): Date {
  return new Date(firstIsoWeekStart(year) + (week - 1) * WEEK_MS);
}

export function isoWeekStartOf(date: Date): Date {
  return isoWeekStart(isoWeekOf(date));
}

/** The 24 hours of the UTC day, as the key of a per-day budget row: `2027-01-04`. */
export function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** 00:00 UTC of the next day: where a job that hit the service cap waits. */
export function nextUtcDayStart(date: Date): Date {
  return new Date(utcMidnight(date) + DAY_MS);
}

/** The sha256 of a site id as one big number, the only source of slot offsets. */
function siteHash(monitoredSiteId: string): bigint {
  return BigInt(`0x${createHash('sha256').update(monitoredSiteId).digest('hex')}`);
}

export interface WeeklySlot {
  readonly periodKey: string;
  readonly weekStart: Date;
  readonly slot: Date;
}

/** week start + (h mod 7) days + ((h >> 8) mod 24) hours. */
export function weeklySlotFor(monitoredSiteId: string, week: IsoWeek): WeeklySlot {
  const hash = siteHash(monitoredSiteId);
  const weekStart = isoWeekStart(week);
  const days = Number(hash % 7n);
  const hours = Number((hash >> 8n) % 24n);
  return {
    periodKey: `${week.year}-W${String(week.week).padStart(2, '0')}`,
    weekStart,
    slot: new Date(weekStart.getTime() + days * DAY_MS + hours * HOUR_MS),
  };
}

/**
 * The newest week whose slot has been reached. Before this week's slot that is
 * last week's, which is also the only week a restart after downtime catches up:
 * older missed weeks are never created.
 */
export function latestWeeklySlot(monitoredSiteId: string, now: Date): WeeklySlot {
  const current = weeklySlotFor(monitoredSiteId, isoWeekOf(now));
  if (current.slot.getTime() <= now.getTime()) return current;
  const previousWeek = isoWeekOf(new Date(current.weekStart.getTime() - DAY_MS));
  return weeklySlotFor(monitoredSiteId, previousWeek);
}

/** Whole days of a slice, at least one: a slice is never shorter than the clock can show. */
function sliceDays(start: Date, end: Date): number {
  return Math.max(1, Math.floor((end.getTime() - start.getTime()) / DAY_MS));
}

/** Slice start + (h mod min(28, slice length in days)) days. */
export function monthlySlotFor(monitoredSiteId: string, sliceStart: Date, sliceEnd: Date): Date {
  const spread = BigInt(Math.min(MAX_MONTHLY_SLOT_DAYS, sliceDays(sliceStart, sliceEnd)));
  const days = Number(siteHash(monitoredSiteId) % spread);
  return new Date(sliceStart.getTime() + days * DAY_MS);
}
