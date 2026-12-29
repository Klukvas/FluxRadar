import { describe, expect, it } from 'vitest';

import { buildTrend, missingWeeksOf, trendSpan } from './trend.ts';
import { rollingWeekKeys, type SettledResult } from './visibility-metrics.ts';

let counter = 0;
function weekly(
  periodKey: string,
  mentioned: boolean,
  engine: SettledResult['engine'] = 'chatgpt',
) {
  counter += 1;
  return {
    questionId: `q${counter}`,
    engine,
    cadence: 'weekly',
    periodKey,
    mentioned,
    position: null,
    confirmation: 'single',
    answerStatus: 'ok',
    competitors: [],
    citations: [],
    sourceDomains: [],
  } satisfies SettledResult;
}

/** `answers` results in a week, `mentioned` of them mentioning the brand. */
function week(periodKey: string, mentioned: number, answers: number): SettledResult[] {
  return Array.from({ length: answers }, (_, index) => weekly(periodKey, index < mentioned));
}

const WEEKS = ['2026-W51', '2026-W52', '2026-W53', '2027-W01', '2027-W02', '2027-W03'];

describe('trendSpan', () => {
  it('runs from the first finished week to the newest due week', () => {
    expect(
      trendSpan({
        finishedWeeks: new Set(['2026-W53', '2027-W01']),
        openWeeks: new Set(),
        dueWeek: '2027-W02',
      }),
    ).toEqual(['2026-W53', '2027-W01', '2027-W02']);
  });

  it('crosses the year end through week 53', () => {
    expect(
      trendSpan({
        finishedWeeks: new Set(['2026-W52', '2027-W01']),
        openWeeks: new Set(),
        dueWeek: '2027-W01',
      }),
    ).toEqual(['2026-W52', '2026-W53', '2027-W01']);
  });

  it('does not count a week still running as a gap', () => {
    expect(
      trendSpan({
        finishedWeeks: new Set(['2027-W01']),
        openWeeks: new Set(['2027-W02']),
        dueWeek: '2027-W02',
      }),
    ).toEqual(['2027-W01']);
  });

  it('ends at the last finished week when the site is no longer run (no due week)', () => {
    expect(
      trendSpan({
        finishedWeeks: new Set(['2027-W01', '2027-W02']),
        openWeeks: new Set(),
        dueWeek: null,
      }),
    ).toEqual(['2027-W01', '2027-W02']);
  });

  it('is empty before any run has finished', () => {
    expect(
      trendSpan({ finishedWeeks: new Set(), openWeeks: new Set(), dueWeek: '2027-W02' }),
    ).toEqual([]);
  });

  it('is capped at 12 weeks', () => {
    const span = trendSpan({
      finishedWeeks: new Set(['2026-W20', '2027-W10']),
      openWeeks: new Set(),
      dueWeek: '2027-W10',
    });
    expect(span).toHaveLength(12);
    expect(span[11]).toBe('2027-W10');
  });
});

describe('missingWeeksOf', () => {
  it('lists the weeks of the span that have no finished run', () => {
    expect(missingWeeksOf(WEEKS, new Set(['2026-W51', '2026-W53', '2027-W03']))).toEqual([
      '2026-W52',
      '2027-W01',
      '2027-W02',
    ]);
  });
});

describe('buildTrend', () => {
  it('gives a week without a finished run a null point, not 0 %', () => {
    const finishedWeeks = new Set(['2026-W53', '2027-W02']);
    const trend = buildTrend({
      engine: 'chatgpt',
      results: [...week('2026-W53', 5, 10), ...week('2027-W02', 5, 10)],
      span: ['2026-W53', '2027-W01', '2027-W02'],
      finishedWeeks,
    });
    expect(trend.points).toEqual([
      { periodKey: '2026-W53', share: 0.5, answered: 10 },
      { periodKey: '2027-W01', share: null, answered: 0 },
      { periodKey: '2027-W02', share: 0.5, answered: 20 },
    ]);
  });

  it('computes each point over the rolling 4 weeks ending there, across week 53', () => {
    const results = [
      ...week('2026-W52', 10, 10),
      ...week('2026-W53', 0, 10),
      ...week('2027-W01', 0, 10),
      ...week('2027-W02', 0, 10),
      ...week('2027-W03', 0, 10),
    ];
    const trend = buildTrend({
      engine: 'chatgpt',
      results,
      span: ['2026-W52', '2026-W53', '2027-W01', '2027-W02', '2027-W03'],
      finishedWeeks: new Set(['2026-W52', '2026-W53', '2027-W01', '2027-W02', '2027-W03']),
    });
    // The 4 weeks ending 2027-W02 still hold 2026-W52; the 4 ending 2027-W03 no longer do.
    expect(trend.points.find((point) => point.periodKey === '2027-W02')?.share).toBe(0.25);
    expect(trend.points.find((point) => point.periodKey === '2027-W03')?.share).toBe(0);
    expect(rollingWeekKeys('2027-W03')[0]).toBe('2026-W53');
  });

  const SPAN = ['2026-W52', '2026-W53', '2027-W01', '2027-W02', '2027-W03'];
  const FINISHED = new Set(SPAN);

  it('calls a 10-point rise up when both windows hold 20 answers', () => {
    const trend = buildTrend({
      engine: 'chatgpt',
      // 2026-W52 window: 30 answers, 30 % ; 2027-W03 window: 20 answers (W53..W03), 50 %.
      results: [...week('2026-W52', 9, 30), ...week('2027-W03', 10, 20)],
      span: SPAN,
      finishedWeeks: FINISHED,
    });
    expect(trend.direction).toBe('up');
    expect(trend.deltaPp).toBe(20);
  });

  it('calls a 10-point fall down', () => {
    const trend = buildTrend({
      engine: 'chatgpt',
      results: [...week('2026-W52', 15, 30), ...week('2027-W03', 8, 20)],
      span: SPAN,
      finishedWeeks: FINISHED,
    });
    expect(trend.direction).toBe('down');
    expect(trend.deltaPp).toBe(-10);
  });

  it('calls a smaller move stable', () => {
    const trend = buildTrend({
      engine: 'chatgpt',
      results: [...week('2026-W52', 12, 30), ...week('2027-W03', 9, 20)],
      span: SPAN,
      finishedWeeks: FINISHED,
    });
    expect(trend.direction).toBe('stable');
    expect(trend.deltaPp).toBe(5);
  });

  it('claims no direction when a window holds fewer than 20 answers', () => {
    const trend = buildTrend({
      engine: 'chatgpt',
      results: [...week('2026-W52', 3, 10), ...week('2027-W03', 10, 20)],
      span: SPAN,
      finishedWeeks: FINISHED,
    });
    expect(trend).toMatchObject({ direction: 'not-enough-data', deltaPp: null });
  });

  it('claims no direction when the week 4 weeks earlier has no finished run', () => {
    const trend = buildTrend({
      engine: 'chatgpt',
      results: [...week('2026-W53', 15, 30), ...week('2027-W03', 8, 30)],
      span: SPAN,
      finishedWeeks: new Set(SPAN.filter((periodKey) => periodKey !== '2026-W52')),
    });
    expect(trend.direction).toBe('not-enough-data');
  });

  it('pools ChatGPT and Perplexity for the headline and ignores Gemini', () => {
    const trend = buildTrend({
      engine: 'headline',
      results: [
        weekly('2027-W01', true, 'chatgpt'),
        weekly('2027-W01', false, 'perplexity'),
        weekly('2027-W01', true, 'gemini'),
      ],
      span: ['2027-W01'],
      finishedWeeks: new Set(['2027-W01']),
    });
    expect(trend.engine).toBe('headline');
    expect(trend.points).toEqual([{ periodKey: '2027-W01', share: 0.5, answered: 2 }]);
  });

  it('pools only the headline engines it is given', () => {
    const trend = buildTrend({
      engine: 'headline',
      results: [weekly('2027-W01', true, 'chatgpt'), weekly('2027-W01', false, 'perplexity')],
      span: ['2027-W01'],
      finishedWeeks: new Set(['2027-W01']),
      headlineEngines: ['chatgpt'],
    });
    expect(trend.points).toEqual([{ periodKey: '2027-W01', share: 1, answered: 1 }]);
  });
});
