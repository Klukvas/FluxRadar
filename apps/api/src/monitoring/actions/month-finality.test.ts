import { describe, expect, it } from 'vitest';

import { snapshotAsOf } from './history.ts';
import { isMonthFinal, monthFinalAt } from './month-finality.ts';
import type { ActionHistoryEntry } from './top-actions.ts';

const MONTH_END = new Date('2027-01-31T23:59:59.999Z');

describe('month finality (D-C70)', () => {
  it('is final 7 days after the month ends, and not a moment before', () => {
    const finalAt = monthFinalAt(MONTH_END);
    expect(finalAt.toISOString()).toBe('2027-02-07T23:59:59.999Z');
    expect(isMonthFinal(MONTH_END, new Date(finalAt.getTime() - 1))).toBe(false);
    // an entry recorded at the final instant still counts, so the month is final just after it
    expect(isMonthFinal(MONTH_END, finalAt)).toBe(false);
    expect(isMonthFinal(MONTH_END, new Date(finalAt.getTime() + 1))).toBe(true);
    expect(isMonthFinal(MONTH_END, new Date('2027-01-15T00:00:00Z'))).toBe(false);
    expect(isMonthFinal(MONTH_END, new Date('2027-03-01T00:00:00Z'))).toBe(true);
  });
});

describe('snapshotAsOf with recordedUntil (D-C70)', () => {
  const open = (at: string, recordedAt?: string): ActionHistoryEntry => ({
    status: 'open',
    at,
    ...(recordedAt === undefined ? {} : { recordedAt }),
    params: { citations: 1 },
  });
  const resolved = (at: string, recordedAt?: string): ActionHistoryEntry => ({
    status: 'resolved',
    at,
    ...(recordedAt === undefined ? {} : { recordedAt }),
  });
  const recordedUntil = monthFinalAt(MONTH_END);

  it('counts an entry dated in the month and recorded within 7 days, drops one recorded later', () => {
    const history = [open('2027-01-10T00:00:00Z', '2027-01-10T00:00:00Z')];
    const counts = [...history, resolved('2027-01-30T12:00:00Z', '2027-02-05T09:00:00Z')];
    const late = [...history, resolved('2027-01-30T12:00:00Z', '2027-02-10T09:00:00Z')];
    expect(snapshotAsOf(counts, MONTH_END, { recordedUntil })?.status).toBe('resolved');
    expect(snapshotAsOf(late, MONTH_END, { recordedUntil })?.status).toBe('open');
    // without the limit the late entry would count
    expect(snapshotAsOf(late, MONTH_END)?.status).toBe('resolved');
  });

  it('counts an entry written before recordedAt existed as recorded at its own date', () => {
    const legacy = [open('2027-01-10T00:00:00Z'), resolved('2027-01-30T12:00:00Z')];
    expect(snapshotAsOf(legacy, MONTH_END, { recordedUntil })?.status).toBe('resolved');
  });

  it('reads the params stored with the last open entry', () => {
    const history: ActionHistoryEntry[] = [
      open('2027-01-10T00:00:00Z'),
      { ...open('2027-01-20T00:00:00Z'), params: { citations: 4 } },
    ];
    expect(snapshotAsOf(history, MONTH_END)?.openParams).toEqual({ citations: 4 });
    expect(
      snapshotAsOf([{ status: 'open', at: '2027-01-10T00:00:00Z' }], MONTH_END)?.openParams,
    ).toBeNull();
  });
});
