import { describe, expect, it } from 'vitest';

import { appendHistory, MAX_HISTORY_ENTRIES, paramsForOpenEntry, snapshotAsOf } from './history.ts';
import type { ActionHistoryEntry } from './top-actions.ts';

const day = (n: number): string => new Date(Date.UTC(2027, 0, 1 + n)).toISOString();

describe('appendHistory', () => {
  it('keeps the newest entries when a flapping item grows past the cap, and leaves its argument alone', () => {
    let state = { params: {}, history: [] as readonly ActionHistoryEntry[] };
    for (let n = 0; n < MAX_HISTORY_ENTRIES + 5; n += 1) {
      state = appendHistory(state, { status: n % 2 === 0 ? 'open' : 'resolved', at: day(n) });
    }
    expect(state.history).toHaveLength(MAX_HISTORY_ENTRIES);
    expect(state.history[0]?.at).toBe(day(5));
    expect(state.history.at(-1)?.at).toBe(day(MAX_HISTORY_ENTRIES + 4));
    const before = state.history;
    appendHistory(state, { status: 'open', at: day(999) });
    expect(state.history).toBe(before);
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
