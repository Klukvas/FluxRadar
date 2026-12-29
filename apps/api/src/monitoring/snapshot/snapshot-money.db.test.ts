// The guards that decide whether a snapshot's claims may be given back, and what a
// running job does when it is interrupted, switched off or overtaken.

import { expect, it, vi } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { describeDb } from '../../test-utils/test-db.ts';
import { fakeScript } from '../runs/fake-engines.ts';
import { CancelledAfterReservationError } from '../runs/engines.ts';
import {
  ScriptedEngines,
  answer,
  failedFree,
  type Respond,
} from '../runs/visibility-job-harness.ts';
import { handle } from './snapshot-job.ts';
import { readResults } from './snapshot-record.ts';
import {
  claimCounts,
  claimed,
  db,
  drain,
  queued,
  recorded,
  service,
  storedSnapshot,
  useSnapshotDb,
} from './snapshot-test-support.ts';

const scripted = (respond: Respond) => new ScriptedEngines(respond);
const questionOf = (questionId: string): number => Number(questionId.split(':').at(-1));
const NO_CLAIMS = { account: 0, domain: 0 };
const BOTH_CLAIMS = { account: 1, domain: 1 };

/** Every call fails before anything is billed. */
const nothingBilled = () => {
  const failing = { preBilling: 1, maybeBilled: 0, refused: 0 };
  return { ...fakeScript('steady'), failures: { chatgpt: failing, perplexity: failing } };
};

const cancelledAfterReservation = () =>
  new CancelledAfterReservationError(new Error('the claim was lost'), {
    modelId: 'model-chatgpt',
    webSearch: true,
    costMicroUsd: 500,
  });

describeDb('the free snapshot job: what was paid is never given back', () => {
  useSnapshotDb();

  it('marks the question it is asking before either engine is called', async () => {
    const { id } = await queued();
    const marks: (number | null)[] = [];
    const engines = scripted(async (call) => {
      marks.push(readResults((await storedSnapshot(id)).resultsJson).inFlight);
      return answer(call.engine);
    });

    await drain(recorded({ engines }).context);

    expect(marks.slice(0, 4)).toEqual([0, 0, 1, 1]);
  });

  it('keeps the claims when one engine billed and the other then threw', async () => {
    const { id } = await queued();
    const engines = scripted((call) =>
      call.engine === 'perplexity' ? new Error('a fault') : answer(call.engine),
    );
    const job = await claimed(3);

    await expect(handle(job, recorded({ engines }).context)).rejects.toThrow('a fault');

    expect((await storedSnapshot(id)).status).toBe('failed');
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('keeps the claims when a call was cancelled after its reservation', async () => {
    const { id } = await queued();
    // Cancelled by the provider's side: the job's own signal is not aborted.
    const engines = scripted((call) =>
      call.engine === 'chatgpt' ? cancelledAfterReservation() : failedFree(call.engine),
    );
    const job = await claimed();
    const first = recorded({ engines });
    await expect(handle(job, first.context)).rejects.toThrow('the claim was lost');

    const second = recorded({ script: nothingBilled() });
    await handle({ ...job, attempts: 2 }, second.context);

    expect((await storedSnapshot(id)).status).toBe('failed');
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('leaves the mark of an ask that was aborted', async () => {
    const { id } = await queued();
    const lease = new AbortController();
    const engines = scripted(() => {
      lease.abort();
      return new Error('the process is stopping');
    });
    const job = await claimed();

    const run = recorded({ engines, signal: lease.signal });
    await expect(handle(job, run.context)).rejects.toThrow('the process is stopping');

    expect(readResults((await storedSnapshot(id)).resultsJson).inFlight).toBe(0);
  });

  it('never repeats a request the provider rejected', async () => {
    await queued();
    const engines = scripted((call) => ({
      ...failedFree(call.engine),
      rejectedByProvider: true,
    }));

    await drain(recorded({ engines }).context);

    expect(engines.asked).toHaveLength(20);
  });
});

describeDb('the free snapshot job: interrupted and overtaken', () => {
  useSnapshotDb();

  it('leaves the snapshot open when an aborted job fails on its last attempt', async () => {
    const { id } = await queued();
    const lease = new AbortController();
    const engines = scripted(() => {
      lease.abort();
      return new Error('the process is stopping');
    });
    const job = await claimed(3);

    const run = recorded({ engines, signal: lease.signal });
    await expect(handle(job, run.context)).rejects.toThrow('the process is stopping');

    expect((await storedSnapshot(id)).status).toBe('running');
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });

  it('asks nothing more once its signal is aborted', async () => {
    await queued();
    const lease = new AbortController();
    const engines = scripted((call) => {
      if (questionOf(call.questionId) === 2) lease.abort();
      return answer(call.engine);
    });
    const job = await claimed();

    const run = recorded({ engines, signal: lease.signal });
    await expect(handle(job, run.context)).rejects.toThrow();

    expect(engines.asked).toHaveLength(6);
  });

  it('writes nothing over a snapshot that was finished while it was asking', async () => {
    const { id } = await queued();
    const engines = scripted(async (call) => {
      await db.prisma.visibilitySnapshot.update({ where: { id }, data: { status: 'failed' } });
      return answer(call.engine);
    });

    await drain(recorded({ engines }).context);

    const row = await storedSnapshot(id);
    expect(row.status).toBe('failed');
    expect(readResults(row.resultsJson).questions).toEqual([]);
    expect(engines.asked).toHaveLength(2);
  });

  it('reports a failure to finish and still raises the fault that ended the job', async () => {
    const { id } = await queued();
    let isGone = false;
    // One engine billed, so no write clears the mark: the next one is the finishing.
    const engines = scripted((call) => {
      if (call.engine === 'chatgpt') return answer(call.engine);
      isGone = true;
      return new Error('a fault');
    });
    const run = recorded({ engines });
    const report = vi.fn();
    const broken = new Proxy(db.prisma, {
      get: (target, key) =>
        key === '$transaction' && isGone
          ? () => Promise.reject(new Error('the database is gone'))
          : Reflect.get(target, key),
    });
    const context = { ...run.context, prisma: broken, logger: { ...silentLogger, error: report } };
    const job = await claimed(3);

    await expect(handle(job, context)).rejects.toThrow('a fault');

    expect(report).toHaveBeenCalledWith(
      'monitoring.snapshot-finish-failed',
      { snapshotId: id, error: 'Error: the database is gone' },
      expect.any(Error),
    );
  });
});

describeDb('the free snapshot job: switched off after it was queued', () => {
  useSnapshotDb();

  it('ends as paused without a paid call and gives both claims back', async () => {
    const { who, id } = await queued();
    const run = recorded();
    const job = await claimed();

    await handle(job, { ...run.context, snapshotEnabled: false });

    expect(run.generations).toHaveLength(0);
    expect(run.asked).toHaveLength(0);
    expect(run.scopes).toHaveLength(0);
    expect(await service().view(who.accountId, id)).toMatchObject({
      status: 'failed',
      statusReason: 'paused',
      finishedAt: expect.any(String),
    });
    expect(await claimCounts()).toEqual(NO_CLAIMS);
  });

  it('keeps what was already answered, and the claims that paid for it', async () => {
    const { id } = await queued();
    const lease = new AbortController();
    const engines = scripted((call) => {
      if (questionOf(call.questionId) === 0) return answer(call.engine);
      lease.abort();
      return new Error('the process is stopping');
    });
    const job = await claimed();
    const first = recorded({ engines, signal: lease.signal });
    await expect(handle(job, first.context)).rejects.toThrow('the process is stopping');

    const second = recorded();
    await handle({ ...job, attempts: 2 }, { ...second.context, snapshotEnabled: false });

    const row = await storedSnapshot(id);
    expect(row.status).toBe('partial');
    expect(readResults(row.resultsJson).statusReason).toBe('paused');
    expect(second.asked).toHaveLength(0);
    expect(await claimCounts()).toEqual(BOTH_CLAIMS);
  });
});
