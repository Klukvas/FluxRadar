import { describe, expect, it } from 'vitest';

import { appendHistory, readItemState, snapshotAsOf, writeItemState } from './history.ts';
import { afterOf, baselineOf, impactOf, readBaseline, type ImpactObservation } from './impact.ts';

/** Four answered results of a week's run: `mentioned` of them name the brand. */
function week(
  periodKey: string,
  startedAt: string,
  mentioned: number,
  questionId = 'q1',
): ImpactObservation[] {
  return [0, 1, 2, 3].map((index) => ({
    periodKey,
    runStartedAt: new Date(startedAt),
    questionId,
    mentioned: index < mentioned,
  }));
}

const HEADLINE = { kind: 'headline' } as const;
// 2027-01-20 is a Wednesday of 2027-W03.
const DONE_AT = new Date('2027-01-20T10:00:00Z');

const BEFORE = [
  ...week('2026-W51', '2026-12-14T09:00:00Z', 0),
  ...week('2026-W52', '2026-12-21T09:00:00Z', 1),
  ...week('2026-W53', '2026-12-28T09:00:00Z', 1),
  ...week('2027-W01', '2027-01-04T09:00:00Z', 2),
  ...week('2027-W02', '2027-01-11T09:00:00Z', 2),
  ...week('2027-W03', '2027-01-18T09:00:00Z', 2),
];

describe('baseline', () => {
  it('is the 4 ISO weeks ending with the week of doneAt when that week already ran', () => {
    const baseline = baselineOf(BEFORE, DONE_AT, HEADLINE);
    expect(baseline.window).toEqual({ fromWeek: '2026-W53', toWeek: '2027-W03' });
    expect(baseline.answered).toBe(16);
    expect(baseline.share).toBe(0.4375);
  });

  it('ends the week before when the done week ran after doneAt, so nothing after the click is "before"', () => {
    const lateRun = [
      ...BEFORE.filter((row) => row.periodKey !== '2027-W03'),
      ...week('2027-W03', '2027-01-20T11:00:00Z', 4),
    ];
    const baseline = baselineOf(lateRun, DONE_AT, HEADLINE);
    expect(baseline.window?.toWeek).toBe('2027-W02');
    expect(baseline.answered).toBe(16);
    expect(baseline.share).toBe(0.375);
  });

  it('counts a week whose run started before doneAt even when it ran past it', () => {
    const rows = week('2027-W03', '2027-01-20T09:59:59Z', 4);
    expect(baselineOf(rows, DONE_AT, HEADLINE).answered).toBe(4);
  });

  it('has no share and no dates when nothing ran before doneAt', () => {
    const baseline = baselineOf([], DONE_AT, HEADLINE);
    expect(baseline).toMatchObject({ share: null, answered: 0, window: null });
  });

  it('reads only the question it is scoped to', () => {
    const rows = [
      ...week('2027-W02', '2027-01-11T09:00:00Z', 4, 'q1'),
      ...week('2027-W02', '2027-01-11T09:00:00Z', 0, 'q2'),
    ];
    const baseline = baselineOf(rows, DONE_AT, { kind: 'question', questionId: 'q2' });
    expect(baseline).toMatchObject({ scope: 'question', questionId: 'q2', share: 0, answered: 4 });
  });
});

describe('after', () => {
  it('never takes a week whose run started before doneAt', () => {
    const rows = [...BEFORE, ...week('2027-W04', '2027-01-25T09:00:00Z', 4)];
    // 2027-W03 started 01-18, before the click: one week after is not enough.
    expect(afterOf(rows, DONE_AT, HEADLINE)).toBeNull();
  });

  it('is null until two weeks started after doneAt, then says how many', () => {
    const one = [...BEFORE, ...week('2027-W04', '2027-01-25T09:00:00Z', 4)];
    expect(afterOf(one, DONE_AT, HEADLINE)).toBeNull();
    const two = [...one, ...week('2027-W05', '2027-02-01T09:00:00Z', 2)];
    expect(afterOf(two, DONE_AT, HEADLINE)).toEqual({
      share: 0.75,
      answered: 8,
      window: { fromWeek: '2027-W04', toWeek: '2027-W05' },
      weeks: 2,
    });
  });

  it('keeps the newest 4 weeks once more have passed', () => {
    const rows = ['2027-W04', '2027-W05', '2027-W06', '2027-W07', '2027-W08'].flatMap(
      (key, index) =>
        week(
          key,
          new Date(Date.UTC(2027, 0, 25 + index * 7, 9)).toISOString(),
          index === 0 ? 0 : 4,
        ),
    );
    const after = afterOf(rows, DONE_AT, HEADLINE);
    expect(after?.weeks).toBe(4);
    expect(after?.window).toEqual({ fromWeek: '2027-W05', toWeek: '2027-W08' });
    expect(after?.share).toBe(1);
  });

  it('puts the label in the view: baseline n and dates beside the after', () => {
    const baseline = baselineOf(BEFORE, DONE_AT, HEADLINE);
    const rows = [
      ...BEFORE,
      ...week('2027-W04', '2027-01-25T09:00:00Z', 4),
      ...week('2027-W05', '2027-02-01T09:00:00Z', 4),
    ];
    const view = impactOf(baseline, rows, DONE_AT);
    expect(view.scope).toBe('headline');
    expect(view.baseline.answered).toBe(16);
    expect(view.after).toMatchObject({ weeks: 2, answered: 8, share: 1 });
  });
});

describe('stored baseline', () => {
  it('survives a round trip and rejects what this code did not write', () => {
    const baseline = baselineOf(BEFORE, DONE_AT, HEADLINE);
    expect(readBaseline(JSON.parse(JSON.stringify(baseline)))).toEqual(baseline);
    expect(readBaseline({ version: 2 })).toBeNull();
    expect(readBaseline('nope')).toBeNull();
  });
});

describe('status history', () => {
  const state = {
    params: { citations: 3 },
    history: [{ status: 'open' as const, at: '2027-01-05T09:00:00.000Z' }],
  };

  it('appends without changing the state it was given', () => {
    const next = appendHistory(state, {
      status: 'done',
      at: '2027-01-10T09:00:00.000Z',
      reason: 'customer',
    });
    expect(state.history).toHaveLength(1);
    expect(next.history).toHaveLength(2);
  });

  it('rebuilds the status as of a date, from the entries at or before it', () => {
    const history = [
      { status: 'open' as const, at: '2027-01-05T09:00:00.000Z' },
      { status: 'done' as const, at: '2027-01-10T09:00:00.000Z' },
      { status: 'resolved' as const, at: '2027-01-14T09:00:00.000Z', evidenceRunId: 'run-1' },
      {
        status: 'open' as const,
        at: '2027-01-21T09:00:00.000Z',
        reason: 'source-returned' as const,
      },
    ];
    expect(snapshotAsOf(history, new Date('2027-01-04T00:00:00Z'))).toBeNull();
    expect(snapshotAsOf(history, new Date('2027-01-12T00:00:00Z'))).toMatchObject({
      status: 'done',
      doneAt: history[1]?.at,
    });
    expect(snapshotAsOf(history, new Date('2027-01-15T00:00:00Z'))).toMatchObject({
      status: 'resolved',
      resolvedAt: '2027-01-14T09:00:00.000Z',
      doneAt: history[1]?.at,
    });
    expect(snapshotAsOf(history, new Date('2027-02-01T00:00:00Z'))).toMatchObject({
      status: 'open',
      resolvedAt: null,
    });
  });

  it('marks a silent retirement so it is never shown as fixed', () => {
    const history = [
      { status: 'open' as const, at: '2027-01-05T09:00:00.000Z' },
      { status: 'resolved' as const, at: '2027-01-06T09:00:00.000Z', reason: 'retired' as const },
    ];
    expect(snapshotAsOf(history, new Date('2027-02-01T00:00:00Z'))?.isRetired).toBe(true);
  });

  it('keeps a damaged column from throwing', () => {
    expect(readItemState('not json')).toEqual({ params: {}, history: [] });
    expect(readItemState(writeItemState(state))).toEqual(state);
  });
});
