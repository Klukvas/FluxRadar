// The visibility-run handler on PostgreSQL: how a run ends when a call is cancelled,
// when the account loses its access mid-run, and when the job fails for good.

import { AiRequestCancelledError } from '@fluxradar/ai';
import { describe, expect, it } from 'vitest';

import type { TestDb } from '../../test-utils/test-db.ts';
import { MONITORING_JOB_MAX_ATTEMPTS } from '../queue/job-store.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { CancelledAfterReservationError } from './engines.ts';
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
import { seedQuestions, seedRunWorld } from './test-support.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useRunDb();

describe('a call cancelled after its slot was claimed', () => {
  it('gives the slot back when nothing was reserved', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 1 });
    const run = await runOf(world);
    const lease = new AbortController();
    const engines = new ScriptedEngines((call) => {
      if (call.engine !== 'chatgpt') return mentions(call.engine, true);
      lease.abort(new Error('lease lost'));
      return new Error('lease lost');
    });
    await expect(runHandler(run, contextOf(engines, { signal: lease.signal }))).rejects.toThrow(
      'lease lost',
    );

    const stored = await storedRun(run.id);
    const rows = await answersOf(run.id);
    expect(rows.map((row) => row.engine).sort()).toEqual(['gemini', 'perplexity']);
    // One slot per call that was sent; the cancelled one sent nothing.
    expect(stored.completedAnswers).toBe(2);
    expect(stored.status).toBe('running');
  });

  it('writes a failed, possibly billed answer when it was cancelled after the send, and the resume retries through the pool', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const lease = new AbortController();
    const cancelled = questions[0]!.id;
    const first = new ScriptedEngines((call) => {
      if (call.engine !== 'chatgpt' || call.questionId !== cancelled) {
        return mentions(call.engine, true);
      }
      lease.abort(new Error('lease lost'));
      return new CancelledAfterReservationError(new Error('lease lost'), {
        modelId: 'model-chatgpt',
        webSearch: true,
        costMicroUsd: 777,
      });
    });
    await expect(runHandler(run, contextOf(first, { signal: lease.signal }))).rejects.toThrow(
      'lease lost',
    );

    const afterFirst = (await answersOf(run.id)).find(
      (row) => row.engine === 'chatgpt' && row.questionId === cancelled,
    );
    expect(afterFirst).toMatchObject({ status: 'failed', attempt: 1, costMicroUsd: 777 });
    // The slot stays spent: the request may have reached the provider.
    expect((await storedRun(run.id)).completedAnswers).toBe(3);

    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    expect(await runHandler(run, contextOf(second))).toEqual({ outcome: 'done' });
    const retries = second.asked.filter(
      (call) => call.engine === 'chatgpt' && call.questionId === cancelled,
    );
    expect(retries.map((call) => call.attempt)).toEqual([2]);
    const finished = await storedRun(run.id);
    expect(finished.extraRequestsUsed).toBe(1);
    expect(finished.completedAnswers).toBe(15);
    expect(finished.status).toBe('completed');
  });

  it('gives the slot back when the reservation was already released, so the resume asks the item again', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 3 });
    const run = await runOf(world);
    const lease = new AbortController();
    const first = new ScriptedEngines((call) => {
      if (call.engine !== 'chatgpt') return mentions(call.engine, true);
      // A 429's release finished, then the lease was lost: the road throws the
      // cancellation as it is (nothing was billed), never the one that keeps the slot.
      lease.abort(new Error('lease lost'));
      return new Error('lease lost');
    });
    await expect(runHandler(run, contextOf(first, { signal: lease.signal }))).rejects.toThrow(
      'lease lost',
    );
    const afterFirst = await storedRun(run.id);
    expect(afterFirst.completedAnswers).toBe((await answersOf(run.id)).length);

    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    expect(await runHandler(run, contextOf(second))).toEqual({ outcome: 'done' });
    const finished = await storedRun(run.id);
    expect(finished.status).toBe('completed');
    expect(finished.completedAnswers).toBe(9);
    expect((await answersOf(run.id)).length).toBe(9);
    expect(await resultsOf(run.id)).toHaveLength(9);
  });

  it('is told apart by the error that carries the committed bound', () => {
    const error = new CancelledAfterReservationError(new Error('x'), {
      modelId: 'm',
      webSearch: false,
      costMicroUsd: 5,
    });
    expect(error).toBeInstanceOf(AiRequestCancelledError);
    expect(error.cause).toMatchObject({ message: 'x' });
  });
});

describe('access lost in the middle of a run', () => {
  it('ends the run as skipped, without telling the owner a budget ran out', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const alerter = new RecordingOwnerAlerter();
    const engines = new ScriptedEngines(async (call) => {
      if (call.questionId !== questions[1]!.id || call.engine !== 'chatgpt') {
        return mentions(call.engine, true);
      }
      // The subscription is refunded while the run is under way: the ledger then refuses.
      await db.prisma.subscription.update({
        where: { id: world.subscriptionId },
        data: { status: 'canceled' },
      });
      return spendError('blocked');
    });
    const outcome = await runHandler(run, contextOf(engines, { alerter }));

    expect(outcome).toMatchObject({ outcome: 'skipped' });
    const stored = await storedRun(run.id);
    expect(stored.status).toBe('skipped');
    expect(stored.statusReason).toMatch(/^no-access/);
    expect(alerter.alerts).toHaveLength(0);
    const rows = await answersOf(run.id);
    expect(rows.some((row) => row.status === 'budget-skipped')).toBe(false);
  });
});

describe('a job that fails for good', () => {
  async function faultedRun() {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) =>
      call.questionId === questions[1]!.id && call.engine === 'gemini'
        ? spendError('ledger-unavailable')
        : mentions(call.engine, true),
    );
    return { run, engines };
  }

  it('writes the results of the items it reached before it throws, on the last attempt', async () => {
    const { run, engines } = await faultedRun();
    await expect(
      runHandler(run, contextOf(engines), { attempts: MONITORING_JOB_MAX_ATTEMPTS }),
    ).rejects.toMatchObject({ limit: 'ledger-unavailable' });
    expect(await answersOf(run.id)).toHaveLength(5);
    expect(await resultsOf(run.id)).toHaveLength(5);
  });

  it('leaves the results to the retry on an earlier attempt', async () => {
    const { run, engines } = await faultedRun();
    await expect(runHandler(run, contextOf(engines), { attempts: 1 })).rejects.toMatchObject({
      limit: 'ledger-unavailable',
    });
    expect(await resultsOf(run.id)).toHaveLength(0);
  });

  it('writes nothing when its lease was lost: the run belongs to another worker now', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const lease = new AbortController();
    const engines = new ScriptedEngines((call) => {
      if (call.questionId !== questions[1]!.id || call.engine !== 'gemini') {
        return mentions(call.engine, true);
      }
      lease.abort(new Error('lease lost'));
      return spendError('ledger-unavailable');
    });
    await expect(
      runHandler(run, contextOf(engines, { signal: lease.signal }), {
        attempts: MONITORING_JOB_MAX_ATTEMPTS,
      }),
    ).rejects.toMatchObject({ limit: 'ledger-unavailable' });
    expect(await resultsOf(run.id)).toHaveLength(0);
  });
});
