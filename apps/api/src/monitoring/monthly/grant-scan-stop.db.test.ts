// The scheduler's emergency stop and a grant scan that is already queued: it waits, unclaimed
// and unspent, and runs with its ledger once a process without the stop takes the queue.

import { MockMailer } from '../../email/mailer.ts';
import { silentLogger } from '../../http/logger.ts';
import { claimNextJob } from '../../orchestrator/claim.ts';
import type { WorkerDeps } from '../../orchestrator/deps.ts';
import { processPendingJobs, processScan } from '../../orchestrator/worker.ts';
import { voidPeriodGrants } from '../../subscriptions/payment-refund.ts';
import {
  createTestDb,
  seedAccountWithProfile,
  seedScan,
  type TestDb,
} from '../../test-utils/test-db.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { withGrantScanWorkerDeps } from '../server-wiring.ts';
import { SearchCapEnforcingProvider } from './fake-search-cap-provider.ts';
import {
  fixtureSite,
  grantRunDeps,
  queueGrantScan,
  RecordingProvider,
} from './grant-run-support.ts';
import { MONTH_NOW } from './test-support.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MONITORING_ON = {
  MONITORING_ENABLED: 'true',
  MONITORING_OWNER_ALERT_EMAIL: 'owner@example.com',
};
const STOPPED = { ...MONITORING_ON, MONITORING_SCHEDULER_ENABLED: 'false' };

let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.cleanup();
});

/** The worker a server builds: no ledger of its own, only what the grant-scan wiring adds. */
function serverWorker(env: Record<string, string>) {
  const provider = new RecordingProvider();
  const fetcher = vi.fn(fixtureSite);
  const base: WorkerDeps = {
    ...grantRunDeps(db.prisma, new SearchCapEnforcingProvider(provider)),
    grantSpend: undefined,
  };
  const deps = withGrantScanWorkerDeps(
    { ...base, crawl: { fetcher } },
    {
      plan: monitoringRuntimePlan(env),
      prisma: db.prisma,
      now: () => MONTH_NOW,
      logger: silentLogger,
      mailer: new MockMailer(),
      environment: {},
    },
  );
  return { deps, provider, fetcher };
}

async function stateOf(scanId: string, grantId: string) {
  const [scan, job, grant] = await Promise.all([
    db.prisma.scan.findUniqueOrThrow({ where: { id: scanId } }),
    db.prisma.job.findUniqueOrThrow({ where: { scanId } }),
    db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: grantId } }),
  ]);
  return {
    scan: scan.status,
    job: job.status,
    attempts: job.attempts,
    grant: grant.status,
    committed: grant.committedMicroUsd,
  };
}

describe('a queued grant scan and the scheduler emergency stop', () => {
  it('is not run by the queue drain or by its own enqueue: no crawl, call or spend', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);
    const { deps, provider, fetcher } = serverWorker(STOPPED);

    expect(await processPendingJobs(deps)).toEqual([]);
    expect(await processScan(deps, scanId)).toMatchObject({ outcome: 'Queued' });

    expect(fetcher).not.toHaveBeenCalled();
    expect(provider.requests).toHaveLength(0);
    expect(await stateOf(scanId, month.grant.id)).toEqual({
      scan: 'Pending',
      job: 'Pending',
      attempts: 0,
      grant: 'scan-created',
      committed: 0n,
    });
    const budget = await db.prisma.monitoringBudget.findFirstOrThrow({
      where: { subscriptionId: month.subscriptionId, kind: 'grant-scans' },
    });
    expect(budget.committedMicroUsd).toBe(0n);
    expect(await db.prisma.serviceBudgetDay.count()).toBe(0);
    expect(await db.prisma.scanModule.count({ where: { scanId } })).toBe(0);
  });

  it('runs with its ledger once the stop is lifted', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);
    await processPendingJobs(serverWorker(STOPPED).deps);

    const { deps, provider } = serverWorker(MONITORING_ON);
    const results = await processPendingJobs(deps);

    expect(results.map((result) => result.scanId)).toEqual([scanId]);
    expect(provider.requests.length).toBeGreaterThan(0);
    const state = await stateOf(scanId, month.grant.id);
    expect(state).toMatchObject({ job: 'Done', grant: 'completed' });
    expect(state.committed).toBeGreaterThan(0n);
  });

  it('does not hold up a one-time scan queued behind it', async () => {
    await queueGrantScan(db.prisma);
    const account = await seedAccountWithProfile(db.prisma);
    const { scan } = await seedScan(db.prisma, { account, status: 'Pending' });
    await db.prisma.job.create({ data: { scanId: scan.id, type: 'scan', status: 'Pending' } });

    expect(await claimNextJob(db.prisma, MONTH_NOW, new Set(), true)).toMatchObject({
      scanId: scan.id,
    });
    expect(await claimNextJob(db.prisma, MONTH_NOW, new Set(), true)).toBeNull();
  });
});

/** What a refund does to the month's grant, in its own transaction. */
async function refundGrant(queued: Awaited<ReturnType<typeof queueGrantScan>>): Promise<void> {
  const { subscriptionId, grant } = queued.month;
  await db.prisma.$transaction((tx) =>
    voidPeriodGrants(tx, subscriptionId, grant.billingPeriodStart, 'refund', MONTH_NOW),
  );
}

describe('a grant voided by a refund while its scan is held', () => {
  it.each([
    ['the queue drain', (deps: WorkerDeps) => processPendingJobs(deps)],
    ['its own enqueue', async (deps: WorkerDeps, id: string) => [await processScan(deps, id)]],
  ])('is ended by %s without crawl or spend, and the others wait', async (_how, run) => {
    const waiting = await queueGrantScan(db.prisma);
    const voided = await queueGrantScan(db.prisma);
    await refundGrant(voided);
    const { deps, provider, fetcher } = serverWorker(STOPPED);

    const results = await run(deps, voided.scanId);

    expect(results).toMatchObject([{ scanId: voided.scanId, status: 'Cancelled' }]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(provider.requests).toHaveLength(0);
    expect(await db.prisma.serviceBudgetDay.count()).toBe(0);
    const scan = await db.prisma.scan.findUniqueOrThrow({ where: { id: voided.scanId } });
    expect(scan.statusReason).toBe('grant-void');
    expect(await stateOf(voided.scanId, voided.month.grant.id)).toMatchObject({
      job: 'Done',
      grant: 'void',
      committed: 0n,
    });
    expect(await stateOf(waiting.scanId, waiting.month.grant.id)).toMatchObject({
      scan: 'Pending',
      job: 'Pending',
      attempts: 0,
      grant: 'scan-created',
    });
  });
});
