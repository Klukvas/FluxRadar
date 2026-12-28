// A job the queue gave up on has no handler left to end its snapshot: the read and the
// scheduler's sweep do it, through the runtime the server builds.

import type { Prisma } from '@prisma/client';
import { expect, it, vi } from 'vitest';

import { silentLogger, type ApiLogger } from '../../http/logger.ts';
import { describeDb } from '../../test-utils/test-db.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { MONITORING_JOB_LEASE_MS, recoverExpiredJobs } from '../queue/job-store.ts';
import { ScriptedEngines, answer } from '../runs/visibility-job-harness.ts';
import { buildMonitoringRuntime, type MonitoringRuntime } from '../scheduler/timers.ts';
import { finishSnapshot } from './snapshot-finish.ts';
import { handle, saveProgress } from './snapshot-job.ts';
import { EMPTY_RESULTS, readResults } from './snapshot-record.ts';
import {
  claimCounts,
  claimed,
  clock,
  db,
  post,
  queued,
  recorded,
  service,
  snapshotEnv,
  storedJob,
  storedSnapshot,
  useSnapshotDb,
} from './snapshot-test-support.ts';

const NO_CLAIMS = { account: 0, domain: 0 };
const BOTH_CLAIMS = { account: 1, domain: 1 };

/** The workers stop on their last attempt: the leases run out and the queue gives up. */
async function loseForGood(...snapshotIds: string[]): Promise<void> {
  await db.prisma.monitoringJob.updateMany({
    where: { refId: { in: snapshotIds } },
    data: { attempts: 3 },
  });
  clock.advanceMs(MONITORING_JOB_LEASE_MS + 1_000);
  await recoverExpiredJobs(db.prisma, clock.now());
  for (const id of snapshotIds) expect((await storedJob(id)).status).toBe('failed');
}

const putResults = (id: string, resultsJson: string) =>
  db.prisma.visibilitySnapshot.update({ where: { id }, data: { resultsJson } });

function runtimeWith(
  env: Record<string, string> = {},
  logger: ApiLogger = silentLogger,
): MonitoringRuntime {
  const runtime = buildMonitoringRuntime({
    prisma: db.prisma,
    now: clock.now,
    env: snapshotEnv(env),
    logger,
    alerter: new RecordingOwnerAlerter(),
  });
  if (runtime === null) throw new Error('no runtime was built');
  return runtime;
}

/** Runs the job, answers the first `answered` questions, and kills the worker on the next. */
async function killedAfter(snapshotId: string, answered: number): Promise<void> {
  const lease = new AbortController();
  const engines = new ScriptedEngines((call) => {
    if (Number(call.questionId.split(':').at(-1)) < answered) return answer(call.engine);
    lease.abort();
    return new Error('the worker was killed');
  });
  const job = await claimed();
  const run = recorded({ engines, signal: lease.signal });
  await expect(handle(job, run.context)).rejects.toThrow('the worker was killed');
  await loseForGood(snapshotId);
}

/** One answered question as the row stores it. */
const answeredQuestion = (answerCostMicroUsd: number) => ({
  index: 0,
  answerCostMicroUsd,
  answers: [
    {
      engine: 'chatgpt',
      modelId: 'model-chatgpt',
      outcome: 'mentioned',
      position: 1,
      businesses: [],
      domains: [],
    },
  ],
});

/** Holds until another connection waits for a lock inside a statement like `statement`. */
async function untilWaiting(statement: string): Promise<void> {
  await vi.waitFor(async () => {
    const [row] = await db.prisma.$queryRaw<Array<{ waiting: number }>>`
      SELECT count(*)::int AS "waiting" FROM pg_stat_activity
      WHERE "datname" = current_database() AND "wait_event_type" = 'Lock'
        AND "query" LIKE ${statement}`;
    expect(row?.waiting).toBeGreaterThan(0);
  });
}

/** A client whose transaction does all its work and then waits to be let go to commit. */
function heldBeforeCommit() {
  let finishWork = (): void => undefined;
  let release = (): void => undefined;
  const worked = new Promise<void>((resolve) => (finishWork = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const hold = (work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
    db.prisma.$transaction(async (tx) => {
      const result = await work(tx);
      finishWork();
      await released;
      return result;
    });
  const prisma = new Proxy(db.prisma, {
    get: (target, key) => (key === '$transaction' ? hold : Reflect.get(target, key)),
  });
  return { prisma, worked, release: () => release() };
}

describeDb('the free snapshot whose job died', () => {
  useSnapshotDb();

  it('is left alone while its job is still waiting', async () => {
    const { who, id } = await queued();

    expect(await service().view(who.accountId, id)).toMatchObject({ status: 'queued' });
    await runtimeWith().sweeps.run();

    expect((await storedSnapshot(id)).status).toBe('queued');
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('is partial on read, keeping the claims that paid for its answers', async () => {
    const { who, id } = await queued();
    await killedAfter(id, 1);

    const view = await service().view(who.accountId, id);

    expect(view).toMatchObject({ status: 'partial', finishedAt: clock.now().toISOString() });
    expect((await storedSnapshot(id)).status).toBe('partial');
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('keeps the claims of an answer even if no cost was recorded for it', async () => {
    const { who, id } = await queued();
    await claimed();
    await putResults(id, JSON.stringify({ ...EMPTY_RESULTS, questions: [answeredQuestion(0)] }));
    await loseForGood(id);

    expect(await service().view(who.accountId, id)).toMatchObject({ status: 'partial' });
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('is completed when every answer had been stored', async () => {
    const { who, id } = await queued();
    const run = recorded({ engines: new ScriptedEngines((call) => answer(call.engine)) });
    await handle(await claimed(), run.context);
    // As the row is if the worker dies between the last answer and the finishing write.
    const { resultsJson } = await storedSnapshot(id);
    await db.prisma.visibilitySnapshot.update({
      where: { id },
      data: {
        status: 'running',
        resultsJson: JSON.stringify({ ...readResults(resultsJson), finishedAt: null }),
      },
    });
    await loseForGood(id);

    const view = await service().view(who.accountId, id);

    expect(view).toMatchObject({ status: 'completed', statusReason: null });
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('is not dead while a worker holds its job', async () => {
    const { who, id } = await queued();
    await claimed();

    expect(await service().view(who.accountId, id)).toMatchObject({ status: 'queued' });
    expect(await service().state(who.accountId)).toMatchObject({
      accountClaimed: true,
      snapshot: { status: 'queued' },
    });

    expect((await storedSnapshot(id)).status).toBe('queued');
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('waits for a save already under way and keeps the claims of its question', async () => {
    const { id } = await queued();
    const job = await claimed();
    await db.prisma.visibilitySnapshot.update({ where: { id }, data: { status: 'running' } });
    const held = heldBeforeCommit();

    // The worker has marked its question and not committed when the finisher starts.
    const saving = saveProgress(held.prisma, job, id, {
      results: { ...EMPTY_RESULTS, inFlight: 0 },
    });
    await held.worked;
    const finishing = finishSnapshot({ prisma: db.prisma, now: clock.now }, id);
    await untilWaiting('%FOR NO KEY UPDATE%');
    held.release();

    await expect(saving).resolves.toBe(true);
    await finishing;
    const row = await storedSnapshot(id);
    expect(row.status).toBe('failed');
    expect(readResults(row.resultsJson).unsettled).toBe(true);
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('refuses a save that waited for it to commit, before anything is asked', async () => {
    const { id } = await queued();
    const job = await claimed();
    const held = heldBeforeCommit();
    const run = recorded();

    const finishing = finishSnapshot({ prisma: held.prisma, now: clock.now }, id);
    await held.worked;
    const running = handle(job, run.context);
    await untilWaiting('UPDATE%"VisibilitySnapshot"%');
    held.release();

    await finishing;
    await expect(running).resolves.toEqual({ outcome: 'done' });
    expect((await storedSnapshot(id)).status).toBe('failed');
    expect(run.generations).toHaveLength(0);
    expect(run.asked).toHaveLength(0);
  });

  it('is left as it ended when it is finished a second time', async () => {
    const { id } = await queued();
    await db.prisma.visibilitySnapshot.update({
      where: { id },
      data: {
        status: 'partial',
        resultsJson: JSON.stringify({ ...EMPTY_RESULTS, finishedAt: '2027-01-19T10:00:00.000Z' }),
      },
    });
    const before = await storedSnapshot(id);

    await finishSnapshot({ prisma: db.prisma, now: clock.now }, id);

    expect(await storedSnapshot(id)).toEqual(before);
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('gives both claims back when nothing was answered, already in the same read', async () => {
    const { who, id } = await queued();
    await claimed();
    await loseForGood(id);

    const state = await service().state(who.accountId);

    expect(state).toMatchObject({ accountClaimed: false, snapshot: { id, status: 'failed' } });
    expect(await claimCounts()).toEqual(NO_CLAIMS);
    await expect(post(who)).resolves.toMatchObject({ status: 'queued' });
  });

  it('keeps the claims when a question was in flight', async () => {
    const { who, id } = await queued();
    await claimed();
    await putResults(id, JSON.stringify({ ...EMPTY_RESULTS, inFlight: 0 }));
    await loseForGood(id);

    expect(await service().view(who.accountId, id)).toMatchObject({ status: 'failed' });
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('is finished by the scheduler sweep without anyone reading it', async () => {
    const { id } = await queued();
    await claimed();
    await loseForGood(id);

    await runtimeWith().sweeps.run();

    expect((await storedSnapshot(id)).status).toBe('failed');
    expect(await claimCounts()).toEqual(NO_CLAIMS);
  });

  it('keeps what the sweep finds answered, as a partial result', async () => {
    const { id } = await queued();
    await killedAfter(id, 3);

    await runtimeWith().sweeps.run();

    const row = await storedSnapshot(id);
    const results = readResults(row.resultsJson);
    expect(row.status).toBe('partial');
    expect(results).toMatchObject({
      statusReason: 'providers',
      finishedAt: clock.now().toISOString(),
    });
    expect(results.questions).toHaveLength(3);
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('does not let one unreadable row hold back the others', async () => {
    const broken = await queued();
    const healthy = await queued();
    await claimed();
    await claimed();
    await putResults(broken.id, 'not json');
    await loseForGood(broken.id, healthy.id);
    const report = vi.fn();

    await runtimeWith({}, { ...silentLogger, error: report }).sweeps.run();

    expect((await storedSnapshot(healthy.id)).status).toBe('failed');
    expect(report).toHaveBeenCalledWith(
      'monitoring.snapshot-sweep-failed',
      expect.objectContaining({ snapshotId: broken.id }),
      expect.anything(),
    );
  });

  it('is never asked by the runtime while the snapshot is switched off', async () => {
    const { id } = await queued();

    await runtimeWith({ MONITORING_SNAPSHOT_ENABLED: 'false' }).worker.drain();

    const row = await storedSnapshot(id);
    expect(row).toMatchObject({ status: 'failed', costMicroUsd: 0 });
    expect(await db.prisma.serviceBudgetDay.count()).toBe(0);
    expect(await claimCounts()).toEqual(NO_CLAIMS);
  });
});
