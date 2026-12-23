import { describe, expect, it } from 'vitest';

import { summariseRun, type ResultRow, type RunRow } from './run-window.ts';

const ENGINES_JSON = JSON.stringify({ chatgpt: 'gpt-x', perplexity: 'sonar-x' });

function run(overrides: Partial<RunRow> = {}): RunRow {
  return {
    id: 'run-1',
    cadence: 'weekly',
    periodKey: '2027-W02',
    status: 'completed',
    scheduledFor: new Date('2027-01-11T08:00:00Z'),
    finishedAt: new Date('2027-01-11T09:00:00Z'),
    modelIdsJson: ENGINES_JSON,
    plannedAnswers: 0,
    ...overrides,
  };
}

function rowsFor(
  questionIds: readonly string[],
  overrides: Partial<ResultRow> = {},
): readonly ResultRow[] {
  return questionIds.map((questionId) => ({
    runId: 'run-1',
    questionId,
    engine: 'chatgpt',
    cadence: 'weekly',
    periodKey: '2027-W02',
    mentioned: false,
    position: null,
    confirmation: 'single',
    answerStatus: 'ok',
    scheduledFor: new Date('2027-01-11T08:00:00Z'),
    ...overrides,
  }));
}

describe('summariseRun planned questions', () => {
  it.each(['completed', 'partial', 'budget-stopped'] as const)(
    'reads a %s run as the questions that have rows, whatever the stored plan says',
    (status) => {
      const summary = summariseRun(
        run({ status, plannedAnswers: 40 }),
        rowsFor(['q1', 'q2', 'q2', 'q3']),
      );
      expect(summary.plannedQuestions).toBe(3);
      expect(summary.askedQuestions).toBe(3);
    },
  );

  it('derives a failed weekly run from its plan over its engines, not from its few rows', () => {
    const summary = summariseRun(
      run({ status: 'failed', plannedAnswers: 20 }),
      rowsFor(['q1', 'q2']),
    );
    expect(summary.plannedQuestions).toBe(10);
    expect(summary.askedQuestions).toBe(2);
  });

  it('falls back to the rows when the plan does not divide by the engines', () => {
    const summary = summariseRun(
      run({ status: 'failed', plannedAnswers: 7 }),
      rowsFor(['q1', 'q2', 'q3']),
    );
    expect(summary.plannedQuestions).toBe(3);
  });

  it('falls back to the rows when the run names no engine', () => {
    for (const modelIdsJson of ['{}', 'not json']) {
      const summary = summariseRun(
        run({ status: 'failed', plannedAnswers: 20, modelIdsJson }),
        rowsFor(['q1']),
      );
      expect(summary.plannedQuestions).toBe(1);
    }
  });

  it('falls back to the rows when a failed weekly run stored no plan', () => {
    const summary = summariseRun(run({ status: 'failed', plannedAnswers: 0 }), rowsFor(['q1']));
    expect(summary.plannedQuestions).toBe(1);
  });

  it('reads a failed monthly run from its rows, since monthly questions rotate across engines', () => {
    const summary = summariseRun(
      run({ cadence: 'monthly', periodKey: '2027-01', status: 'failed', plannedAnswers: 20 }),
      rowsFor(['q1', 'q2'], { cadence: 'monthly', periodKey: '2027-01' }),
    );
    expect(summary.plannedQuestions).toBe(2);
  });

  it('never plans fewer questions than it has rows for', () => {
    const summary = summariseRun(
      run({ status: 'failed', plannedAnswers: 4 }),
      rowsFor(['q1', 'q2', 'q3', 'q4']),
    );
    expect(summary.plannedQuestions).toBe(4);
  });

  it('counts a budget-skipped question as planned but not asked, and ignores other runs rows', () => {
    const rows = [
      ...rowsFor(['q1', 'q2']),
      ...rowsFor(['q3'], { answerStatus: 'budget-skipped' }),
      ...rowsFor(['other'], { runId: 'run-2' }),
    ];
    const summary = summariseRun(run({ status: 'budget-stopped' }), rows);
    expect(summary.plannedQuestions).toBe(3);
    expect(summary.askedQuestions).toBe(2);
  });
});
