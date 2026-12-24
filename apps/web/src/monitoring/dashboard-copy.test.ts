// The sentences of the dashboard that count a noun, and the words about a run.

import { describe, expect, it } from 'vitest';

import type { RunSummaryView } from './dashboard-api';
import {
  budgetStopText,
  dashboardCopy,
  runAskedText,
  runProgressText,
  runStatusText,
} from './dashboard-copy';

function run(overrides: Partial<RunSummaryView>): RunSummaryView {
  return {
    cadence: 'weekly',
    periodKey: '2027-W03',
    status: 'completed',
    plannedQuestions: 25,
    askedQuestions: 21,
    stopReason: null,
    finishedAt: null,
    ...overrides,
  };
}

describe('Ukrainian plural agreement in the competitor sentence', () => {
  const sentence = (brand: number, total: number) => dashboardCopy.uk.shareOfVoice(brand, total);

  it.each([
    [1, 'названо 1 раз із'],
    [2, 'названо 2 рази із'],
    [5, 'названо 5 разів із'],
    [21, 'названо 21 раз із'],
    [24, 'названо 24 рази із'],
    [744, 'названо 744 рази із'],
  ])('writes %i with the right form of "раз"', (brand, part) => {
    expect(sentence(brand, 1000)).toContain(part);
  });

  it.each([
    [1, 'із 1 згадки компаній'],
    [2, 'із 2 згадок компаній'],
    [5, 'із 5 згадок компаній'],
    [21, 'із 21 згадки компаній'],
    [24, 'із 24 згадок компаній'],
    [744, 'із 744 згадок компаній'],
  ])('writes %i mentions in the genitive', (total, part) => {
    expect(sentence(1, total)).toContain(part);
  });

  it('gives the example from the design check: 24 of 744', () => {
    expect(sentence(24, 744)).toBe('Ваш бренд названо 24 рази із 744 згадок компаній.');
  });
});

describe('Russian plural agreement in the competitor sentence', () => {
  it.each([
    [1, 'назван 1 раз из'],
    [2, 'назван 2 раза из'],
    [5, 'назван 5 раз из'],
    [21, 'назван 21 раз из'],
    [24, 'назван 24 раза из'],
    [744, 'назван 744 раза из'],
  ])('writes %i with the right form of "раз"', (brand, part) => {
    expect(dashboardCopy.ru.shareOfVoice(brand, 1000)).toContain(part);
  });

  it.each([
    [1, 'из 1 упоминания'],
    [2, 'из 2 упоминаний'],
    [21, 'из 21 упоминания'],
    [744, 'из 744 упоминаний'],
  ])('writes %i mentions in the genitive', (total, part) => {
    expect(dashboardCopy.ru.shareOfVoice(1, total)).toContain(part);
  });
});

describe('the chart summary counts its weeks in every language', () => {
  it.each([
    ['uk', 1, 'за 1 тиждень'],
    ['uk', 2, 'за 2 тижні'],
    ['uk', 5, 'за 5 тижнів'],
    ['uk', 21, 'за 21 тиждень'],
    ['uk', 24, 'за 24 тижні'],
    ['ru', 1, 'за 1 неделю'],
    ['ru', 2, 'за 2 недели'],
    ['ru', 5, 'за 5 недель'],
    ['ru', 21, 'за 21 неделю'],
    ['en', 1, 'over 1 week.'],
    ['en', 8, 'over 8 weeks.'],
  ] as const)('%s, %i weeks', (language, weeks, part) => {
    expect(dashboardCopy[language].chartSummary(weeks, 0)).toContain(part);
  });

  it('says "1 week has no data" in English', () => {
    expect(dashboardCopy.en.chartSummary(8, 1)).toContain('1 week has no data');
    expect(dashboardCopy.en.chartSummary(8, 2)).toContain('2 weeks have no data');
  });
});

describe('what a run says about its questions', () => {
  it.each(['pending', 'running', 'deferred'] as const)(
    'says how far a %s check is, not that the questions "were asked"',
    (status) => {
      for (const language of ['en', 'uk', 'ru'] as const) {
        const text = runProgressText(dashboardCopy[language], run({ status, askedQuestions: 7 }));
        expect(text).toContain('7');
        expect(text).toContain('25');
        expect(text).toBe(dashboardCopy[language].questionsSoFar(7, 25));
      }
      expect(runProgressText(dashboardCopy.en, run({ status, askedQuestions: 7 }))).toBe(
        'In progress: 7 of 25 questions so far.',
      );
    },
  );

  it('says how many were asked once a check is over', () => {
    expect(runProgressText(dashboardCopy.en, run({ status: 'completed' }))).toBe(
      '21 of 25 questions were asked.',
    );
    expect(runProgressText(dashboardCopy.en, run({ status: 'budget-stopped' }))).toBe(
      '21 of 25 questions were asked.',
    );
  });
});

describe('why a check stopped early', () => {
  const stopped = (stopReason: 'allowance' | 'bound-violation' | null) =>
    run({ status: 'budget-stopped', stopReason });

  it('blames the plan allowance only for an allowance stop', () => {
    const text = budgetStopText(dashboardCopy.en, 'en', stopped('allowance'));
    expect(text).toContain("your plan's checking allowance");
    expect(text).toContain('21 of 25 questions were asked');
  });

  it('keeps the allowance words when the server names no reason', () => {
    expect(budgetStopText(dashboardCopy.en, 'en', stopped(null))).toContain("your plan's");
  });

  it.each(['en', 'uk', 'ru'] as const)(
    'says a provider answer cost more than expected, with no word about the plan, in %s',
    (language) => {
      const copy = dashboardCopy[language];
      const text = budgetStopText(copy, language, stopped('bound-violation'));
      expect(text).not.toBe(budgetStopText(copy, language, stopped('allowance')));
      expect(text).toContain('21');
      expect(text).toContain('25');
      expect(text).not.toMatch(/allowance|тариф|лимит|ліміт/i);
    },
  );

  it('names a cost stop differently from an allowance stop in the table of checks', () => {
    const copy = dashboardCopy.en;
    expect(runStatusText(copy, stopped('allowance'))).toBe(copy.runStatuses['budget-stopped']);
    expect(runStatusText(copy, stopped('bound-violation'))).toBe(copy.runStoppedByCost);
    expect(runStatusText(copy, run({ status: 'completed' }))).toBe(copy.runStatuses.completed);
  });
});

describe('the planned count of a run agrees with its noun in Ukrainian and Russian', () => {
  const FORMS = [
    [1, 'запитання', 'вопроса'],
    [2, 'запитань', 'вопросов'],
    [5, 'запитань', 'вопросов'],
    [21, 'запитання', 'вопроса'],
  ] as const;

  it.each(FORMS)('questionsAsked and questionsSoFar write "of %i"', (planned, uk, ru) => {
    expect(dashboardCopy.uk.questionsAsked(1, planned)).toBe(`Поставлено 1 із ${planned} ${uk}.`);
    expect(dashboardCopy.uk.questionsSoFar(1, planned)).toBe(
      `У процесі: поки що 1 із ${planned} ${uk}.`,
    );
    expect(dashboardCopy.ru.questionsAsked(1, planned)).toBe(`Задано 1 из ${planned} ${ru}.`);
    expect(dashboardCopy.ru.questionsSoFar(1, planned)).toBe(
      `В процессе: пока 1 из ${planned} ${ru}.`,
    );
  });

  it.each(FORMS)('budgetStopped and boundViolationStopped write "of %i"', (planned, uk, ru) => {
    expect(dashboardCopy.uk.budgetStopped(1, planned, 'p')).toContain(`1 із ${planned} ${uk}.`);
    expect(dashboardCopy.uk.boundViolationStopped(1, planned, 'p')).toContain(
      `1 із ${planned} ${uk},`,
    );
    expect(dashboardCopy.ru.budgetStopped(1, planned, 'p')).toContain(`1 из ${planned} ${ru}.`);
    expect(dashboardCopy.ru.boundViolationStopped(1, planned, 'p')).toContain(
      `1 из ${planned} ${ru},`,
    );
  });
});

describe('the planned count of a run agrees with its noun in English', () => {
  it('uses the singular for one planned question and the plural otherwise', () => {
    const { en } = dashboardCopy;
    expect(en.questionsAsked(1, 1)).toBe('1 of 1 question was asked.');
    expect(en.questionsAsked(1, 2)).toBe('1 of 2 questions were asked.');
    expect(en.questionsSoFar(1, 1)).toBe('In progress: 1 of 1 question so far.');
    expect(en.questionsSoFar(1, 3)).toBe('In progress: 1 of 3 questions so far.');
    expect(en.budgetStopped(1, 1, 'p')).toContain('1 of 1 question was asked.');
    expect(en.boundViolationStopped(1, 1, 'p')).toContain('1 of 1 question was asked,');
    expect(en.budgetStopped(1, 4, 'p')).toContain('1 of 4 questions were asked.');
  });
});

describe('a check that is open and has no plan yet', () => {
  it.each(['pending', 'running', 'deferred'] as const)(
    'says a %s check has not started, in every language, instead of "0 of 0"',
    (status) => {
      const unplanned = run({ status, plannedQuestions: 0, askedQuestions: 0 });
      for (const language of ['en', 'uk', 'ru'] as const) {
        const copy = dashboardCopy[language];
        expect(runProgressText(copy, unplanned)).toBe(`${copy.notStarted}.`);
        expect(runAskedText(copy, unplanned)).toBe(copy.notStarted);
      }
      expect(runProgressText(dashboardCopy.en, unplanned)).toBe('Not started yet.');
    },
  );

  it('still counts a finished check whose plan was empty, and an open check that has a plan', () => {
    const copy = dashboardCopy.en;
    expect(
      runProgressText(copy, run({ status: 'failed', plannedQuestions: 0, askedQuestions: 0 })),
    ).toBe('0 of 0 questions were asked.');
    expect(runAskedText(copy, run({ status: 'running', askedQuestions: 3 }))).toBe('3 of 25');
  });
});
