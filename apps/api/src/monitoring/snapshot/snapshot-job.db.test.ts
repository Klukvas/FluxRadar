// The snapshot job on fake engines: what is asked and paid, and how it ends.

import { expect, it } from 'vitest';

import { describeDb } from '../../test-utils/test-db.ts';
import { deleteMonitoringData } from '../data-deletion.ts';
import { claimNextJob } from '../queue/job-store.ts';
import { fakeScript, type FakeEngineScript } from '../runs/fake-engines.ts';
import {
  BRAND_TEXT,
  ScriptedEngines,
  answer,
  failedBilled,
  failedFree,
  spendError,
  type Respond,
} from '../runs/visibility-job-harness.ts';
import {
  candidate,
  claimCounts,
  clock,
  db,
  drain,
  post,
  recorded,
  service,
  storedJob,
  storedSnapshot,
  useSnapshotDb,
  type Recorded,
} from './snapshot-test-support.ts';
import { handle } from './snapshot-job.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Every share of each engine's calls fails the given way. */
function allCalls(way: 'preBilling' | 'maybeBilled'): FakeEngineScript {
  const failing = { preBilling: 0, maybeBilled: 0, refused: 0, [way]: 1 };
  return { ...fakeScript('steady'), failures: { chatgpt: failing, perplexity: failing } };
}

const questionOf = (questionId: string): number => Number(questionId.split(':').at(-1));
const scripted = (respond: Respond) => new ScriptedEngines(respond);
const allAnswer: Respond = (call) => answer(call.engine);

async function queued() {
  const who = await candidate();
  const view = await post(who);
  return { who, id: view.id };
}

/** Runs the queued job once through the worker and reads what it left. */
async function ran(run: Recorded, id: string) {
  await drain(run.context);
  const row = await storedSnapshot(id);
  const accountId = row.accountId;
  return { row, view: await service().view(accountId, id), job: await storedJob(id) };
}

async function claimed(attempts?: number) {
  const job = await claimNextJob(db.prisma, clock.now(), ['visibility-snapshot']);
  if (job === null) throw new Error('no snapshot job is due');
  return attempts === undefined ? job : { ...job, attempts };
}

const outcomes = (view: { questions: { results: { outcome: string }[] }[] }) =>
  view.questions.flatMap((question) => question.results.map((result) => result.outcome));
const NO_CLAIMS = { account: 0, domain: 0 };
const BOTH_CLAIMS = { account: 1, domain: 1 };

describeDb('the free snapshot job: what is asked and paid', () => {
  useSnapshotDb();

  it('asks ten questions of ChatGPT and Perplexity on the snapshot budget only', async () => {
    const { id } = await queued();
    const run = recorded();

    const { row, view } = await ran(run, id);

    expect(row.status).toBe('completed');
    expect(view.questions).toHaveLength(10);
    expect(run.asked).toHaveLength(20);
    expect(new Set(run.asked.map((call) => call.engine))).toEqual(
      new Set(['chatgpt', 'perplexity']),
    );
    expect(run.generations).toHaveLength(1);
    expect(new Set(run.scopes.map((scope) => scope.kind))).toEqual(new Set(['snapshot']));
    const days = await db.prisma.serviceBudgetDay.findMany({ orderBy: { kind: 'asc' } });
    expect(days.map((day) => [day.kind, Number(day.committedMicroUsd)])).toEqual([
      ['all', row.costMicroUsd],
      ['snapshot', row.costMicroUsd],
    ]);
    expect(await db.prisma.monitoringBudget.count()).toBe(0);
    expect(await db.prisma.extractionCache.count()).toBe(0);
  });

  it('stores no answer text', async () => {
    const { id } = await queued();
    const engines = scripted((call) =>
      answer(call.engine, { text: `${BRAND_TEXT} zq-canary-7431` }),
    );

    const { row, view } = await ran(recorded({ engines }), id);

    expect(row.status).toBe('completed');
    expect(`${row.resultsJson}${row.questionsJson}`).not.toContain('zq-canary');
    expect(JSON.stringify(view)).not.toContain('zq-canary');
  });

  it('asks again only after a failure that billed nothing, and only once', async () => {
    const { id } = await queued();
    const engines = scripted((call) => {
      if (questionOf(call.questionId) === 0) return failedFree(call.engine);
      if (questionOf(call.questionId) === 1) return failedBilled(call.engine);
      return answer(call.engine);
    });

    const { row } = await ran(recorded({ engines }), id);

    expect(engines.asked.filter((call) => questionOf(call.questionId) === 0)).toHaveLength(4);
    expect(engines.asked.filter((call) => questionOf(call.questionId) === 1)).toHaveLength(2);
    expect(row.status).toBe('partial');
  });

  it('resumes after a lost lease without a second generation or a finished question', async () => {
    const { id } = await queued();
    const lease = new AbortController();
    const interrupted = scripted((call) => {
      if (questionOf(call.questionId) < 3) return answer(call.engine);
      lease.abort();
      return new Error('the claim was lost');
    });
    const first = recorded({ engines: interrupted, signal: lease.signal });
    const job = await claimed();
    await expect(handle(job, first.context)).rejects.toThrow('the claim was lost');
    expect((await storedSnapshot(id)).status).toBe('running');

    const second = recorded({ engines: scripted(allAnswer) });
    await handle({ ...job, attempts: 2 }, second.context);

    expect(second.generations).toHaveLength(0);
    expect(second.asked.map((call) => questionOf(call.input.questionId)).sort()).not.toContain(2);
    expect(second.asked).toHaveLength(14);
    expect((await storedSnapshot(id)).status).toBe('completed');
  });

  it('keeps the claims when a question was interrupted and nothing else answered', async () => {
    const { id } = await queued();
    const run = recorded({ script: allCalls('preBilling') });
    const stored = await storedSnapshot(id);
    await db.prisma.visibilitySnapshot.update({
      where: { id },
      data: {
        resultsJson: JSON.stringify({
          version: 1,
          statusReason: null,
          finishedAt: null,
          inFlight: 0,
          unsettled: false,
          budgetStopped: false,
          questions: [],
        }),
        questionsJson: stored.questionsJson,
      },
    });

    const { row } = await ran(run, id);

    expect(row.status).toBe('failed');
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });
});

describeDb('the free snapshot job: how it ends early', () => {
  useSnapshotDb();

  it('ends partial when the snapshot budget runs out after four questions', async () => {
    const { id } = await queued();
    const engines = scripted((call) =>
      questionOf(call.questionId) < 4 ? answer(call.engine) : spendError('budget'),
    );

    const { row, view, job } = await ran(recorded({ engines }), id);

    expect(row.status).toBe('partial');
    expect(view.statusReason).toBe('budget');
    expect(outcomes(view).filter((outcome) => outcome === 'no-answer')).toHaveLength(12);
    expect(engines.asked).toHaveLength(10);
    expect(job.status).toBe('done');
  });

  it('counts an answer whose extraction had no money, and stops there', async () => {
    const { id } = await queued();
    const engines = scripted(allAnswer);
    engines.extractFor = () => spendError('budget');

    const { row, view } = await ran(recorded({ engines }), id);

    expect(row.status).toBe('partial');
    expect(view.statusReason).toBe('budget');
    expect(engines.asked).toHaveLength(2);
  });

  it('frees both claims when every call failed before billing', async () => {
    const { who, id } = await queued();

    const { row, view } = await ran(recorded({ script: allCalls('preBilling') }), id);

    expect(row.status).toBe('failed');
    expect(view.statusReason).toBe('providers');
    expect(await claimCounts()).toEqual(NO_CLAIMS);
    clock.advanceMs(DAY_MS);
    await expect(post(who)).resolves.toMatchObject({ status: 'queued' });
  });

  it('keeps both claims when the calls timed out and were settled at their bound', async () => {
    const { id } = await queued();

    const { row, view } = await ran(recorded({ script: allCalls('maybeBilled') }), id);

    expect(row.status).toBe('failed');
    expect(view.statusReason).toBe('providers');
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('does not defer on a service cap during generation: failed, claims freed', async () => {
    const { id } = await queued();
    const before = await storedJob(id);

    const { row, view, job } = await ran(recorded({ serviceCapMicroUsd: 1 }), id);

    expect(row.status).toBe('failed');
    expect(view.statusReason).toBe('budget');
    expect(job.status).toBe('done');
    expect(job.notBefore).toEqual(before.notBefore);
    expect(await claimCounts()).toEqual(NO_CLAIMS);
  });

  it('does not defer on a service cap during the asks', async () => {
    const { id } = await queued();
    const engines = scripted((call) =>
      questionOf(call.questionId) < 2 ? answer(call.engine) : spendError('service-cap'),
    );

    const { row, view, job } = await ran(recorded({ engines }), id);

    expect(row.status).toBe('partial');
    expect(view.statusReason).toBe('budget');
    expect(job.status).toBe('done');
  });

  it('fails with generation when no question could be written', async () => {
    const { id } = await queued();
    const run = recorded();
    const context = { ...run.context, snapshotGeneration: undefined };

    await drain(context);

    expect((await storedSnapshot(id)).status).toBe('failed');
    expect((await service().state((await storedSnapshot(id)).accountId)).snapshot).toMatchObject({
      statusReason: 'generation',
    });
    expect(run.asked).toHaveLength(0);
    expect(await claimCounts()).toEqual(NO_CLAIMS);
  });

  it('leaves no open snapshot behind a throw on the last attempt', async () => {
    const { id } = await queued();
    const broken = recorded({ engines: scripted(() => new Error('a fault')) });
    const job = await claimed(1);
    await expect(handle(job, broken.context)).rejects.toThrow('a fault');
    expect((await storedSnapshot(id)).status).toBe('running');

    await expect(handle({ ...job, attempts: 3 }, broken.context)).rejects.toThrow('a fault');

    expect((await storedSnapshot(id)).status).toBe('failed');
    expect(await claimCounts()).toEqual(NO_CLAIMS);
  });

  it('skips the job of a deleted account', async () => {
    const { who } = await queued();
    const job = await claimed();
    await db.prisma.$transaction((tx) => deleteMonitoringData(tx, who.accountId));
    const run = recorded();

    await expect(handle(job, run.context)).resolves.toEqual({
      outcome: 'skipped',
      reason: 'snapshot-missing',
    });
    expect(run.generations).toHaveLength(0);
  });
});
