// The queue against PostgreSQL: claims, leases, recovery, retries, deferral, and
// the two promises that matter most: lease recovery never gives spend back, and a
// monitoring job never takes a scan's place.

import { SpendLimitReachedError } from '@fluxradar/ai';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { claimNextJob as claimNextScanJob } from '../../orchestrator/claim.ts';
import {
  seedGrant,
  seedMonitoredSite,
  seedSubscription,
} from '../../test-utils/monitoring-seed.ts';
import {
  createTestDb,
  seedAccountWithProfile,
  seedScan,
  type TestDb,
} from '../../test-utils/test-db.ts';
import { silentLogger } from '../../http/logger.ts';
import { fixedClock } from '../clock.ts';
import { DbSpendLedger, ensureBudget } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { monitoringTiers } from '../config.ts';
import type { VisibilityEngines } from '../runs/engines.ts';
import type { MonitoringJobHandler } from './handler-types.ts';
import {
  MONITORING_JOB_LEASE_MS,
  MONITORING_JOB_MAX_ATTEMPTS,
  claimNextJob,
  deferJob,
  enqueueJob,
  failJob,
  finishJob,
  recoverExpiredJobs,
  refreshJobLease,
  retryDelayMs,
} from './job-store.ts';
import { providerRateLimiter } from './provider-limiter.ts';
import { createMonitoringWorker } from './worker-loop.ts';

/** The engines of a handler that never asks: a call fails the test that made it. */
const ENGINES_NOT_USED: VisibilityEngines = {
  ask: () => Promise.reject(new Error('a stub handler asked an engine')),
  extract: () => Promise.reject(new Error('a stub handler extracted')),
};

let db: TestDb;
const clock = fixedClock('2027-01-12T10:00:00Z');

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await db.cleanup();
});

beforeEach(async () => {
  await db.prisma.monitoringJob.deleteMany();
  await db.prisma.job.deleteMany();
  clock.set('2027-01-12T10:00:00Z');
});

let sequence = 0;
async function queue(kind: 'visibility-run' | 'health-check' = 'visibility-run', notBefore?: Date) {
  sequence += 1;
  await enqueueJob(db.prisma, {
    kind,
    dedupKey: `test:${sequence}`,
    ...(notBefore === undefined ? {} : { notBefore }),
  });
  return `test:${sequence}`;
}

describe('enqueue and claim', () => {
  it('queues a period once', async () => {
    const job = { kind: 'visibility-run', dedupKey: 'visibility-run:s:weekly:2027-W02' } as const;
    expect(await enqueueJob(db.prisma, job)).toBe(true);
    expect(await enqueueJob(db.prisma, job)).toBe(false);
    expect(await db.prisma.monitoringJob.count()).toBe(1);
  });

  it('claims the oldest due job, skips what is not yet due and what the worker cannot run', async () => {
    const later = await queue('visibility-run', new Date('2027-01-12T11:00:00Z'));
    const first = await queue('visibility-run', new Date('2027-01-12T08:00:00Z'));
    const second = await queue('visibility-run', new Date('2027-01-12T09:00:00Z'));
    const other = await queue('health-check', new Date('2027-01-12T07:00:00Z'));
    const claimed = await claimNextJob(db.prisma, clock.now(), ['visibility-run']);
    expect(claimed?.dedupKey).toBe(first);
    expect(claimed?.attempts).toBe(1);
    expect((await claimNextJob(db.prisma, clock.now(), ['visibility-run']))?.dedupKey).toBe(second);
    expect(await claimNextJob(db.prisma, clock.now(), ['visibility-run'])).toBeNull();
    clock.set('2027-01-12T11:00:00Z');
    expect((await claimNextJob(db.prisma, clock.now(), ['visibility-run']))?.dedupKey).toBe(later);
    expect((await claimNextJob(db.prisma, clock.now()))?.dedupKey).toBe(other);
  });

  it('hands every job to exactly one of many concurrent claimers', async () => {
    for (let index = 0; index < 5; index += 1) await queue();
    const claims = await Promise.all(
      Array.from({ length: 12 }, () => claimNextJob(db.prisma, clock.now())),
    );
    const got = claims.filter((claim) => claim !== null);
    expect(got).toHaveLength(5);
    expect(new Set(got.map((claim) => claim.id)).size).toBe(5);
  });
});

describe('leases', () => {
  it('extends a live claim and refuses a requeued one', async () => {
    await queue();
    const job = (await claimNextJob(db.prisma, clock.now()))!;
    clock.advanceMs(MONITORING_JOB_LEASE_MS / 3);
    expect(await refreshJobLease(db.prisma, job, clock.now())).toBe(true);
    clock.advanceMs(MONITORING_JOB_LEASE_MS + 1);
    await recoverExpiredJobs(db.prisma, clock.now());
    expect(await refreshJobLease(db.prisma, job, clock.now())).toBe(false);
  });

  it('requeues an expired claim, keeps the attempt it used and leaves live claims alone', async () => {
    await queue();
    await queue();
    const stale = (await claimNextJob(db.prisma, clock.now()))!;
    clock.advanceMs(MONITORING_JOB_LEASE_MS - 1000);
    const live = (await claimNextJob(db.prisma, clock.now()))!;
    clock.advanceMs(2000);
    expect(await recoverExpiredJobs(db.prisma, clock.now())).toEqual({ requeued: 1, failed: 0 });
    const staleRow = await db.prisma.monitoringJob.findUniqueOrThrow({ where: { id: stale.id } });
    expect(staleRow).toMatchObject({ status: 'pending', attempts: 1, leaseUntil: null });
    const liveRow = await db.prisma.monitoringJob.findUniqueOrThrow({ where: { id: live.id } });
    expect(liveRow.status).toBe('claimed');
  });

  it('lets two recoveries over the same expired jobs run together: no deadlock, each job recovered once', async () => {
    const jobCount = 40;
    for (let round = 0; round < 5; round += 1) {
      await db.prisma.monitoringJob.deleteMany();
      for (let index = 0; index < jobCount; index += 1) await queue();
      const claimed = [];
      for (let index = 0; index < jobCount; index += 1) {
        claimed.push((await claimNextJob(db.prisma, clock.now()))!);
      }
      // Half have used every attempt, so recovery fails them; the rest it requeues.
      const exhausted = claimed.slice(0, jobCount / 2).map((job) => job.id);
      await db.prisma.monitoringJob.updateMany({
        where: { id: { in: exhausted } },
        data: { attempts: MONITORING_JOB_MAX_ATTEMPTS },
      });
      clock.advanceMs(MONITORING_JOB_LEASE_MS + 1);

      const results = await Promise.all([
        recoverExpiredJobs(db.prisma, clock.now()),
        recoverExpiredJobs(db.prisma, clock.now()),
        recoverExpiredJobs(db.prisma, clock.now()),
      ]);

      expect(results.reduce((sum, result) => sum + result.requeued, 0)).toBe(jobCount / 2);
      expect(results.reduce((sum, result) => sum + result.failed, 0)).toBe(jobCount / 2);
      expect(await db.prisma.monitoringJob.count({ where: { status: 'pending' } })).toBe(
        jobCount / 2,
      );
      expect(await db.prisma.monitoringJob.count({ where: { status: 'failed' } })).toBe(
        jobCount / 2,
      );
      clock.set('2027-01-12T10:00:00Z');
    }
  }, 60_000);

  it('fails a job whose lease keeps expiring after its last attempt', async () => {
    await queue();
    for (let attempt = 1; attempt <= MONITORING_JOB_MAX_ATTEMPTS; attempt += 1) {
      const job = (await claimNextJob(db.prisma, clock.now()))!;
      expect(job.attempts).toBe(attempt);
      clock.advanceMs(MONITORING_JOB_LEASE_MS + 1);
      await recoverExpiredJobs(db.prisma, clock.now());
    }
    const row = await db.prisma.monitoringJob.findFirstOrThrow();
    expect(row).toMatchObject({ status: 'failed', statusReason: 'lease-expired' });
    expect(await claimNextJob(db.prisma, clock.now())).toBeNull();
  });

  it('lets only the current claim finish a job', async () => {
    await queue();
    const first = (await claimNextJob(db.prisma, clock.now()))!;
    clock.advanceMs(MONITORING_JOB_LEASE_MS + 1);
    await recoverExpiredJobs(db.prisma, clock.now());
    clock.advanceMs(1000);
    const second = (await claimNextJob(db.prisma, clock.now()))!;
    expect(await finishJob(db.prisma, first, clock.now())).toBe(false);
    expect(await finishJob(db.prisma, second, clock.now())).toBe(true);
  });

  it("never releases a crashed worker's reservation: the money stays committed at its bound", async () => {
    const account = await seedAccountWithProfile(db.prisma);
    const periodStart = new Date('2027-01-10T12:00:00Z');
    const subscription = await seedSubscription(db.prisma, {
      accountId: account.accountId,
      currentPeriodStart: periodStart,
    });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
    });
    await ensureBudget(
      db.prisma,
      {
        accountId: account.accountId,
        subscriptionId: subscription.id,
        billingPeriodStart: periodStart,
      },
      'generation',
      1_000_000n,
    );
    const ledger = new DbSpendLedger({
      prisma: db.prisma,
      now: clock.now,
      dailyCapMicroUsd: 30_000_000,
      snapshotDailyCapMicroUsd: 5_000_000,
      alerter: new RecordingOwnerAlerter(),
      graceDays: 7,
      tiers: monitoringTiers(),
    });
    await enqueueJob(db.prisma, {
      kind: 'visibility-run',
      dedupKey: 'crash',
      accountId: account.accountId,
      monitoredSiteId: site.id,
    });
    await claimNextJob(db.prisma, clock.now());
    // The worker reserves for a provider call and dies before settling.
    await ledger.reserve({
      amountMicroUsd: 13_100,
      scope: {
        kind: 'generation',
        subscriptionId: subscription.id,
        billingPeriodStart: periodStart.toISOString(),
      },
      label: 'openai:1',
    });
    clock.advanceMs(MONITORING_JOB_LEASE_MS + 1);
    await recoverExpiredJobs(db.prisma, clock.now());
    const budget = await db.prisma.monitoringBudget.findFirstOrThrow();
    expect(budget.committedMicroUsd).toBe(13_100n);
    const crashed = await db.prisma.monitoringJob.findUniqueOrThrow({
      where: { dedupKey: 'crash' },
    });
    expect(crashed.status).toBe('pending');
  });
});

describe('failure, retry and deferral', () => {
  it('retries with a growing backoff and then fails for good', async () => {
    await queue();
    for (let attempt = 1; attempt < MONITORING_JOB_MAX_ATTEMPTS; attempt += 1) {
      const job = (await claimNextJob(db.prisma, clock.now()))!;
      expect(await failJob(db.prisma, job, clock.now(), new Error('provider down'))).toBe('retry');
      expect(await claimNextJob(db.prisma, clock.now())).toBeNull();
      clock.advanceMs(retryDelayMs(attempt));
    }
    const last = (await claimNextJob(db.prisma, clock.now()))!;
    expect(await failJob(db.prisma, last, clock.now(), new Error('provider down'))).toBe('failed');
    const row = await db.prisma.monitoringJob.findFirstOrThrow();
    expect(row).toMatchObject({ status: 'failed', lastError: 'Error: provider down' });
    expect(row.finishedAt).not.toBeNull();
  });

  it('defers without spending the attempt and without skipping', async () => {
    await queue();
    const job = (await claimNextJob(db.prisma, clock.now()))!;
    const tomorrow = new Date('2027-01-13T00:00:00Z');
    expect(await deferJob(db.prisma, job, tomorrow, 'service-cap')).toBe(true);
    const row = await db.prisma.monitoringJob.findFirstOrThrow();
    expect(row).toMatchObject({ status: 'pending', attempts: 0, statusReason: 'service-cap' });
    expect(await claimNextJob(db.prisma, clock.now())).toBeNull();
    clock.set('2027-01-13T00:00:01Z');
    expect((await claimNextJob(db.prisma, clock.now()))?.attempts).toBe(1);
  });
});

describe('the worker loop', () => {
  function worker(handlers: Parameters<typeof createMonitoringWorker>[0]['handlers']) {
    return createMonitoringWorker({
      handlers,
      concurrency: 2,
      logger: silentLogger,
      graceDays: 7,
      context: {
        prisma: db.prisma,
        now: clock.now,
        logger: silentLogger,
        ledger: {} as never,
        limiter: providerRateLimiter(monitoringTiers(), clock.now),
        alerter: new RecordingOwnerAlerter(),
        // These handlers are stubs: nothing here may ask an engine.
        engines: ENGINES_NOT_USED,
        graceDays: 7,
      },
    });
  }

  it('records done, skipped and deferred outcomes and retries a throwing handler', async () => {
    const account = await seedAccountWithProfile(db.prisma);
    const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
    });
    const run = await db.prisma.visibilityRun.create({
      data: {
        monitoredSiteId: site.id,
        accountId: account.accountId,
        subscriptionId: subscription.id,
        cadence: 'weekly',
        periodKey: '2027-W02',
        billingPeriodStart: subscription.currentPeriodStart,
        scheduledFor: clock.now(),
      },
    });
    const { scan } = await seedScan(db.prisma, {
      account,
      status: 'Completed',
      withPurchase: false,
    });
    const grant = await seedGrant(db.prisma, {
      accountId: account.accountId,
      monitoredSiteId: site.id,
      subscriptionId: subscription.id,
      scanId: scan.id,
    });
    await enqueueJob(db.prisma, { kind: 'visibility-run', dedupKey: 'a', refId: run.id });
    await enqueueJob(db.prisma, { kind: 'health-check', dedupKey: 'b' });
    await enqueueJob(db.prisma, { kind: 'weekly-digest', dedupKey: 'c' });
    await enqueueJob(db.prisma, { kind: 'monthly-scan', dedupKey: 'd', refId: grant.id });
    const tomorrow = new Date('2027-01-13T00:00:00Z');
    const handlers: Record<string, MonitoringJobHandler> = {
      'visibility-run': async () => ({ outcome: 'done' }),
      'health-check': async () => ({ outcome: 'skipped', reason: 'not-implemented' }),
      'weekly-digest': async () => ({ outcome: 'deferred', notBefore: tomorrow, reason: 'later' }),
      'monthly-scan': async () => {
        throw new Error('boom');
      },
    };
    const processed = await worker(handlers).drain();
    expect(processed).toBe(4);
    const byKey = Object.fromEntries(
      (await db.prisma.monitoringJob.findMany()).map((row) => [row.dedupKey, row]),
    );
    expect(byKey.a).toMatchObject({ status: 'done' });
    expect(byKey.b).toMatchObject({ status: 'skipped', statusReason: 'not-implemented' });
    expect(byKey.c).toMatchObject({ status: 'pending', attempts: 0 });
    expect(byKey.d).toMatchObject({ status: 'pending', attempts: 1, lastError: 'Error: boom' });
  });

  it.each(['visibility-run', 'monthly-scan'] as const)(
    'skips a %s job that names no row, without calling its handler',
    async (kind) => {
      await enqueueJob(db.prisma, { kind, dedupKey: `no-ref:${kind}` });
      let called = false;
      await worker({
        [kind]: async () => {
          called = true;
          return { outcome: 'done' };
        },
      }).drain();
      expect(called).toBe(false);
      expect(await db.prisma.monitoringJob.findFirstOrThrow()).toMatchObject({
        status: 'skipped',
        statusReason: 'ref-missing',
      });
    },
  );

  it('defers a job whose handler ran into the service cap to the next UTC day, run included', async () => {
    const account = await seedAccountWithProfile(db.prisma);
    const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
    });
    const run = await db.prisma.visibilityRun.create({
      data: {
        monitoredSiteId: site.id,
        accountId: account.accountId,
        subscriptionId: subscription.id,
        cadence: 'weekly',
        periodKey: '2027-W02',
        billingPeriodStart: subscription.currentPeriodStart,
        scheduledFor: clock.now(),
      },
    });
    await enqueueJob(db.prisma, {
      kind: 'visibility-run',
      dedupKey: 'capped',
      refId: run.id,
      monitoredSiteId: site.id,
      accountId: account.accountId,
    });
    await worker({
      'visibility-run': async () => {
        throw new SpendLimitReachedError('service-cap', 'the service daily cap is reached');
      },
    }).drain();
    const job = await db.prisma.monitoringJob.findFirstOrThrow({ where: { dedupKey: 'capped' } });
    expect(job).toMatchObject({ status: 'pending', attempts: 0, statusReason: 'service-cap' });
    expect(job.notBefore.toISOString()).toBe('2027-01-13T00:00:00.000Z');
    expect(
      (await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.id } })).status,
    ).toBe('deferred');
  });

  it('clears the reason of the wait when a deferred job finishes', async () => {
    const dedupKey = await queue('health-check');
    await worker({
      'health-check': async () => ({
        outcome: 'deferred',
        notBefore: new Date('2027-01-13T00:00:00.000Z'),
        reason: 'service-cap',
      }),
    }).drain();
    const waiting = () => db.prisma.monitoringJob.findFirstOrThrow({ where: { dedupKey } });
    expect(await waiting()).toMatchObject({ status: 'pending', statusReason: 'service-cap' });

    clock.set('2027-01-13T00:00:01Z');
    await worker({ 'health-check': async () => ({ outcome: 'done' }) }).drain();
    expect(await waiting()).toMatchObject({ status: 'done', statusReason: null });
  });

  it('never occupies a scan job: scans are claimed while every monitoring job is in flight', async () => {
    const account = await seedAccountWithProfile(db.prisma);
    const { scan } = await seedScan(db.prisma, { account, status: 'Queued', withPurchase: false });
    await db.prisma.job.create({
      data: { scanId: scan.id, type: 'scan', status: 'Pending' },
    });
    for (let index = 0; index < 4; index += 1) await queue();
    // Both monitoring slots are taken and held.
    await claimNextJob(db.prisma, clock.now());
    await claimNextJob(db.prisma, clock.now());
    const claimedScan = await claimNextScanJob(db.prisma, clock.now());
    expect(claimedScan?.scanId).toBe(scan.id);
    expect(await db.prisma.monitoringJob.count({ where: { status: 'claimed' } })).toBe(2);
  });
});

describe('a queued job after the access it was queued under', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  async function queuedRun(change: Record<string, unknown> = {}) {
    const account = await seedAccountWithProfile(db.prisma);
    const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
    });
    const run = await db.prisma.visibilityRun.create({
      data: {
        monitoredSiteId: site.id,
        accountId: account.accountId,
        subscriptionId: subscription.id,
        cadence: 'weekly',
        periodKey: '2027-W02',
        billingPeriodStart: subscription.currentPeriodStart,
        scheduledFor: clock.now(),
      },
    });
    await enqueueJob(db.prisma, {
      kind: 'visibility-run',
      dedupKey: `entitled:${run.id}`,
      refId: run.id,
      monitoredSiteId: site.id,
      accountId: account.accountId,
    });
    await db.prisma.subscription.update({ where: { id: subscription.id }, data: change });
    return { run, site, subscription };
  }

  async function drainWith(handler: MonitoringJobHandler): Promise<void> {
    await createMonitoringWorker({
      handlers: { 'visibility-run': handler },
      concurrency: 1,
      logger: silentLogger,
      graceDays: 7,
      context: {
        prisma: db.prisma,
        now: clock.now,
        logger: silentLogger,
        ledger: {} as never,
        limiter: providerRateLimiter(monitoringTiers(), clock.now),
        alerter: new RecordingOwnerAlerter(),
        // These handlers are stubs: nothing here may ask an engine.
        engines: ENGINES_NOT_USED,
        graceDays: 7,
      },
    }).drain();
  }

  const refused: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
    ['refunded', { status: 'canceled' }, 'no-access:canceled'],
    [
      'unpaid after the grace',
      { status: 'past_due', pastDueSince: new Date(clock.now().getTime() - 8 * DAY_MS) },
      'no-access:unpaid',
    ],
    [
      'cancelled and ended',
      { status: 'scheduled_cancel', currentPeriodEnd: new Date(clock.now().getTime() - 1000) },
      'no-access:period-ended',
    ],
  ];

  it.each(refused)(
    'is skipped, with the reason, and never reaches its handler when the subscription is %s',
    async (_name, change, reason) => {
      const { run } = await queuedRun(change);
      let called = false;
      await drainWith(async () => {
        called = true;
      });
      expect(called).toBe(false);
      const job = await db.prisma.monitoringJob.findFirstOrThrow({
        where: { kind: 'visibility-run' },
      });
      expect(job).toMatchObject({ status: 'skipped', statusReason: reason });
      expect(
        await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.id } }),
      ).toMatchObject({
        status: 'skipped',
        statusReason: reason,
      });
    },
  );

  it('is skipped when its site was paused after the job was queued', async () => {
    const { run, site } = await queuedRun();
    await db.prisma.monitoredSite.update({ where: { id: site.id }, data: { status: 'paused' } });
    let called = false;
    await drainWith(async () => {
      called = true;
    });
    expect(called).toBe(false);
    expect((await db.prisma.monitoringJob.findFirstOrThrow()).statusReason).toBe('site-paused');
    expect(
      (await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.id } })).status,
    ).toBe('skipped');
  });

  it('is skipped when its run is already over', async () => {
    const { run } = await queuedRun();
    await db.prisma.visibilityRun.update({ where: { id: run.id }, data: { status: 'completed' } });
    let called = false;
    await drainWith(async () => {
      called = true;
    });
    expect(called).toBe(false);
    expect((await db.prisma.monitoringJob.findFirstOrThrow()).statusReason).toBe('run-finished');
    expect(
      (await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.id } })).status,
    ).toBe('completed');
  });

  it('still runs inside the grace of a failed payment, and for an active subscription', async () => {
    await queuedRun({
      status: 'past_due',
      pastDueSince: new Date(clock.now().getTime() - 2 * DAY_MS),
    });
    await queuedRun();
    let calls = 0;
    await drainWith(async () => {
      calls += 1;
    });
    expect(calls).toBe(2);
  });
});

describe('a job that failed for good', () => {
  async function queuedRunJob() {
    const account = await seedAccountWithProfile(db.prisma);
    const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
    });
    const run = await db.prisma.visibilityRun.create({
      data: {
        monitoredSiteId: site.id,
        accountId: account.accountId,
        subscriptionId: subscription.id,
        cadence: 'weekly',
        periodKey: '2027-W02',
        billingPeriodStart: subscription.currentPeriodStart,
        scheduledFor: clock.now(),
        status: 'running',
      },
    });
    await enqueueJob(db.prisma, {
      kind: 'visibility-run',
      dedupKey: `doomed:${run.id}`,
      refId: run.id,
      monitoredSiteId: site.id,
      accountId: account.accountId,
    });
    return run;
  }

  const runStatus = async (id: string) =>
    (await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id } })).status;

  it('closes its run as failed on the last attempt, and keeps it open while a retry remains', async () => {
    const run = await queuedRunJob();
    for (let attempt = 1; attempt < MONITORING_JOB_MAX_ATTEMPTS; attempt += 1) {
      const job = (await claimNextJob(db.prisma, clock.now()))!;
      await failJob(db.prisma, job, clock.now(), new Error('down'));
      expect(await runStatus(run.id)).toBe('running');
      clock.advanceMs(retryDelayMs(attempt));
    }
    const last = (await claimNextJob(db.prisma, clock.now()))!;
    expect(await failJob(db.prisma, last, clock.now(), new Error('down'))).toBe('failed');
    const closed = await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(closed).toMatchObject({ status: 'failed', statusReason: 'job-failed' });
    expect(closed.finishedAt).not.toBeNull();
  });

  it('closes its run when the lease runs out with no attempt left', async () => {
    const run = await queuedRunJob();
    await db.prisma.monitoringJob.updateMany({
      data: { attempts: MONITORING_JOB_MAX_ATTEMPTS - 1 },
    });
    await claimNextJob(db.prisma, clock.now());
    clock.advanceMs(MONITORING_JOB_LEASE_MS + 1);
    expect(await recoverExpiredJobs(db.prisma, clock.now())).toEqual({ requeued: 0, failed: 1 });
    expect(await runStatus(run.id)).toBe('failed');
  });

  it('leaves the run of a job that finished while its lease was being recovered', async () => {
    const run = await queuedRunJob();
    await db.prisma.monitoringJob.updateMany({
      data: { attempts: MONITORING_JOB_MAX_ATTEMPTS - 1 },
    });
    await claimNextJob(db.prisma, clock.now());
    clock.advanceMs(MONITORING_JOB_LEASE_MS + 1);
    // The worker's own finish holds the row while recovery starts; recovery must wait
    // for it and then find a job that is no longer claimed.
    let recovery: ReturnType<typeof recoverExpiredJobs> | undefined;
    await db.prisma.$transaction(async (tx) => {
      await tx.monitoringJob.updateMany({
        data: { status: 'done', finishedAt: clock.now(), claimedAt: null, leaseUntil: null },
      });
      recovery = recoverExpiredJobs(db.prisma, clock.now());
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(await recovery).toEqual({ requeued: 0, failed: 0 });
    expect(await runStatus(run.id)).toBe('running');
  });

  it('leaves a finished run as it is', async () => {
    const run = await queuedRunJob();
    await db.prisma.visibilityRun.update({ where: { id: run.id }, data: { status: 'partial' } });
    await db.prisma.monitoringJob.updateMany({
      data: { attempts: MONITORING_JOB_MAX_ATTEMPTS - 1 },
    });
    const job = (await claimNextJob(db.prisma, clock.now()))!;
    await failJob(db.prisma, job, clock.now(), new Error('down'));
    expect(await runStatus(run.id)).toBe('partial');
  });
});
