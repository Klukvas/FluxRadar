import { describe, expect, it } from 'vitest';

import {
  buildMonthlyObservations,
  buildPositionView,
  buildShareView,
  countShare,
  foldName,
  headlineEligibility,
  hostOf,
  readCitations,
  readCompetitors,
  readModelIds,
  readSourceDomains,
  rollingWeekKeys,
  shiftWeek,
  type SettledResult,
} from './visibility-metrics.ts';

let counter = 0;
function result(overrides: Partial<SettledResult> = {}): SettledResult {
  counter += 1;
  return {
    questionId: `q${counter}`,
    engine: 'chatgpt',
    cadence: 'weekly',
    periodKey: '2027-W02',
    mentioned: false,
    position: null,
    confirmation: 'single',
    answerStatus: 'ok',
    competitors: [],
    citations: [],
    sourceDomains: [],
    ...overrides,
  };
}

describe('ISO week arithmetic', () => {
  it('rolls the 4-week window across the year end through week 53', () => {
    // 2026 has 53 ISO weeks: 2027-01-01 is still 2026-W53.
    expect(rollingWeekKeys('2027-W02')).toEqual(['2026-W52', '2026-W53', '2027-W01', '2027-W02']);
    expect(rollingWeekKeys('2027-W03')).toEqual(['2026-W53', '2027-W01', '2027-W02', '2027-W03']);
  });

  it('has no week 53 after a 52-week year', () => {
    expect(rollingWeekKeys('2026-W02')).toEqual(['2025-W51', '2025-W52', '2026-W01', '2026-W02']);
  });

  it('shifts by whole weeks in both directions', () => {
    expect(shiftWeek('2027-W01', -1)).toBe('2026-W53');
    expect(shiftWeek('2026-W53', 1)).toBe('2027-W01');
    expect(shiftWeek('2027-W03', -4)).toBe('2026-W52');
  });

  it('refuses a key that is not a week', () => {
    expect(() => shiftWeek('2027-01', 1)).toThrow();
  });
});

describe('countShare', () => {
  it('counts only answers that settled, and counts the exclusions beside them', () => {
    const counts = countShare([
      result({ mentioned: true }),
      result({ mentioned: false }),
      result({ mentioned: true, confirmation: 'unconfirmed' }),
      result({ mentioned: null, answerStatus: 'failed', confirmation: 'no-answer' }),
      result({ mentioned: null, answerStatus: 'refused', confirmation: 'no-answer' }),
      result({ mentioned: null, answerStatus: 'budget-skipped', confirmation: 'no-answer' }),
      result({ mentioned: null, answerStatus: 'budget-skipped', confirmation: 'no-answer' }),
    ]);
    expect(counts).toEqual({
      mentioned: 2,
      answered: 3,
      unconfirmed: 1,
      excluded: { failed: 1, refused: 1, budgetSkipped: 2 },
    });
  });

  it('takes the exclusion from the chosen answer, not from the mention value', () => {
    const counts = countShare([result({ mentioned: true, answerStatus: 'refused' })]);
    expect(counts.answered).toBe(0);
    expect(counts.excluded.refused).toBe(1);
  });

  it('never counts a skipped question as "not mentioned"', () => {
    const view = buildShareView({
      engine: 'chatgpt',
      eligibility: 'in-plan',
      weeks: ['2027-W02'],
      results: [
        result({ mentioned: true }),
        result({ mentioned: null, answerStatus: 'budget-skipped', confirmation: 'no-answer' }),
      ],
    });
    expect(view.share).toBe(1);
    expect(view.answered).toBe(1);
    expect(view.excluded.budgetSkipped).toBe(1);
  });
});

describe('buildShareView', () => {
  const weeks = rollingWeekKeys('2027-W02');

  it('keeps every number with its engine and the week range it covers', () => {
    const view = buildShareView({
      engine: 'perplexity',
      eligibility: 'in-plan',
      weeks,
      results: [
        result({ engine: 'perplexity', mentioned: true, periodKey: '2026-W53' }),
        result({ engine: 'perplexity', mentioned: false, periodKey: '2027-W02' }),
        result({ engine: 'perplexity', mentioned: true, periodKey: '2027-W01' }),
        result({ engine: 'perplexity', mentioned: true, periodKey: '2026-W52' }),
      ],
    });
    expect(view).toMatchObject({
      engine: 'perplexity',
      searchMode: 'web-search',
      availability: 'measured',
      share: 0.75,
      mentioned: 3,
      answered: 4,
      window: { fromWeek: '2026-W52', toWeek: '2027-W02' },
      method: 'rolling-4-weeks',
    });
  });

  it('leaves out weeks outside the window and the monthly cadence', () => {
    const view = buildShareView({
      engine: 'chatgpt',
      eligibility: 'in-plan',
      weeks,
      results: [
        result({ mentioned: true, periodKey: '2026-W51' }),
        result({ mentioned: true, cadence: 'monthly', periodKey: 'sm-2027-01-10' }),
        result({ mentioned: false, periodKey: '2027-W01' }),
      ],
    });
    expect(view.answered).toBe(1);
    expect(view.share).toBe(0);
  });

  it('pools only ChatGPT and Perplexity into the headline', () => {
    const view = buildShareView({
      engine: 'headline',
      eligibility: 'in-plan',
      weeks,
      results: [
        result({ engine: 'chatgpt', mentioned: true }),
        result({ engine: 'perplexity', mentioned: false }),
        result({ engine: 'gemini', mentioned: true }),
        result({ engine: 'claude', mentioned: true }),
      ],
    });
    expect(view.engine).toBe('headline');
    expect(view.answered).toBe(2);
    expect(view.share).toBe(0.5);
  });

  it('pools only the headline engines it is given', () => {
    const view = buildShareView({
      engine: 'headline',
      eligibility: 'in-plan',
      weeks,
      headlineEngines: ['chatgpt'],
      results: [
        result({ engine: 'chatgpt', mentioned: true }),
        result({ engine: 'perplexity', mentioned: false }),
      ],
    });
    expect(view.answered).toBe(1);
    expect(view.share).toBe(1);
  });

  it('labels Gemini as model knowledge', () => {
    const view = buildShareView({ engine: 'gemini', eligibility: 'in-plan', weeks, results: [] });
    expect(view.searchMode).toBe('model-knowledge');
  });

  it('says no data yet, with no share, when nothing has been asked', () => {
    const view = buildShareView({ engine: 'chatgpt', eligibility: 'in-plan', weeks, results: [] });
    expect(view).toMatchObject({ availability: 'no-data-yet', share: null, answered: 0 });
  });

  it('keeps a share null, not 0 %, when every answer was excluded', () => {
    const view = buildShareView({
      engine: 'chatgpt',
      eligibility: 'in-plan',
      weeks,
      results: [result({ mentioned: null, answerStatus: 'failed', confirmation: 'no-answer' })],
    });
    expect(view.availability).toBe('measured');
    expect(view.share).toBeNull();
    expect(view.excluded.failed).toBe(1);
  });

  it('names an engine outside the plan or the consent and shows no window for it', () => {
    for (const eligibility of ['not-in-plan', 'not-consented'] as const) {
      const view = buildShareView({ engine: 'claude', eligibility, weeks, results: [] });
      expect(view).toMatchObject({ availability: eligibility, share: null, window: null });
    }
  });
});

describe('headlineEligibility', () => {
  it('is measurable while either of its engines is', () => {
    expect(headlineEligibility({ chatgpt: 'not-consented', perplexity: 'in-plan' })).toBe(
      'in-plan',
    );
    expect(headlineEligibility({ chatgpt: 'not-consented', perplexity: 'not-consented' })).toBe(
      'not-consented',
    );
  });
});

describe('monthly observations', () => {
  it('gives one single observation per engine and service month, never pooled', () => {
    const observations = buildMonthlyObservations([
      result({ engine: 'claude', cadence: 'monthly', periodKey: 'sm-2027-01-10', mentioned: true }),
      result({
        engine: 'claude',
        cadence: 'monthly',
        periodKey: 'sm-2027-01-10',
        mentioned: false,
      }),
      result({ engine: 'claude', cadence: 'monthly', periodKey: 'sm-2026-12-10', mentioned: true }),
      result({
        engine: 'chatgpt',
        cadence: 'monthly',
        periodKey: 'sm-2027-01-10',
        mentioned: false,
      }),
      result({ engine: 'chatgpt', periodKey: '2027-W02', mentioned: true }),
    ]);
    expect(observations.map((item) => `${item.serviceMonth} ${item.engine}`)).toEqual([
      'sm-2027-01-10 chatgpt',
      'sm-2027-01-10 claude',
      'sm-2026-12-10 claude',
    ]);
    expect(observations.find((item) => item.engine === 'claude')).toMatchObject({
      share: 0.5,
      answered: 2,
      mentioned: 1,
      method: 'single-observation',
      searchMode: 'web-search',
    });
  });
});

describe('positions', () => {
  const weeks = rollingWeekKeys('2027-W02');

  it('takes the median rank and the top-3 share over answers that have a rank', () => {
    const view = buildPositionView({
      engine: 'chatgpt',
      weeks,
      results: [
        result({ mentioned: true, position: 1 }),
        result({ mentioned: true, position: 2 }),
        result({ mentioned: true, position: 5 }),
        result({ mentioned: true, position: 7 }),
        result({ mentioned: true, position: null }),
        result({ mentioned: false }),
      ],
    });
    expect(view).toMatchObject({
      engine: 'chatgpt',
      medianRank: 3.5,
      top3Share: 0.5,
      mentionedAnswers: 5,
      window: { fromWeek: '2026-W52', toWeek: '2027-W02' },
    });
  });

  it('has no rank when no answer lists the brand', () => {
    const view = buildPositionView({
      engine: 'headline',
      weeks,
      results: [result({ mentioned: true, position: null })],
    });
    expect(view).toMatchObject({ medianRank: null, top3Share: null, mentionedAnswers: 1 });
  });

  it('ignores the position of an excluded answer', () => {
    const view = buildPositionView({
      engine: 'chatgpt',
      weeks,
      results: [result({ mentioned: true, position: 1, answerStatus: 'refused' })],
    });
    expect(view.mentionedAnswers).toBe(0);
  });
});

describe('stored answer JSON readers', () => {
  it('reads what the answer processing wrote', () => {
    expect(
      readCitations('[{"url":"https://a.example/x","title":null,"domain":"a.example"}]'),
    ).toEqual([{ url: 'https://a.example/x', title: null, domain: 'a.example' }]);
    expect(readCompetitors('[{"name":"Acme","source":"tracked","domain":null}]')).toHaveLength(1);
    expect(readSourceDomains('["a.example"]')).toEqual(['a.example']);
    expect(readModelIds('{"chatgpt":"gpt-6-luna","gemini":""}')).toEqual({ chatgpt: 'gpt-6-luna' });
  });

  it('reads a missing or unreadable column as nothing instead of failing the dashboard', () => {
    expect(readCitations(null)).toEqual([]);
    expect(readCompetitors('not json')).toEqual([]);
    expect(readCompetitors('["Acme"]')).toEqual([]);
    expect(readSourceDomains('{}')).toEqual([]);
    expect(readModelIds('[]')).toEqual({});
  });
});

describe('names and hosts', () => {
  it('folds case, apostrophes and spaces the way two spellings of a business compare', () => {
    expect(foldName('  Дентал  Люкс ')).toBe('дентал люкс');
    expect(foldName('O\u2019Brien Dental')).toBe(foldName("o'brien  dental"));
  });

  it('reduces an address to its host without www', () => {
    expect(hostOf('https://www.Example.com/path?x=1')).toBe('example.com');
    expect(hostOf('example.com')).toBe('example.com');
  });
});
