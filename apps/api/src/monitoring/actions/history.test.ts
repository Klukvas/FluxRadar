import { describe, expect, it } from 'vitest';

import {
  appendHistory,
  baselineForReopenEntry,
  MAX_HISTORY_ENTRIES,
  paramsForOpenEntry,
  snapshotAsOf,
  storedBaselines,
} from './history.ts';
import type { ActionHistoryEntry } from './top-actions.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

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

  it('tells the caller when the safety bound, and not age, cut entries', () => {
    const entries = Array.from({ length: MAX_HISTORY_ENTRIES + 3 }, (_, n) => ({
      status: n % 2 === 0 ? ('open' as const) : ('resolved' as const),
      at: hour(n),
    }));
    let calls = 0;
    let state = { params: {}, history: [] as readonly ActionHistoryEntry[] };
    for (const entry of entries) {
      state = appendHistory(state, entry, () => {
        calls += 1;
      });
    }
    expect(calls).toBeGreaterThan(0);

    let quietCalls = 0;
    const byAge = appendHistory(
      { params: {}, history: flaps(0, 10) },
      { status: 'open', at: day(900), recordedAt: day(900) },
      () => {
        quietCalls += 1;
      },
    );
    expect(byAge.history.length).toBeLessThan(11);
    expect(quietCalls).toBe(0);
  });

  describe('what a cut leaves behind (one entry kind at a time)', () => {
    const old: ActionHistoryEntry[] = [
      { status: 'open', at: day(0), recordedAt: day(0), params: { citations: 4 } },
      { status: 'dismissed', at: day(1), recordedAt: day(1), reason: 'customer' },
      { status: 'resolved', at: day(2), recordedAt: day(2) },
    ];
    const cut = (history: readonly ActionHistoryEntry[]) =>
      appendAll([{ status: 'open', at: day(600), recordedAt: day(600) }], history);

    it('keeps the entry that was last, so the status an old item was left in is read', () => {
      const history = cut(old);
      expect(history.map((entry) => entry.status)).toEqual(['open', 'resolved', 'open']);
      expect(snapshotAsOf(history, new Date(day(300)))?.status).toBe('resolved');
    });

    it('keeps the last open entry, so openSince and the params of the month are read', () => {
      const history = cut(old);
      const snapshot = snapshotAsOf(history, new Date(day(300)));
      expect(snapshot?.openSince).toBe(day(0));
      expect(snapshot?.openParams).toEqual({ citations: 4 });
    });

    it('keeps the last done entry and the last baseline, though later entries follow them', () => {
      const history = cut([
        { status: 'open', at: day(0), recordedAt: day(0) },
        { status: 'done', at: day(1), recordedAt: day(1), reason: 'customer' },
        { status: 'dismissed', at: day(2), recordedAt: day(2), baseline: { share: 0.2 } },
        { status: 'resolved', at: day(3), recordedAt: day(3) },
        { status: 'open', at: day(4), recordedAt: day(4) },
      ]);
      expect(snapshotAsOf(history, new Date(day(300)))?.doneAt).toBe(day(1));
      expect(storedBaselines(history)).toEqual([{ share: 0.2 }]);
    });

    it('keeps a done entry with its baseline when an open and a resolved entry after it are cut too', () => {
      const history = cut([
        { status: 'open', at: day(0), recordedAt: day(0), params: { citations: 4 } },
        { status: 'dismissed', at: day(1), recordedAt: day(1), reason: 'customer' },
        {
          status: 'done',
          at: day(2),
          recordedAt: day(2),
          reason: 'customer',
          baseline: { share: 0.4 },
        },
        { status: 'open', at: day(3), recordedAt: day(3), reason: 'source-returned' },
        { status: 'resolved', at: day(4), recordedAt: day(4) },
      ]);
      expect(history.map((entry) => entry.status)).toEqual(['done', 'open', 'resolved', 'open']);
      const snapshot = snapshotAsOf(history, new Date(day(300)), {
        recordedUntil: new Date(day(307)),
      });
      expect(snapshot).toMatchObject({
        status: 'resolved',
        doneAt: day(2),
        openSince: day(3),
        openParams: { citations: 4 },
      });
      expect(storedBaselines(history)).toEqual([{ share: 0.4 }]);
    });
  });

  it('cuts by when an entry became known: an old evidence date written recently is kept', () => {
    const history = appendAll(
      [{ status: 'open', at: day(599), recordedAt: day(600) }],
      [
        { status: 'open', at: day(0), recordedAt: day(0) },
        { status: 'dismissed', at: day(1), recordedAt: day(590), reason: 'customer' },
        { status: 'resolved', at: day(2), recordedAt: day(591) },
      ],
    );
    expect(history.map((entry) => entry.status)).toEqual(['open', 'dismissed', 'resolved', 'open']);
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

/** A small seeded generator, so a failing history can be replayed. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** A long history in write order: gaps of hours to days, some entries dated before they were written. */
function randomHistory(seed: number, count: number): ActionHistoryEntry[] {
  const random = seededRandom(seed);
  const statuses = ['open', 'open', 'done', 'dismissed', 'resolved'] as const;
  let recorded = Date.UTC(2026, 0, 1);
  return Array.from({ length: count }, (_, n) => {
    recorded += Math.floor((0.2 + random() * 3) * DAY_MS);
    const status = statuses[Math.floor(random() * statuses.length)] ?? 'open';
    const lag = random() < 0.3 ? Math.floor(random() * 20 * DAY_MS) : 0;
    return {
      status,
      at: new Date(recorded - lag).toISOString(),
      recordedAt: new Date(recorded).toISOString(),
      ...(status === 'open' && random() < 0.5 ? { params: { citations: n } } : {}),
      ...(random() < 0.15 ? { baseline: { share: n } } : {}),
    };
  });
}

/** The last instant of each calendar month that ends within a year before `now`, up to `now`. */
function monthEndsWithin(now: number): Date[] {
  const since = new Date(now - 365 * DAY_MS);
  const ends: Date[] = [];
  for (let month = since.getUTCMonth(); ; month += 1) {
    const end = Date.UTC(since.getUTCFullYear(), month + 1, 1) - 1;
    if (end > now) return ends;
    if (end >= since.getTime()) ends.push(new Date(end));
  }
}

describe('a trimmed history reads like the whole one', () => {
  it.each([1, 2, 3, 4, 5])(
    'every month end of the reportable year reads the same snapshot (seed %i)',
    (seed) => {
      const whole = randomHistory(seed, 600);
      const trimmed = appendAll(whole);
      expect(trimmed.length).toBeLessThan(whole.length);
      const now = Date.parse(whole[whole.length - 1]?.recordedAt ?? '');
      const ends = monthEndsWithin(now);
      expect(ends.length).toBeGreaterThanOrEqual(12);
      for (const end of ends) {
        const options = { recordedUntil: new Date(end.getTime() + 7 * DAY_MS) };
        expect(snapshotAsOf(trimmed, end, options)).toEqual(snapshotAsOf(whole, end, options));
      }
    },
  );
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

describe('baselineForReopenEntry', () => {
  const stored: ActionHistoryEntry = {
    status: 'open',
    at: day(0),
    baseline: { share: 0.2, answered: 8 },
  };

  it('stores the baseline when none was stored before, or when it differs from the newest one', () => {
    expect(baselineForReopenEntry([], { share: 0.2 })).toEqual({ baseline: { share: 0.2 } });
    expect(baselineForReopenEntry([stored], { share: 0.5, answered: 8 })).toEqual({
      baseline: { share: 0.5, answered: 8 },
    });
  });

  it('stores nothing when it equals the newest stored one, or when the item has none', () => {
    const history = [stored, { status: 'resolved' as const, at: day(1) }];
    expect(baselineForReopenEntry(history, { share: 0.2, answered: 8 })).toEqual({});
    expect(baselineForReopenEntry(history, undefined)).toEqual({});
  });

  it('compares with the newest baseline only, so a returning older value is stored again', () => {
    const history = [
      stored,
      { status: 'open' as const, at: day(1), baseline: { share: 0.6, answered: 8 } },
    ];
    expect(baselineForReopenEntry(history, { share: 0.2, answered: 8 })).toEqual({
      baseline: { share: 0.2, answered: 8 },
    });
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
