import { describe, expect, it } from 'vitest';

import {
  appendHistory,
  MAX_HISTORY_ENTRIES,
  paramsForOpenEntry,
  snapshotAsOf,
  storedBaselines,
} from './history.ts';
import type { ActionHistoryEntry } from './top-actions.ts';

const day = (n: number): string => new Date(Date.UTC(2027, 0, 1 + n)).toISOString();

const hour = (n: number): string => new Date(Date.UTC(2027, 0, 1, n)).toISOString();

function appendAll(
  entries: readonly ActionHistoryEntry[],
  initial: readonly ActionHistoryEntry[] = [],
): readonly ActionHistoryEntry[] {
  let state = { params: {}, history: initial };
  for (const entry of entries) state = appendHistory(state, entry);
  return state.history;
}

/** `open`, `resolved`, `open`, ... one a day from day `from`, each stamped as recorded when it happened. */
function flaps(from: number, count: number): ActionHistoryEntry[] {
  return Array.from({ length: count }, (_, n) => ({
    status: n % 2 === 0 ? ('open' as const) : ('resolved' as const),
    at: day(from + n),
    recordedAt: day(from + n),
  }));
}

describe('appendHistory', () => {
  it('trims by age, not by count: a year of flapping keeps every entry, and the argument is left alone', () => {
    const history = appendAll(flaps(0, MAX_HISTORY_ENTRIES / 4));
    expect(history).toHaveLength(MAX_HISTORY_ENTRIES / 4);
    const state = { params: {}, history };
    appendHistory(state, { status: 'open', at: day(999), recordedAt: day(999) });
    expect(state.history).toBe(history);
  });

  it('keeps the newest entries when a pathological item passes the safety bound', () => {
    const entries = Array.from({ length: MAX_HISTORY_ENTRIES + 5 }, (_, n) => ({
      status: n % 2 === 0 ? ('open' as const) : ('resolved' as const),
      at: hour(n),
    }));
    const history = appendAll(entries);
    expect(history.length).toBeLessThanOrEqual(MAX_HISTORY_ENTRIES + 4);
    expect(history.length).toBeGreaterThanOrEqual(MAX_HISTORY_ENTRIES);
    expect(history.at(-1)?.at).toBe(hour(MAX_HISTORY_ENTRIES + 4));
    expect(history[history.length - MAX_HISTORY_ENTRIES + 1]?.at).toBe(hour(6));
  });

  it('a past month still ranks from its snapshot when more than 200 entries were written and only the first carries params', () => {
    const first: ActionHistoryEntry = {
      status: 'open',
      at: day(0),
      recordedAt: day(0),
      params: { daysLeft: 10 },
    };
    // 232 entries over the next 230 days, then one a year and more after the first.
    const history = appendAll(
      [...flaps(2, 230), { status: 'open', at: day(500), recordedAt: day(500) }],
      [first, { status: 'resolved', at: day(1), recordedAt: day(1) }],
    );
    expect(history.length).toBeLessThan(MAX_HISTORY_ENTRIES);
    // day(0) to day(127) are older than a year and a week at day 500: that part was cut.
    expect(history.some((entry) => entry.at === day(0))).toBe(false);
    const past = snapshotAsOf(history, new Date(day(200)), { recordedUntil: new Date(day(207)) });
    expect(past?.openParams).toEqual({ daysLeft: 10 });
  });

  it('hands the params of cut entries to the first open entry kept, so a recent month never falls back to current params', () => {
    const history = appendAll(
      [{ status: 'resolved', at: day(400), recordedAt: day(400) }, ...flaps(401, 3)],
      [
        { status: 'open', at: day(0), recordedAt: day(0), params: { citations: 4 } },
        { status: 'open', at: day(5), recordedAt: day(5) },
      ],
    );
    // The first two entries are older than a year and a week at day 403 and were cut.
    expect(history.some((entry) => entry.at === day(0))).toBe(false);
    const snapshot = snapshotAsOf(history, new Date(day(410)));
    expect(snapshot?.openParams).toEqual({ citations: 4 });
    expect(snapshot?.status).toBe('open');
  });

  it('keeps a done baseline inside a month that is still reportable, past the old 200-entry cap', () => {
    const done: ActionHistoryEntry = {
      status: 'done',
      at: day(1),
      recordedAt: day(1),
      reason: 'customer',
      baseline: { citations: 3 },
    };
    const history = appendAll(flaps(2, 220), [
      { status: 'open', at: day(0), recordedAt: day(0), params: { citations: 3 } },
      done,
    ]);
    expect(history.length).toBeGreaterThan(200);
    expect(storedBaselines(history)).toEqual([{ citations: 3 }]);
    expect(snapshotAsOf(history, new Date(day(1)))?.doneAt).toBe(day(1));
  });

  it('still reads the status an old item was left in, from the entry carried over the cut', () => {
    const history = appendAll(
      [{ status: 'done', at: day(600), recordedAt: day(600), reason: 'customer' }],
      [{ status: 'open', at: day(0), recordedAt: day(0), params: { daysLeft: 3 } }],
    );
    expect(history.map((entry) => entry.status)).toEqual(['open', 'done']);
    expect(snapshotAsOf(history, new Date(day(300)))).toMatchObject({
      status: 'open',
      openParams: { daysLeft: 3 },
    });
  });
});

describe('paramsForOpenEntry', () => {
  const stored: ActionHistoryEntry = { status: 'open', at: day(0), params: { daysLeft: 10 } };

  it('stores the params when none were stored before, or when they differ', () => {
    expect(paramsForOpenEntry([], { daysLeft: 10 })).toEqual({ params: { daysLeft: 10 } });
    expect(paramsForOpenEntry([stored], { daysLeft: 7 })).toEqual({ params: { daysLeft: 7 } });
    expect(paramsForOpenEntry([stored], { daysLeft: 10, extra: 'x' })).toEqual({
      params: { daysLeft: 10, extra: 'x' },
    });
  });

  it('stores nothing when they equal the last stored ones, even past entries without params', () => {
    const history = [stored, { status: 'resolved' as const, at: day(1) }];
    expect(paramsForOpenEntry(history, { daysLeft: 10 })).toEqual({});
  });
});

describe('snapshotAsOf lastChangeAt', () => {
  it('is the latest of the evidence date and the day it was written', () => {
    const snapshot = snapshotAsOf(
      [
        { status: 'open', at: day(0), recordedAt: day(0) },
        { status: 'open', at: day(2), recordedAt: day(12) },
      ],
      new Date(day(20)),
    );
    expect(snapshot?.lastChangeAt).toBe(day(12));
  });

  it('counts an entry without recordedAt at its evidence date', () => {
    expect(snapshotAsOf([{ status: 'open', at: day(3) }], new Date(day(20)))?.lastChangeAt).toBe(
      day(3),
    );
  });
});
