// A worker whose lease ran out may not know it yet. Once its job is requeued, taken over
// or failed, it writes nothing and pays for nothing.

import type { Prisma } from '@prisma/client';
import { expect, it, vi } from 'vitest';

import { describeDb } from '../../test-utils/test-db.ts';
import { MONITORING_JOB_LEASE_MS, recoverExpiredJobs } from '../queue/job-store.ts';
import { ScriptedEngines, answer, type Respond } from '../runs/visibility-job-harness.ts';
import { finishSnapshot } from './snapshot-finish.ts';
import { handle, saveProgress } from './snapshot-job.ts';
import { EMPTY_RESULTS, readResults } from './snapshot-record.ts';
import {
  claimCounts,
  claimed,
  clock,
  db,
  queued,
  recorded,
  storedSnapshot,
  useSnapshotDb,
} from './snapshot-test-support.ts';

const BOTH_CLAIMS = { account: 1, domain: 1 };
const MARKED = { ...EMPTY_RESULTS, inFlight: 0 };

/** The lease runs out and another worker takes the job over. */
async function takeOver() {
  clock.advanceMs(MONITORING_JOB_LEASE_MS + 1_000);
  await recoverExpiredJobs(db.prisma, clock.now());
  return claimed();
}

/** A snapshot whose first worker is stale: the second one has marked its question. */
async function takenOver() {
  const { id } = await queued();
  const stale = await claimed();
  const fresh = await takeOver();
  await expect(saveProgress(db.prisma, fresh, id, { results: MARKED })).resolves.toBe(true);
  return { id, stale, fresh, before: await storedSnapshot(id) };
}

type Work = (tx: Prisma.TransactionClient) => Promise<unknown>;

type Run = (work: Work, options?: Parameters<typeof db.prisma.$transaction>[1]) => Promise<unknown>;

/** The test database, with `run` in place of its interactive transactions. */
function clientRunning(run: Run) {
  return new Proxy(db.prisma, {
    get: (target, key) => (key === '$transaction' ? run : Reflect.get(target, key)),
  });
}

/** Every transaction keeps its own options and runs through `around`. */
function clientWhoseTransactions(
  around: (tx: Prisma.TransactionClient, work: Work) => Promise<unknown>,
) {
  return clientRunning((work, options) =>
    db.prisma.$transaction((tx) => around(tx, work), options),
  );
}

/** Calls `afterwards` once each transaction is committed, with nothing left locked. */
function clientThatAfterEachCommit(afterwards: () => Promise<void>) {
  return clientRunning(async (work, options) => {
    const result = await db.prisma.$transaction(work, options);
    await afterwards();
    return result;
  });
}

describeDb('the free snapshot: a stale worker', () => {
  useSnapshotDb();

  it('saves nothing and leaves the mark of the worker that took over', async () => {
    const { id, stale, before } = await takenOver();

    await expect(saveProgress(db.prisma, stale, id, { results: EMPTY_RESULTS })).resolves.toBe(
      false,
    );

    expect(await storedSnapshot(id)).toEqual(before);
  });

  it('keeps a recovery waiting until the write it allowed is committed', async () => {
    const { id } = await queued();
    const job = await claimed();
    let recovering: Promise<unknown> = Promise.resolve();
    const slow = clientWhoseTransactions(async (tx, work) => {
      const result = await work(tx);
      clock.advanceMs(MONITORING_JOB_LEASE_MS + 1_000);
      recovering = recoverExpiredJobs(db.prisma, clock.now());
      await vi.waitFor(async () => {
        const [row] = await db.prisma.$queryRaw<Array<{ waiting: number }>>`
          SELECT count(*)::int AS "waiting" FROM pg_stat_activity
          WHERE "datname" = current_database() AND "wait_event_type" = 'Lock'
            AND "query" LIKE '%"MonitoringJob"%FOR UPDATE%'`;
        expect(row?.waiting).toBeGreaterThan(0);
      });
      return result;
    });

    await expect(saveProgress(slow, job, id, { results: MARKED })).resolves.toBe(true);
    await expect(recovering).resolves.toEqual({ requeued: 1, failed: 0 });
  });

  it('holds its claim whatever time zone the database session is in', async () => {
    const { id } = await queued();
    const job = await claimed();
    const zoned = clientWhoseTransactions(async (tx, work) => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Europe/Kyiv'`;
      return work(tx);
    });

    await expect(saveProgress(zoned, job, id, { results: MARKED })).resolves.toBe(true);
  });

  // Prisma closes an interactive transaction after 5 s unless it is told otherwise.
  it('keeps a paid answer when its transaction is slower than the default limit', async () => {
    const { id } = await queued();
    const job = await claimed();
    const slow = clientWhoseTransactions(async (tx, work) => {
      await new Promise((resolve) => setTimeout(resolve, 5_500));
      return work(tx);
    });

    await expect(saveProgress(slow, job, id, { results: MARKED })).resolves.toBe(true);
  }, 20_000);

  it('saves nothing once its job is no longer claimed', async () => {
    const { id } = await queued();
    const job = await claimed();
    await db.prisma.monitoringJob.update({ where: { id: job.id }, data: { status: 'failed' } });

    await expect(saveProgress(db.prisma, job, id, { results: MARKED })).resolves.toBe(false);

    expect((await storedSnapshot(id)).status).toBe('queued');
  });

  it('ends nothing', async () => {
    const { id, stale, before } = await takenOver();

    await finishSnapshot({ prisma: db.prisma, now: clock.now }, id, { claim: stale });

    expect(await storedSnapshot(id)).toEqual(before);
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('pays for no generation', async () => {
    const { id, stale, before } = await takenOver();
    const run = recorded();

    await expect(handle(stale, run.context)).resolves.toEqual({ outcome: 'done' });

    expect(run.generations).toHaveLength(0);
    expect(run.asked).toHaveLength(0);
    expect(run.scopes).toHaveLength(0);
    expect(await storedSnapshot(id)).toEqual(before);
  });

  it('asks nothing when the job is taken over before its first question is marked', async () => {
    const { id } = await queued();
    const job = await claimed();
    const run = recorded();
    let afterTakeover: Awaited<ReturnType<typeof storedSnapshot>> | null = null;
    // The commit that stored the questions is the generation save; the mark comes next.
    const prisma = clientThatAfterEachCommit(async () => {
      if (afterTakeover !== null) return;
      const stored = await storedSnapshot(id);
      if (!stored.questionsJson?.includes('"questions":["')) return;
      await takeOver();
      afterTakeover = await storedSnapshot(id);
    });

    await expect(handle(job, { ...run.context, prisma })).resolves.toEqual({ outcome: 'done' });

    expect(afterTakeover).not.toBeNull();
    expect(run.generations).toHaveLength(1);
    expect(run.asked).toHaveLength(0);
    expect(await storedSnapshot(id)).toEqual(afterTakeover);
    expect(readResults((await storedSnapshot(id)).resultsJson).inFlight).toBeNull();
  });

  it('does not end a snapshot as paused', async () => {
    const { id, stale, before } = await takenOver();

    await handle(stale, { ...recorded().context, snapshotEnabled: false });

    expect(await storedSnapshot(id)).toEqual(before);
  });

  /** Runs the job; the lease is lost while the first question is being asked. */
  async function overtakenMidAsk(reply: Respond, attempts?: number) {
    const { id } = await queued();
    const job = await claimed(attempts);
    let taking: Promise<unknown> | null = null;
    const engines = new ScriptedEngines(async (call, nth) => {
      taking ??= takeOver();
      await taking;
      return reply(call, nth);
    });
    return { id, job, engines, run: recorded({ engines }) };
  }

  it('records no answer it got and does not close the snapshot after it', async () => {
    const { id, job, engines, run } = await overtakenMidAsk((call) => answer(call.engine));

    await expect(handle(job, run.context)).resolves.toEqual({ outcome: 'done' });

    const row = await storedSnapshot(id);
    expect(row.status).toBe('running');
    expect(readResults(row.resultsJson)).toMatchObject({ inFlight: 0, questions: [] });
    expect(engines.asked).toHaveLength(2);
  });

  it('does not close the snapshot after failing on its last attempt', async () => {
    const { id, job, run } = await overtakenMidAsk(() => new Error('a fault'), 3);

    await expect(handle(job, run.context)).rejects.toThrow('a fault');

    const row = await storedSnapshot(id);
    expect(row.status).toBe('running');
    expect(readResults(row.resultsJson).inFlight).toBe(0);
  });
});
