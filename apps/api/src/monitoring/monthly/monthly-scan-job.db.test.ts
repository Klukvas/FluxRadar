// The monthly-scan job end to end through the queue: the scheduler creates the grant and
// its job, the worker loop runs the handler, and the month ends up with one scan.

import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import { fixedClock } from '../clock.ts';
import { monitoringTiers } from '../config.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { HANDLER_MODULES, scheduledKinds } from '../queue/handlers.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import { createMonitoringWorker } from '../queue/worker-loop.ts';
import { createScheduler } from '../scheduler/scheduler.ts';
import { monthlySlotFor } from '../scheduler/periods.ts';
import * as monthlyScanJob from './monthly-scan-job.ts';
import { createMonthlyScanHandler } from './monthly-scan-job.ts';
import { directEgress, GRACE_DAYS } from './test-support.ts';

const START = new Date('2027-01-10T12:00:00Z');
const clock = fixedClock(START);
let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
  clock.set(START);
});

afterEach(async () => {
  await db.cleanup();
});

function scheduler() {
  return createScheduler({
    prisma: db.prisma,
    now: clock.now,
    graceDays: GRACE_DAYS,
    kinds: scheduledKinds(),
    logger: silentLogger,
    tiers: monitoringTiers(),
  });
}

function worker() {
  return createMonitoringWorker({
    handlers: {
      'monthly-scan': createMonthlyScanHandler({
        boundCheck: () => ({ ok: true, worstRequestMicroUsd: 98_000 }),
        resolveEgress: () => directEgress(),
      }),
    },
    concurrency: 2,
    logger: silentLogger,
    graceDays: GRACE_DAYS,
    context: {
      prisma: db.prisma,
      now: clock.now,
      logger: silentLogger,
      ledger: {} as never,
      limiter: providerRateLimiter(monitoringTiers(), clock.now),
      alerter: new RecordingOwnerAlerter(),
      engines: {} as never,
      graceDays: GRACE_DAYS,
    },
  });
}

async function subscribedSite(tier: 'Monitor' | 'Pro' | 'Agency') {
  const account = await seedAccountWithProfile(db.prisma);
  const subscription = await seedSubscription(db.prisma, {
    accountId: account.accountId,
    tier,
    currentPeriodStart: START,
  });
  const site = await seedMonitoredSite(db.prisma, {
    accountId: account.accountId,
    siteProfileId: account.siteProfileId,
    subscriptionId: subscription.id,
    activatedAt: START,
  });
  await db.prisma.monitoringConsent.create({
    data: {
      accountId: account.accountId,
      subscriptionId: subscription.id,
      providersJson: JSON.stringify(['openai', 'anthropic']),
      noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
      acceptedAt: START,
    },
  });
  // The month's grant and job are created from the site's own slot on.
  clock.set(monthlySlotFor(site.id, START, new Date('2027-02-10T12:00:00Z')));
  return { account, site };
}

describe('the monthly-scan handler module', () => {
  it('is scheduled, so the scheduler creates its jobs', () => {
    expect(monthlyScanJob.scheduled).toBe(true);
    expect(HANDLER_MODULES['monthly-scan'].scheduled).toBe(true);
    expect(scheduledKinds().has('monthly-scan')).toBe(true);
  });

  it('is the handler the registry runs', () => {
    expect(HANDLER_MODULES['monthly-scan'].handle).toBe(monthlyScanJob.handle);
  });
});

describe.each([
  ['Monitor', 'Basic'],
  ['Pro', 'Complete'],
  ['Agency', 'Complete'],
] as const)('a %s month', (tier, plan) => {
  it(`is scanned once on the ${plan} plan and the job is done afterwards`, async () => {
    const { account } = await subscribedSite(tier);
    await scheduler().tick();
    const grant = await db.prisma.monthlyScanGrant.findFirstOrThrow({
      where: { accountId: account.accountId },
    });
    expect(grant).toMatchObject({ status: 'granted', plan, whiteLabel: tier === 'Agency' });
    const queued = await db.prisma.monitoringJob.findFirstOrThrow({
      where: { kind: 'monthly-scan' },
    });
    expect(queued).toMatchObject({ status: 'pending', refId: grant.id });

    await worker().drain();

    expect(
      await db.prisma.monitoringJob.findUniqueOrThrow({ where: { id: queued.id } }),
    ).toMatchObject({
      status: 'done',
    });
    const scans = await db.prisma.scan.findMany({ where: { accountId: account.accountId } });
    expect(scans).toHaveLength(1);
    expect(scans[0]).toMatchObject({ plan, monitoringGrantKey: grant.id, purchaseId: null });
    expect(
      await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: grant.id } }),
    ).toMatchObject({ status: 'scan-created', scanId: scans[0]!.id });
  });
});

describe('one scan per site per service month', () => {
  it('makes no second scan when the scheduler and the worker run again in the same month', async () => {
    const { account } = await subscribedSite('Pro');
    for (let round = 0; round < 3; round += 1) {
      await scheduler().tick();
      await worker().drain();
    }
    expect(await db.prisma.scan.count({ where: { accountId: account.accountId } })).toBe(1);
    expect(
      await db.prisma.monthlyScanGrant.count({ where: { accountId: account.accountId } }),
    ).toBe(1);
    expect(await db.prisma.monitoringJob.count({ where: { kind: 'monthly-scan' } })).toBe(1);
  });

  it('refuses a second grant for the same site and month at the database', async () => {
    const { account, site } = await subscribedSite('Pro');
    await scheduler().tick();
    const grant = await db.prisma.monthlyScanGrant.findFirstOrThrow({
      where: { accountId: account.accountId },
    });
    await expect(
      db.prisma.monthlyScanGrant.create({
        data: {
          accountId: account.accountId,
          subscriptionId: grant.subscriptionId,
          monitoredSiteId: site.id,
          periodKey: grant.periodKey,
          billingPeriodStart: grant.billingPeriodStart,
          plan: 'Complete',
          budgetMicroUsd: 1_300_000n,
          aiRequestLimit: 100,
        },
      }),
    ).rejects.toThrow();
  });
});
