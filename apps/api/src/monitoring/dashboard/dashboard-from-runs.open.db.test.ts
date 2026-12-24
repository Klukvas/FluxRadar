// The "N of M questions were asked" line and the latest-run notice on runs that did
// not end the clean way, read from rows the visibility-run handler really wrote: a
// run waiting for tomorrow's money, a run whose job failed half-way, a budget that
// ran out while re-asking, a bound violation, and a monthly run in front of a weekly one.

import { describe, expect, it } from 'vitest';

import type { TestDb } from '../../test-utils/test-db.ts';
import {
  answersOf,
  blockedError,
  clock,
  contextOf,
  mentions,
  proWorld,
  runHandler,
  runOf,
  ScriptedEngines,
  seedPreviousWeek,
  spendError,
  storedRun,
  useRunDb,
} from '../runs/visibility-job-harness.ts';
import { seedRun } from '../runs/test-support.ts';
import { createDashboardService } from './service.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useRunDb();

type World = Awaited<ReturnType<typeof proWorld>>['world'];

const dashboardOf = (world: World) =>
  createDashboardService({ prisma: db.prisma, now: clock.now, graceDays: 7 }).siteDashboard(
    world.accountId,
    world.sites[0]!.id,
  );

/** Last week's finished run, scheduled before the run under test so the runs table orders them. */
async function seedLastWeek(
  world: World,
  questions: readonly { readonly id: string }[],
  mentioned: boolean,
): Promise<void> {
  await seedPreviousWeek(
    world,
    questions.map((question) => question.id),
    mentioned,
  );
  await db.prisma.visibilityRun.updateMany({
    where: { monitoredSiteId: world.sites[0]!.id, periodKey: '2027-W01' },
    data: { scheduledFor: new Date('2027-01-04T10:00:00Z') },
  });
}

const ENGINE_COUNT = 3;

describe('a run that is waiting for the next day (deferred)', () => {
  it('says how far it got out of its plan and does not turn the dashboard empty', async () => {
    const { world, questions } = await proWorld(25);
    await seedLastWeek(world, questions, true);
    // The daily cap ends the run during question 16: 15 whole questions and two engines of the 16th.
    const stopAt = questions[15]!.id;
    const engines = new ScriptedEngines((call) =>
      call.questionId === stopAt && call.engine === 'gemini'
        ? spendError('service-cap')
        : mentions(call.engine, true),
    );
    const run = await runOf(world);
    await expect(runHandler(run, contextOf(engines))).rejects.toMatchObject({
      limit: 'service-cap',
    });
    // What the worker does with the run when it defers the job.
    await db.prisma.visibilityRun.update({
      where: { id: run.id },
      data: { status: 'deferred', statusReason: 'service-cap' },
    });
    expect(await answersOf(run.id)).toHaveLength(47);
    expect((await storedRun(run.id)).plannedAnswers).toBe(75);

    const dashboard = await dashboardOf(world);
    expect(dashboard.state).not.toBe('empty');
    expect(dashboard.runs[0]).toMatchObject({
      periodKey: '2027-W02',
      status: 'deferred',
      plannedQuestions: 25,
      askedQuestions: 16,
      stopReason: null,
      finishedAt: null,
    });
    expect(dashboard.usage.latestRun).toEqual(dashboard.runs[0]);
  });

  it('shows a run that has no plan yet as no questions planned, which the page reads as not started', async () => {
    const { world } = await proWorld(3);
    await runOf(world);
    const dashboard = await dashboardOf(world);
    expect(dashboard.runs[0]).toMatchObject({
      status: 'pending',
      plannedQuestions: 0,
      askedQuestions: 0,
    });
  });
});

describe('a run whose job failed half-way', () => {
  it('reads "5 of 10" from the plan and the questions it reached, not "5 of 5"', async () => {
    const { world, questions } = await proWorld(10);
    const unreached = new Set(questions.slice(5).map((question) => question.id));
    const engines = new ScriptedEngines((call) =>
      unreached.has(call.questionId)
        ? new Error('the provider fell over')
        : mentions(call.engine, true),
    );
    const run = await runOf(world);
    // The last attempt of the job: the handler writes what it paid for, then the worker fails the run.
    await expect(runHandler(run, contextOf(engines), { attempts: 3 })).rejects.toThrow(
      'the provider fell over',
    );
    await db.prisma.visibilityRun.update({
      where: { id: run.id },
      data: { status: 'failed', statusReason: 'job-failed', finishedAt: clock.now() },
    });
    const stored = await storedRun(run.id);
    expect(stored.modelIdsJson).toBe('{}');
    expect(stored.plannedAnswers).toBe(10 * ENGINE_COUNT);

    const dashboard = await dashboardOf(world);
    expect(dashboard.runs[0]).toMatchObject({
      status: 'failed',
      plannedQuestions: 10,
      askedQuestions: 5,
      stopReason: null,
    });
  });
});

describe('a budget that ran out', () => {
  it('counts every question as asked when only the re-asks were refused (D-C48)', async () => {
    const { world, questions } = await proWorld(10);
    // Last week said "not mentioned"; every first answer now says "mentioned": every item flips and wants a re-ask.
    await seedLastWeek(world, questions, false);
    const engines = new ScriptedEngines((call) =>
      call.attempt > 1 ? spendError('budget') : mentions(call.engine, true),
    );
    const run = await runOf(world);
    expect(await runHandler(run, contextOf(engines))).toEqual({ outcome: 'done' });
    expect(await storedRun(run.id)).toMatchObject({
      status: 'budget-stopped',
      statusReason: 'budget',
    });
    expect((await answersOf(run.id)).every((row) => row.attempt === 1)).toBe(true);

    const expected = {
      status: 'budget-stopped',
      plannedQuestions: 10,
      askedQuestions: 10,
      stopReason: 'allowance',
    };
    expect((await dashboardOf(world)).runs[0]).toMatchObject(expected);

    // A skipped re-ask written beside a stored first answer must not make its question "not asked".
    const first = (await answersOf(run.id))[0]!;
    await db.prisma.visibilityAnswer.create({
      data: {
        runId: run.id,
        questionId: first.questionId,
        accountId: first.accountId,
        engine: first.engine,
        provider: first.provider,
        modelId: first.modelId,
        attempt: 2,
        status: 'budget-skipped',
        answerHash: '',
        askedAt: clock.now(),
      },
    });
    expect((await dashboardOf(world)).runs[0]).toMatchObject(expected);
  });

  it('counts a question as not asked when an engine never got to it, and says the allowance ran out', async () => {
    const { world, questions } = await proWorld(5);
    const refused = new Set(questions.slice(3).map((question) => question.id));
    const engines = new ScriptedEngines((call) =>
      refused.has(call.questionId) ? spendError('budget') : mentions(call.engine, true),
    );
    const run = await runOf(world);
    expect(await runHandler(run, contextOf(engines))).toEqual({ outcome: 'done' });

    const dashboard = await dashboardOf(world);
    expect(dashboard.runs[0]).toMatchObject({
      status: 'budget-stopped',
      plannedQuestions: 5,
      askedQuestions: 3,
      stopReason: 'allowance',
    });
  });

  it('says a bound violation when the ledger blocked the budget after an answer cost too much', async () => {
    const { world, questions } = await proWorld(5);
    const blocked = new Set(questions.slice(2).map((question) => question.id));
    const engines = new ScriptedEngines((call) =>
      blocked.has(call.questionId) ? blockedError('bound-violation') : mentions(call.engine, true),
    );
    const run = await runOf(world);
    expect(await runHandler(run, contextOf(engines))).toEqual({ outcome: 'done' });
    expect((await storedRun(run.id)).statusReason).toBe('bound-violation');

    const dashboard = await dashboardOf(world);
    expect(dashboard.runs[0]).toMatchObject({
      status: 'budget-stopped',
      plannedQuestions: 5,
      askedQuestions: 2,
      stopReason: 'bound-violation',
    });
  });
});

describe('a refusal of the ledger that is not a bound violation', () => {
  it('lands as budget-stopped but is told as the allowance, not as a cost stop', async () => {
    const { world, questions } = await proWorld(5);
    const refused = new Set(questions.slice(2).map((question) => question.id));
    const engines = new ScriptedEngines((call) =>
      refused.has(call.questionId) ? blockedError('invalid-scope') : mentions(call.engine, true),
    );
    const run = await runOf(world);
    expect(await runHandler(run, contextOf(engines))).toEqual({ outcome: 'done' });
    expect((await storedRun(run.id)).statusReason).toBe('blocked');

    const dashboard = await dashboardOf(world);
    expect(dashboard.runs[0]).toMatchObject({
      status: 'budget-stopped',
      plannedQuestions: 5,
      askedQuestions: 2,
      stopReason: 'allowance',
    });
  });
});

describe('the latest run', () => {
  it('is the newest weekly run, so a pending monthly run does not hide a budget stop', async () => {
    const { world, questions } = await proWorld(4);
    const refused = new Set(questions.slice(2).map((question) => question.id));
    const engines = new ScriptedEngines((call) =>
      refused.has(call.questionId) ? spendError('budget') : mentions(call.engine, true),
    );
    const weekly = await runOf(world);
    expect(await runHandler(weekly, contextOf(engines))).toEqual({ outcome: 'done' });
    // The monthly run is scheduled later and has not started.
    await seedRun(db.prisma, world, world.sites[0]!, {
      cadence: 'monthly',
      scheduledFor: new Date(clock.now().getTime() + 3_600_000),
    });

    const dashboard = await dashboardOf(world);
    expect(dashboard.runs.map((run) => [run.cadence, run.status])).toEqual([
      ['monthly', 'pending'],
      ['weekly', 'budget-stopped'],
    ]);
    expect(dashboard.usage.latestRun).toEqual(dashboard.runs[1]);
    expect(dashboard.usage.latestRun).toMatchObject({ cadence: 'weekly', stopReason: 'allowance' });
  });

  it('is null when the site has only monthly runs', async () => {
    const { world } = await proWorld(2);
    await seedRun(db.prisma, world, world.sites[0]!, { cadence: 'monthly' });
    expect((await dashboardOf(world)).usage.latestRun).toBeNull();
  });
});
