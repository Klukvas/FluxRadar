import { describe, expect, it } from 'vitest';

import { summariseRun, type ItemReach, type RunRow } from './run-window.ts';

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
    statusReason: null,
    ...overrides,
  };
}

/** One item per question and engine, each with a stored answer unless the overrides say otherwise. */
function itemsFor(
  questionIds: readonly string[],
  overrides: Partial<ItemReach> = {},
  engines: ItemReach['engine'][] = ['chatgpt'],
): readonly ItemReach[] {
  return questionIds.flatMap((questionId) =>
    engines.map((engine) => ({
      runId: 'run-1',
      questionId,
      engine,
      hasStoredAnswer: true,
      hasSkippedAnswer: false,
      ...overrides,
    })),
  );
}

const SKIPPED = { hasStoredAnswer: false, hasSkippedAnswer: true } as const;

describe('summariseRun planned questions', () => {
  it.each(['completed', 'partial', 'budget-stopped'] as const)(
    'reads a %s run as the questions that have rows, whatever the stored plan says',
    (status) => {
      const summary = summariseRun(
        run({
          status,
          plannedAnswers: 40,
          statusReason: status === 'budget-stopped' ? 'budget' : null,
        }),
        itemsFor(['q1', 'q2', 'q2', 'q3']),
      );
      expect(summary.plannedQuestions).toBe(3);
      expect(summary.askedQuestions).toBe(3);
    },
  );

  it('derives a failed weekly run from its plan over its engines, not from its few rows', () => {
    const summary = summariseRun(
      run({ status: 'failed', plannedAnswers: 20 }),
      itemsFor(['q1', 'q2']),
    );
    expect(summary.plannedQuestions).toBe(10);
    expect(summary.askedQuestions).toBe(2);
  });

  it('names the engines of a run with no model ids by its answers (a job-failed run)', () => {
    const summary = summariseRun(
      run({ status: 'failed', plannedAnswers: 30, modelIdsJson: '{}', statusReason: 'job-failed' }),
      itemsFor(['q1', 'q2', 'q3', 'q4', 'q5'], {}, ['chatgpt', 'perplexity', 'gemini']),
    );
    expect(summary).toMatchObject({ plannedQuestions: 10, askedQuestions: 5 });
  });

  it('falls back to the plan and the consented engines when no answer names an engine', () => {
    const summary = summariseRun(
      run({ status: 'deferred', plannedAnswers: 75, modelIdsJson: '{}', finishedAt: null }),
      [],
      3,
    );
    expect(summary).toMatchObject({ plannedQuestions: 25, askedQuestions: 0 });
  });

  it('counts the consented engines when an engine has not answered yet', () => {
    const summary = summariseRun(
      run({ status: 'deferred', plannedAnswers: 75, modelIdsJson: '{}', finishedAt: null }),
      itemsFor(['q1', 'q2'], {}, ['chatgpt']),
      3,
    );
    expect(summary).toMatchObject({ plannedQuestions: 25, askedQuestions: 2 });
  });

  it('falls back to the rows when the plan does not divide by the engines', () => {
    const summary = summariseRun(
      run({ status: 'failed', plannedAnswers: 7 }),
      itemsFor(['q1', 'q2', 'q3']),
    );
    expect(summary.plannedQuestions).toBe(3);
  });

  it('falls back to the rows when the run names no engine and none answered', () => {
    for (const modelIdsJson of ['{}', 'not json']) {
      const summary = summariseRun(run({ status: 'failed', plannedAnswers: 20, modelIdsJson }), []);
      expect(summary.plannedQuestions).toBe(0);
    }
  });

  it('falls back to the rows when a failed weekly run stored no plan', () => {
    const summary = summariseRun(run({ status: 'failed', plannedAnswers: 0 }), itemsFor(['q1']));
    expect(summary.plannedQuestions).toBe(1);
  });

  it('reads a failed monthly run from its rows, since monthly questions rotate across engines', () => {
    const summary = summariseRun(
      run({ cadence: 'monthly', periodKey: '2027-01', status: 'failed', plannedAnswers: 20 }),
      itemsFor(['q1', 'q2']),
    );
    expect(summary.plannedQuestions).toBe(2);
  });

  it('never plans fewer questions than it has rows for', () => {
    const summary = summariseRun(
      run({ status: 'failed', plannedAnswers: 4 }),
      itemsFor(['q1', 'q2', 'q3', 'q4']),
    );
    expect(summary.plannedQuestions).toBe(4);
  });
});

describe('summariseRun asked questions', () => {
  it('counts a budget-skipped question as planned but not asked, and ignores other runs rows', () => {
    const items = [
      ...itemsFor(['q1', 'q2']),
      ...itemsFor(['q3'], SKIPPED),
      ...itemsFor(['other'], { runId: 'run-2' }),
    ];
    const summary = summariseRun(run({ status: 'budget-stopped', statusReason: 'budget' }), items);
    expect(summary.plannedQuestions).toBe(3);
    expect(summary.askedQuestions).toBe(2);
  });

  it('keeps a question asked when only a re-ask beside its stored first answer was skipped (D-C48)', () => {
    const items = [
      ...itemsFor(['q1', 'q2'], { hasSkippedAnswer: true }, ['chatgpt', 'perplexity']),
      ...itemsFor(['q3'], SKIPPED),
    ];
    const summary = summariseRun(run({ status: 'budget-stopped', statusReason: 'budget' }), items);
    expect(summary).toMatchObject({ plannedQuestions: 3, askedQuestions: 2 });
  });

  it('counts a question as not asked when any one of its engines was skipped', () => {
    const items = [
      ...itemsFor(['q1'], {}, ['chatgpt']),
      ...itemsFor(['q1'], SKIPPED, ['perplexity']),
    ];
    const summary = summariseRun(run({ status: 'budget-stopped', statusReason: 'budget' }), items);
    expect(summary).toMatchObject({ plannedQuestions: 1, askedQuestions: 0 });
  });

  it.each(['pending', 'running', 'deferred'] as const)(
    'counts the questions reached so far for a %s run, out of the stored plan',
    (status) => {
      const summary = summariseRun(
        run({ status, plannedAnswers: 20, modelIdsJson: '{}', finishedAt: null }),
        itemsFor(['q1', 'q2', 'q3'], {}, ['chatgpt', 'perplexity']),
      );
      expect(summary).toMatchObject({ plannedQuestions: 10, askedQuestions: 3, stopReason: null });
    },
  );
});

describe('summariseRun stop reason', () => {
  it.each([
    ['budget', 'allowance'],
    ['blocked', 'bound-violation'],
  ] as const)('reads a budget-stopped run that the ledger ended with %s as %s', (reason, stop) => {
    const summary = summariseRun(run({ status: 'budget-stopped', statusReason: reason }), []);
    expect(summary.stopReason).toBe(stop);
  });

  it('has no stop reason for any other status, whatever the stored reason says', () => {
    for (const status of ['completed', 'partial', 'failed', 'deferred', 'skipped'] as const) {
      expect(summariseRun(run({ status, statusReason: 'blocked' }), []).stopReason).toBeNull();
    }
  });
});
