// The visibility-run handler on PostgreSQL: the daily cap, a spent budget, resuming a
// run and the failures that reach the worker. The engines are scripted.

import { SpendLimitReachedError } from '@fluxradar/ai';
import { describe, expect, it } from 'vitest';

import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import type { TestDb } from '../../test-utils/test-db.ts';
import {
  answersOf,
  blockedError,
  cleanExtraction,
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
import { seedQuestions, seedRun, seedRunWorld } from './test-support.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useRunDb();

describe('the daily cap of the service (deferral)', () => {
  it('writes what it paid for, leaves the run open, and finishes the rest on the next call', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const stopAt = questions[2]!.id;
    const first = new ScriptedEngines((call) =>
      call.questionId === stopAt && call.engine === 'perplexity'
        ? spendError('service-cap')
        : mentions(call.engine, true),
    );
    await expect(runHandler(run, contextOf(first))).rejects.toMatchObject({
      limit: 'service-cap',
    });

    // The batch's other engines were paid for and are kept (allSettled).
    const afterFirst = await answersOf(run.id);
    expect(afterFirst.filter((row) => row.questionId === stopAt)).toHaveLength(2);
    expect(afterFirst).toHaveLength(8);
    const open = await storedRun(run.id);
    expect(open.status).toBe('running');
    // The refused call's slot was given back: nothing was sent for it.
    expect(open.completedAnswers).toBe(8);

    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    await db.prisma.visibilityRun.update({ where: { id: run.id }, data: { status: 'deferred' } });
    expect(await runHandler(run, contextOf(second))).toEqual({ outcome: 'done' });

    expect(second.asked).toHaveLength(7);
    expect(second.asked.some((call) => call.questionId === questions[0]!.id)).toBe(false);
    expect(second.asked.filter((call) => call.questionId === stopAt)).toHaveLength(1);
    const finished = await storedRun(run.id);
    expect(finished.status).toBe('completed');
    expect(finished.completedAnswers).toBe(15);
    expect(finished.plannedAnswers).toBe(15);
    expect(await resultsOf(run.id)).toHaveLength(15);
    const rows = await answersOf(run.id);
    expect(rows).toHaveLength(15);
  });
});

describe('a spent budget stops the run (budget-stopped)', () => {
  it('records the questions it did not reach as skipped, never as not mentioned', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const stopFrom = new Set(questions.slice(3).map((question) => question.id));
    const engines = new ScriptedEngines((call) =>
      stopFrom.has(call.questionId) ? spendError('budget') : mentions(call.engine, true),
    );
    const context = contextOf(engines);
    expect(await runHandler(run, context)).toEqual({ outcome: 'done' });

    const stored = await storedRun(run.id);
    expect(stored.status).toBe('budget-stopped');
    expect(stored.statusReason).toBe('budget');
    expect(stored.completedAnswers).toBe(9);
    const answers = await answersOf(run.id);
    expect(answers.filter((row) => row.status === 'ok')).toHaveLength(9);
    const skipped = answers.filter((row) => row.status === 'budget-skipped');
    expect(skipped).toHaveLength(6);
    expect(skipped.every((row) => row.costMicroUsd === 0 && row.rawText === null)).toBe(true);
    const results = await resultsOf(run.id);
    expect(
      results.filter((row) => row.confirmation === 'no-answer' && row.mentioned === null),
    ).toHaveLength(6);
    expect(results.filter((row) => row.mentioned === true)).toHaveLength(9);
    expect(
      context.alerter.alerts.filter((alert) => alert.key === 'run-budget-stopped'),
    ).toHaveLength(1);
  });

  it('tells the owner once per account and period, however many runs stop', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro', siteCount: 2 });
    for (const site of world.sites) {
      await seedQuestions(db.prisma, site, { count: 5, priority: 5 });
    }
    const alerter = new RecordingOwnerAlerter();
    const refusing = new ScriptedEngines(() => spendError('budget'));
    for (const index of [0, 1]) {
      const run = await runOf(world, index);
      await runHandler(run, contextOf(refusing, { alerter }));
      expect((await storedRun(run.id)).status).toBe('budget-stopped');
    }
    expect(alerter.alerts.filter((alert) => alert.key === 'run-budget-stopped')).toHaveLength(1);
  });

  it('stops on a blocked account the same way', async () => {
    const { world } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines(() => spendError('blocked'));
    await runHandler(run, contextOf(engines));
    const stored = await storedRun(run.id);
    expect(stored.status).toBe('budget-stopped');
    expect(stored.statusReason).toBe('blocked');
    expect(stored.completedAnswers).toBe(0);
  });

  it('stores bound-violation only when the ledger blocked the budget after a bound violation', async () => {
    const { world } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines(() => blockedError('bound-violation'));
    await runHandler(run, contextOf(engines));
    const stored = await storedRun(run.id);
    expect(stored.status).toBe('budget-stopped');
    expect(stored.statusReason).toBe('bound-violation');
  });

  it.each(['no-access', 'invalid-scope', 'void-grant', 'finished-run'] as const)(
    'keeps the reason blocked when the ledger refused for %s',
    async (cause) => {
      const { world } = await proWorld(5);
      const run = await runOf(world);
      const engines = new ScriptedEngines(() => blockedError(cause));
      await runHandler(run, contextOf(engines));
      const stored = await storedRun(run.id);
      expect(stored.status).toBe('budget-stopped');
      expect(stored.statusReason).toBe('blocked');
    },
  );

  it("stores the plan's question count with the plan, for a weekly and for a monthly run", async () => {
    const { world } = await proWorld(5);
    const weekly = await runOf(world);
    await runHandler(weekly, contextOf(new ScriptedEngines((call) => mentions(call.engine, true))));
    expect(await storedRun(weekly.id)).toMatchObject({ plannedAnswers: 15, plannedQuestions: 5 });

    const monthly = await runOf(world, 0, 'monthly');
    await runHandler(
      monthly,
      contextOf(new ScriptedEngines((call) => mentions(call.engine, true))),
    );
    const stored = await storedRun(monthly.id);
    expect(stored.plannedQuestions).toBe(5);
    expect(stored.plannedAnswers).toBe(5);
  });

  it('keeps the paid answer of an item whose extraction the budget refused', async () => {
    const { world } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => mentions(call.engine, true));
    engines.extractFor = (nth) => (nth === 2 ? spendError('budget') : cleanExtraction());
    await runHandler(run, contextOf(engines));
    const rows = await answersOf(run.id);
    // Every batch that was in flight kept its answers; the first question's three are whole.
    const withText = rows.filter((row) => row.status === 'ok' && row.rawText !== null);
    expect(withText.length).toBeGreaterThanOrEqual(3);
    expect(rows.some((row) => row.status === 'ok' && row.brandMentioned === true)).toBe(true);
    expect((await storedRun(run.id)).status).toBe('budget-stopped');
  });

  it('reads an answer with the fallback when its extraction fails, and goes on', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2 });
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => mentions(call.engine, true));
    engines.extractFor = () => new Error('the extractor is down');
    const context = contextOf(engines);
    // A failed extraction is a fault, not a spend error: the run is retried by the worker.
    await expect(runHandler(run, context)).rejects.toThrow('the extractor is down');
    const rows = await answersOf(run.id);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.every((row) => row.status === 'ok' && row.rawText !== null)).toBe(true);
  });
});

describe('resuming a run', () => {
  it('never asks again for an item that was paid for, after a lease was lost', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const lease = new AbortController();
    const first = new ScriptedEngines((call) => {
      if (call.questionId === questions[2]!.id) lease.abort(new Error('lease lost'));
      return mentions(call.engine, true);
    });
    await expect(runHandler(run, contextOf(first, { signal: lease.signal }))).rejects.toThrow(
      'lease lost',
    );
    const paid = await answersOf(run.id);
    expect(paid).toHaveLength(9);

    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    expect(await runHandler(run, contextOf(second))).toEqual({ outcome: 'done' });
    const askedAgain = new Set(second.asked.map((call) => `${call.questionId}:${call.engine}`));
    for (const row of paid) expect(askedAgain.has(`${row.questionId}:${row.engine}`)).toBe(false);
    expect(second.asked).toHaveLength(6);
    expect((await answersOf(run.id)).length).toBe(15);
    expect((await storedRun(run.id)).completedAnswers).toBe(15);
  });

  it('keeps the plan of the first writer and never raises it', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 4 });
    const run = await runOf(world);
    const first = new ScriptedEngines(() => spendError('service-cap'));
    await expect(runHandler(run, contextOf(first))).rejects.toBeInstanceOf(SpendLimitReachedError);
    const planned = await storedRun(run.id);
    expect(planned.plannedAnswers).toBe(12);
    // A question added meanwhile is created after the run started: it joins the next run.
    await seedQuestions(db.prisma, world.sites[0]!, {
      count: 3,
      createdFrom: new Date('2027-01-12T11:00:00Z'),
    });
    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    await runHandler(run, contextOf(second));
    expect((await storedRun(run.id)).plannedAnswers).toBe(12);
    expect(second.asked).toHaveLength(12);
  });

  it('resumes a deferred run and ends it only once', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2 });
    const run = await seedRun(db.prisma, world, world.sites[0]!, { status: 'deferred' });
    const engines = new ScriptedEngines((call) => mentions(call.engine, true));
    await runHandler(run, contextOf(engines));
    const finished = await storedRun(run.id);
    expect(finished.status).toBe('completed');
    const again = new ScriptedEngines(() => new Error('must not be asked'));
    expect(await runHandler(run, contextOf(again))).toMatchObject({ outcome: 'skipped' });
    expect(again.asked).toHaveLength(0);
    expect((await storedRun(run.id)).finishedAt?.toISOString()).toBe(
      finished.finishedAt?.toISOString(),
    );
  });
});

describe('other failures reach the worker', () => {
  it('throws a ledger-unavailable error so the worker retries, after writing what was paid', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) =>
      call.questionId === questions[1]!.id && call.engine === 'gemini'
        ? spendError('ledger-unavailable')
        : mentions(call.engine, true),
    );
    await expect(runHandler(run, contextOf(engines))).rejects.toMatchObject({
      limit: 'ledger-unavailable',
    });
    expect((await answersOf(run.id)).length).toBe(5);
    expect((await storedRun(run.id)).status).toBe('running');
  });

  it('prefers a budget stop to a deferral when both happen in one run', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => {
      if (call.questionId !== questions[0]!.id) return mentions(call.engine, true);
      return call.engine === 'chatgpt' ? spendError('budget') : spendError('service-cap');
    });
    expect(await runHandler(run, contextOf(engines))).toEqual({ outcome: 'done' });
    expect((await storedRun(run.id)).status).toBe('budget-stopped');
  });
});
