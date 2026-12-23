// The money the scheduler opens, against PostgreSQL: a weekly cap that only the
// calendar and the tier can move, a month's grant and generation allowance that
// a deleted profile cannot reopen, and grant slots that a swap cannot multiply.

import { SpendLimitReachedError } from '@fluxradar/ai';
import type { MonitoredSite, Subscription } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import { fixedClock } from '../clock.ts';
import { monitoringTiers } from '../config.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { MONITORING_JOB_KINDS } from '../queue/job-store.ts';
import { monthlySlotFor } from './periods.ts';
import { createScheduler } from './scheduler.ts';
import { weeksLeftInPeriod } from './weekly-cap.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const START = new Date('2027-01-10T12:00:00Z');
const END = new Date('2027-02-10T12:00:00Z');

let db: TestDb;
const clock = fixedClock(START);

beforeEach(async () => {
  db = await createTestDb();
  clock.set(START);
  profileCounter = 0;
});

afterEach(async () => {
  await db.cleanup();
});

function scheduler() {
  return createScheduler({
    prisma: db.prisma,
    now: clock.now,
    graceDays: 7,
    kinds: new Set(MONITORING_JOB_KINDS),
    logger: silentLogger,
    tiers: monitoringTiers(),
  });
}

interface World {
  readonly accountId: string;
  readonly subscription: Subscription;
}

async function world(tier: 'Monitor' | 'Pro' | 'Agency', status = 'active'): Promise<World> {
  const account = await seedAccountWithProfile(db.prisma);
  const subscription = await seedSubscription(db.prisma, {
    accountId: account.accountId,
    tier,
    currentPeriodStart: START,
    status,
  });
  return { accountId: account.accountId, subscription };
}

let profileCounter = 0;
async function addSite(w: World, options: { id?: string; activatedAt?: Date } = {}) {
  profileCounter += 1;
  const profile = await db.prisma.siteProfile.create({
    data: {
      accountId: w.accountId,
      name: `Site ${profileCounter}`,
      domain: `https://site-${profileCounter}.example.com`,
    },
  });
  if (options.id === undefined) {
    return seedMonitoredSite(db.prisma, {
      accountId: w.accountId,
      siteProfileId: profile.id,
      subscriptionId: w.subscription.id,
      activatedAt: options.activatedAt ?? clock.now(),
    });
  }
  return db.prisma.monitoredSite.create({
    data: {
      id: options.id,
      accountId: w.accountId,
      siteProfileId: profile.id,
      subscriptionId: w.subscription.id,
      domain: 'https://example.com',
      marketLanguage: 'en',
      activatedAt: options.activatedAt ?? clock.now(),
    },
  });
}

/** What a customer does to swap a site: remove it, delete its profile, add another. */
async function swapSite(w: World, site: MonitoredSite): Promise<MonitoredSite> {
  await db.prisma.monitoredSite.update({
    where: { id: site.id },
    data: { status: 'removed', removedAt: clock.now() },
  });
  await db.prisma.siteProfile.delete({ where: { id: site.siteProfileId } });
  return addSite(w);
}

const capOf = async (w: World, kind: string) =>
  (
    await db.prisma.monitoringBudget.findFirstOrThrow({
      where: { subscriptionId: w.subscription.id, kind },
    })
  ).capMicroUsd;

const advanceDays = (days: number) => clock.set(new Date(clock.now().getTime() + days * DAY_MS));

describe('weeksLeftInPeriod', () => {
  it('counts calendar weeks to the end, never more than the period holds or less than none', () => {
    const period = { start: START, end: END };
    expect(weeksLeftInPeriod(period, START)).toBe(5);
    expect(weeksLeftInPeriod(period, new Date(START.getTime() - DAY_MS))).toBe(5);
    expect(weeksLeftInPeriod(period, new Date(START.getTime() + 14 * DAY_MS))).toBe(3);
    expect(weeksLeftInPeriod(period, new Date(END.getTime() - DAY_MS))).toBe(1);
    expect(weeksLeftInPeriod(period, END)).toBe(0);
  });
});

describe('the weekly-runs cap (D-C17, D-C24)', () => {
  it('stays put when sites are paused, resumed or swapped, however committed the budget is', async () => {
    const w = await world('Pro');
    const first = await addSite(w);
    const ticker = scheduler();
    await ticker.tick();
    expect(await capOf(w, 'weekly-runs')).toBe(10_750_000n);

    for (let week = 1; week <= 3; week += 1) {
      advanceDays(7);
      await ticker.tick();
      await db.prisma.monitoringBudget.updateMany({
        where: { subscriptionId: w.subscription.id, kind: 'weekly-runs' },
        data: { committedMicroUsd: BigInt(week) * 2_150_000n },
      });
    }
    const second = await addSite(w);
    await db.prisma.monitoredSite.update({
      where: { id: first.id },
      data: { status: 'paused', pausedReason: 'user', pausedAt: clock.now() },
    });
    await ticker.tick();
    await db.prisma.monitoredSite.update({
      where: { id: first.id },
      data: { status: 'active', pausedReason: null, pausedAt: null },
    });
    await ticker.tick();
    await swapSite(w, second);
    await ticker.tick();
    expect(await capOf(w, 'weekly-runs')).toBe(10_750_000n);
  });

  it('does not ratchet on a Monitor plan across remove and re-add cycles', async () => {
    const w = await world('Monitor');
    let site = await addSite(w);
    const ticker = scheduler();
    await ticker.tick();
    expect(await capOf(w, 'weekly-runs')).toBe(5_400_000n);
    for (let cycle = 0; cycle < 3; cycle += 1) {
      advanceDays(7);
      await ticker.tick();
      await db.prisma.monitoringBudget.updateMany({
        where: { subscriptionId: w.subscription.id, kind: 'weekly-runs' },
        data: { committedMicroUsd: 1_080_000n * BigInt(cycle + 1) },
      });
      site = await swapSite(w, site);
      await ticker.tick();
    }
    expect(await capOf(w, 'weekly-runs')).toBe(5_400_000n);
  });

  it('is the same after any number of ticks', async () => {
    const w = await world('Monitor');
    await addSite(w);
    const ticker = scheduler();
    for (let index = 0; index < 6; index += 1) await ticker.tick();
    expect(await capOf(w, 'weekly-runs')).toBe(5_400_000n);
    expect(await db.prisma.monitoringJob.count({ where: { kind: 'weekly-cap' } })).toBe(1);
  });

  it('is raised once by an upgrade, for the weeks still to come, and never lowered', async () => {
    const w = await world('Monitor');
    await addSite(w);
    const ticker = scheduler();
    await ticker.tick();
    advanceDays(14);
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { tier: 'Pro' },
    });
    await ticker.tick();
    // 17 days are left: three weeks, each 1.07 dearer at Pro's bound.
    const raised = 5_400_000n + 3n * 1_070_000n;
    expect(await capOf(w, 'weekly-runs')).toBe(raised);
    await ticker.tick();
    await ticker.tick();
    expect(await capOf(w, 'weekly-runs')).toBe(raised);

    // A downgrade lowers nothing, and an upgrade back is not a second upgrade.
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { tier: 'Monitor' },
    });
    advanceDays(3);
    await ticker.tick();
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { tier: 'Pro' },
    });
    await ticker.tick();
    expect(await capOf(w, 'weekly-runs')).toBe(raised);
    expect(await db.prisma.monitoringJob.count({ where: { kind: 'weekly-cap' } })).toBe(2);
  });

  it('never rises past what the new tier would have opened with', async () => {
    const w = await world('Monitor');
    await addSite(w);
    const ticker = scheduler();
    await ticker.tick();
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { tier: 'Agency' },
    });
    await ticker.tick();
    expect(await capOf(w, 'weekly-runs')).toBe(5n * 4_290_000n);
  });
});

describe('the allowance of a service month', () => {
  it('opens grant scans and generation for every site slot with the month', async () => {
    const w = await world('Pro');
    await addSite(w);
    await scheduler().tick();
    expect(await capOf(w, 'grant-scans')).toBe(3n * 1_300_000n);
    expect(await capOf(w, 'generation')).toBe(3n * 70_000n);
  });

  it('prices the slots beyond the tier at the extra-site budgets', async () => {
    const account = await seedAccountWithProfile(db.prisma);
    const subscription = await seedSubscription(db.prisma, {
      accountId: account.accountId,
      tier: 'Agency',
      currentPeriodStart: START,
      siteLimit: 12,
    });
    const w = { accountId: account.accountId, subscription };
    await addSite(w);
    await scheduler().tick();
    expect(await capOf(w, 'grant-scans')).toBe(12n * 1_300_000n);
    expect(await capOf(w, 'generation')).toBe(12n * 70_000n);
  });

  it('lets a new subscriber generate questions for a site activated on day 0, the same day', async () => {
    const w = await world('Monitor');
    const site = await addSite(w);
    await scheduler().tick();
    const ledger = new DbSpendLedger({
      prisma: db.prisma,
      now: clock.now,
      dailyCapMicroUsd: 30_000_000,
      snapshotDailyCapMicroUsd: 5_000_000,
      alerter: new RecordingOwnerAlerter(),
      graceDays: 7,
      tiers: monitoringTiers(),
    });
    const scope = {
      kind: 'generation',
      accountId: w.accountId,
      subscriptionId: w.subscription.id,
      billingPeriodStart: START.toISOString(),
    } as const;
    // Two generations for the site, at the plan's $0.07 a site between them.
    await ledger.reserve({ amountMicroUsd: 35_000, scope, label: `generate:${site.id}:1` });
    await ledger.reserve({ amountMicroUsd: 35_000, scope, label: `generate:${site.id}:2` });
    // The allowance is the month's, not unlimited: a third generation is refused.
    await expect(
      ledger.reserve({ amountMicroUsd: 35_000, scope, label: `generate:${site.id}:3` }),
    ).rejects.toBeInstanceOf(SpendLimitReachedError);
  });

  it('is not given again when a site is removed, its profile deleted and another added', async () => {
    const w = await world('Monitor');
    let site = await addSite(w);
    const ticker = scheduler();
    await ticker.tick();
    // The site's own day passes and its grant is made.
    advanceDays(29);
    await ticker.tick();
    expect(await db.prisma.monthlyScanGrant.count()).toBe(1);
    const caps = [await capOf(w, 'grant-scans'), await capOf(w, 'generation')];
    expect(caps).toEqual([1_200_000n, 70_000n]);

    for (let cycle = 0; cycle < 3; cycle += 1) {
      site = await swapSite(w, site);
      await ticker.tick();
      await ticker.tick();
      // The grant went with the profile; no new one comes, and no money with it.
      expect(await db.prisma.monthlyScanGrant.count()).toBe(0);
      expect(
        await db.prisma.monitoringJob.count({ where: { kind: 'monthly-scan', status: 'pending' } }),
      ).toBe(0);
      expect([await capOf(w, 'grant-scans'), await capOf(w, 'generation')]).toEqual(caps);
    }
    expect(await db.prisma.monitoringJob.count({ where: { kind: 'grant-slot' } })).toBe(1);
  });

  it('gives a site swapped in before its predecessor used its slot no grant that month', async () => {
    const w = await world('Monitor');
    const original = await addSite(w);
    const ticker = scheduler();
    await ticker.tick();
    await swapSite(w, original);
    advanceDays(29);
    await ticker.tick();
    expect(await db.prisma.monthlyScanGrant.count()).toBe(0);
    expect(await capOf(w, 'grant-scans')).toBe(1_200_000n);
  });
});

describe('grant slots by membership', () => {
  /** Two site ids where the newcomer's monthly slot comes before the member's. */
  function idsNewcomerFirst(): { member: string; newcomer: string } {
    for (let index = 0; index < 500; index += 1) {
      const member = `member-${index}`;
      const newcomer = `newcomer-${index}`;
      const memberSlot = monthlySlotFor(member, START, END).getTime();
      const newcomerSlot = monthlySlotFor(newcomer, START, END).getTime();
      if (newcomerSlot + 2 * DAY_MS < memberSlot) return { member, newcomer };
    }
    throw new Error('no suitable site ids found');
  }

  it('keeps the slot of a site that was part of the month for it, though a swapped-in site is due first', async () => {
    const { member, newcomer } = idsNewcomerFirst();
    const w = await world('Monitor');
    await addSite(w, { id: member });
    const ticker = scheduler();
    await ticker.tick();
    advanceDays(1);
    await addSite(w, { id: newcomer, activatedAt: clock.now() });
    clock.set(new Date(monthlySlotFor(newcomer, START, END).getTime() + DAY_MS));
    await ticker.tick();
    expect(await db.prisma.monthlyScanGrant.count()).toBe(0);
    clock.set(new Date(monthlySlotFor(member, START, END).getTime() + 1));
    await ticker.tick();
    const granted = await db.prisma.monthlyScanGrant.findMany();
    expect(granted.map((grant) => grant.monitoredSiteId)).toEqual([member]);
  });

  it('lets a second site switched on after the first take a slot nobody was promised', async () => {
    const w = await world('Pro');
    await addSite(w);
    const ticker = scheduler();
    await ticker.tick();
    advanceDays(1);
    await addSite(w);
    await addSite(w);
    advanceDays(28);
    await ticker.tick();
    expect(await db.prisma.monthlyScanGrant.count()).toBe(3);
    await addSite(w);
    await ticker.tick();
    expect(await db.prisma.monthlyScanGrant.count()).toBe(3);
  });
});

describe('weekly runs in grace (D-C20)', () => {
  it('still runs in a grace week when the paid period already holds all its runs', async () => {
    const w = await world('Pro', 'past_due');
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { pastDueSince: END },
    });
    const site = await addSite(w, { activatedAt: START });
    for (let week = 0; week < 5; week += 1) {
      await db.prisma.visibilityRun.create({
        data: {
          monitoredSiteId: site.id,
          accountId: w.accountId,
          subscriptionId: w.subscription.id,
          cadence: 'weekly',
          periodKey: `2027-W0${1 + week}`,
          billingPeriodStart: START,
          scheduledFor: START,
          status: 'completed',
        },
      });
    }
    await db.prisma.monitoringBudget.create({
      data: {
        accountId: w.accountId,
        subscriptionId: w.subscription.id,
        billingPeriodStart: START,
        kind: 'weekly-runs',
        capMicroUsd: 10_750_000n,
        committedMicroUsd: 4_000_000n,
      },
    });
    clock.set(new Date(END.getTime() + 3 * DAY_MS));
    const result = await scheduler().tick();
    expect(result?.weeklyRunsCreated).toBe(1);
    expect(await db.prisma.visibilityRun.count({ where: { status: 'pending' } })).toBe(1);
  });
});
