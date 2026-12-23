// The visibility-run handler on PostgreSQL: a run that resumes after its questions
// changed keeps what it paid for, and counts against the plan it stored.

import { describe, expect, it } from 'vitest';

import type { TestDb } from '../../test-utils/test-db.ts';
import {
  answersOf,
  contextOf,
  mentions,
  proWorld,
  resultsOf,
  runHandler,
  runOf,
  ScriptedEngines,
  spendError,
  storedRun,
  useRunDb,
} from './visibility-job-harness.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useRunDb();

/** A Pro run of five questions that the daily cap interrupts at the third question's Perplexity call. */
async function deferredRun() {
  const { world, questions } = await proWorld(5);
  const run = await runOf(world);
  const stopAt = questions[2]!.id;
  const first = new ScriptedEngines((call) =>
    call.questionId === stopAt && call.engine === 'perplexity'
      ? spendError('service-cap')
      : mentions(call.engine, true),
  );
  await expect(runHandler(run, contextOf(first))).rejects.toMatchObject({ limit: 'service-cap' });
  await db.prisma.visibilityRun.update({ where: { id: run.id }, data: { status: 'deferred' } });
  return { run, questions };
}

const pause = (questionId: string) =>
  db.prisma.monitoredQuestion.update({ where: { id: questionId }, data: { status: 'paused' } });

describe('a run resumed after one of its questions was paused', () => {
  it('writes the results of a paused question whose answers were paid for', async () => {
    const { run, questions } = await deferredRun();
    await pause(questions[0]!.id);
    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    await runHandler(run, contextOf(second));

    // Nothing is asked again for the paused question, and its three answers still count.
    expect(second.asked.some((call) => call.questionId === questions[0]!.id)).toBe(false);
    const results = await resultsOf(run.id);
    expect(results).toHaveLength(15);
    expect(results.filter((result) => result.questionId === questions[0]!.id)).toHaveLength(3);
    const finished = await storedRun(run.id);
    expect(finished.plannedAnswers).toBe(15);
    expect(finished.status).toBe('completed');
    expect((await answersOf(run.id)).length).toBe(15);
  });

  it('ends partial when a paused question was never reached, against the stored plan', async () => {
    const { run, questions } = await deferredRun();
    await pause(questions[4]!.id);
    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    await runHandler(run, contextOf(second));

    expect(second.asked.some((call) => call.questionId === questions[4]!.id)).toBe(false);
    expect(await resultsOf(run.id)).toHaveLength(12);
    const finished = await storedRun(run.id);
    expect(finished.plannedAnswers).toBe(15);
    expect(finished.status).toBe('partial');
  });
});
