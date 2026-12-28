// A job the queue gave up on has no handler left to end its snapshot: the read and the
// scheduler's sweep do it, through the runtime the server builds.

import { expect, it, vi } from 'vitest';

import { silentLogger, type ApiLogger } from '../../http/logger.ts';
import { describeDb } from '../../test-utils/test-db.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { MONITORING_JOB_LEASE_MS, recoverExpiredJobs } from '../queue/job-store.ts';
import { ScriptedEngines, answer } from '../runs/visibility-job-harness.ts';
import { buildMonitoringRuntime, type MonitoringRuntime } from '../scheduler/timers.ts';
import { handle } from './snapshot-job.ts';
import { EMPTY_RESULTS } from './snapshot-record.ts';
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

describeDb('the free snapshot whose job died', () => {
  useSnapshotDb();

  it('is left alone while its job is still waiting', async () => {
    const { who, id } = await queued();

    expect(await service().view(who.accountId, id)).toMatchObject({ status: 'queued' });
    await runtimeWith().sweeps.run();

    expect((await storedSnapshot(id)).status).toBe('queued');
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('is failed on read, keeping the claims that paid for its answers', async () => {
    const { who, id } = await queued();
    const lease = new AbortController();
    const engines = new ScriptedEngines((call) => {
      if (call.questionId.endsWith(':0')) return answer(call.engine);
      lease.abort();
      return new Error('the worker was killed');
    });
    const job = await claimed();
    const run = recorded({ engines, signal: lease.signal });
    await expect(handle(job, run.context)).rejects.toThrow('the worker was killed');
    await loseForGood(id);

    const view = await service().view(who.accountId, id);

    expect(view).toMatchObject({ status: 'failed', finishedAt: clock.now().toISOString() });
    expect((await storedSnapshot(id)).status).toBe('failed');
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
