// The money the scheduler opens, against PostgreSQL: a weekly cap that only the
// calendar and the tier can move, a month's grant and generation allowance that
// a deleted profile cannot reopen, and grant slots that a swap cannot multiply.

import { SpendLimitReachedError } from '@fluxradar/ai';
import type { MonitoredSite, Prisma, Subscription } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import { createPrismaClient } from '../../db.ts';
import { fixedClock } from '../clock.ts';
import { monitoringTiers } from '../config.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { openGenerationMoney } from '../costs/generation-money.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { ensureBudget } from '../costs/period-budget-rows.ts';
import { inTimeZone } from '../db-time-test-support.ts';
import { MONITORING_JOB_KINDS } from '../queue/job-store.ts';
import { weeklySlotFor, isoWeekOf, monthlySlotFor } from './periods.ts';
import { createScheduler } from './scheduler.ts';
import { billingPeriodOf, budgetKeyOf } from './period-budgets.ts';
import { provisionWeeklyCap, weeksLeftInPeriod } from './weekly-cap.ts';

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
  /** A past-due Pro subscription whose paid period already holds runs for 2027-W01..W05. */
  async function graceWorld(siteId?: string) {
    const w = await world('Pro', 'past_due');
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { pastDueSince: END },
    });
    const site = await addSite(w, {
      activatedAt: START,
      ...(siteId === undefined ? {} : { id: siteId }),
    });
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
    return site;
  }

  // The week's run is made at the site's own slot, and a site's slot comes from its id
  // alone. A tick in the middle of a week therefore creates the run for some sites and
  // not for others (the slot is still ahead), which is right; a test that picks a random
  // id and a mid-week tick fails one time in five. This one ticks once every slot of the
  // week before has passed, so the id cannot matter.
  it('still runs in a grace week when the paid period already holds all its runs', async () => {
    await graceWorld();
    clock.set(new Date('2027-02-15T00:00:00Z'));
    const result = await scheduler().tick();
    expect(result?.weeklyRunsCreated).toBe(1);
    expect(await db.prisma.visibilityRun.count({ where: { status: 'pending' } })).toBe(1);
  });

  it('waits for the site slot of the week in grace, and creates the run when it comes', async () => {
    const tickAt = new Date('2027-02-13T12:00:00Z');
    const week = isoWeekOf(tickAt);
    const siteId = Array.from({ length: 200 }, (_unused, index) => `grace-late-${index}`).find(
      (candidate) => weeklySlotFor(candidate, week).slot.getTime() > tickAt.getTime(),
    )!;
    await graceWorld(siteId);
    clock.set(tickAt);
    expect((await scheduler().tick())?.weeklyRunsCreated).toBe(0);
    clock.set(new Date('2027-02-15T00:00:00Z'));
    expect((await scheduler().tick())?.weeklyRunsCreated).toBe(1);
  });
});

describe('opening the money from several schedulers at once (N1)', () => {
  it('lets three overlapping schedulers open one Agency account without an error and to exact caps', async () => {
    const tiers = monitoringTiers();
    for (let round = 0; round < 3; round += 1) {
      const w = await world('Agency');
      for (let index = 0; index < 10; index += 1) {
        await addSite(w, { activatedAt: new Date(START.getTime() + index * 1000) });
      }
      clock.set(new Date(START.getTime() + 29 * DAY_MS));
      // Each scheduler has its own connections, as separate processes would.
      const clients = [1, 2, 3].map(() => createPrismaClient(db.databaseUrl));
      const make = (client: ReturnType<typeof createPrismaClient>) =>
        createScheduler({
          prisma: client,
          now: clock.now,
          graceDays: 7,
          kinds: new Set(MONITORING_JOB_KINDS),
          logger: silentLogger,
          tiers,
        });
      const results = await Promise.all(clients.map((client) => make(client).tick()));
      await Promise.all(clients.map((client) => client.$disconnect()));
      expect(results.map((result) => result?.errors)).toEqual([0, 0, 0]);
      expect(await capOf(w, 'weekly-runs')).toBe(
        5n * BigInt(tiers.tiers.Agency.weeklyRunBoundMicroUsd),
      );
      expect(await capOf(w, 'generation')).toBe(
        10n * BigInt(tiers.tiers.Agency.generationBudgetMicroUsd),
      );
      expect(await capOf(w, 'grant-scans')).toBe(
        10n * BigInt(tiers.tiers.Agency.grantScanBudgetMicroUsd),
      );
      clock.set(START);
    }
  });
});

describe('the weekly cap when two schedulers see two tiers (R)', () => {
  it('ends at the higher tier whichever scheduler gets there first', async () => {
    const tiers = monitoringTiers();
    for (let round = 0; round < 8; round += 1) {
      const w = await world('Pro');
      const pro = w.subscription;
      const agency = { ...pro, tier: 'Agency' };
      const run = (subscription: Subscription) =>
        provisionWeeklyCap(
          db.prisma,
          subscription,
          billingPeriodOf(subscription),
          budgetKeyOf(subscription),
          tiers,
          START,
        );
      await Promise.all(round % 2 === 0 ? [run(pro), run(agency)] : [run(agency), run(pro)]);
      expect(await capOf(w, 'weekly-runs')).toBe(
        5n * BigInt(tiers.tiers.Agency.weeklyRunBoundMicroUsd),
      );
    }
  });
});

describe('generation money on demand (D-C22)', () => {
  function ledgerAt(prismaClient = db.prisma) {
    return new DbSpendLedger({
      prisma: prismaClient,
      now: clock.now,
      dailyCapMicroUsd: 30_000_000,
      snapshotDailyCapMicroUsd: 5_000_000,
      alerter: new RecordingOwnerAlerter(),
      graceDays: 7,
      tiers: monitoringTiers(),
    });
  }
  const generationScope = (w: World, monitoredSiteId?: string) =>
    ({
      kind: 'generation',
      accountId: w.accountId,
      subscriptionId: w.subscription.id,
      billingPeriodStart: START.toISOString(),
      ...(monitoredSiteId === undefined ? {} : { monitoredSiteId }),
    }) as const;

  it('opens the period and the month for a brand-new subscription, before any tick', async () => {
    const w = await world('Monitor');
    const site = await addSite(w);
    const scope = generationScope(w, site.id);
    await ledgerAt().reserve({ amountMicroUsd: 35_000, scope, label: 'generate:1' });
    await ledgerAt().reserve({ amountMicroUsd: 35_000, scope, label: 'generate:2' });
    await expect(
      ledgerAt().reserve({ amountMicroUsd: 1, scope, label: 'generate:3' }),
    ).rejects.toMatchObject({ limit: 'budget' });
    expect(await capOf(w, 'generation')).toBe(70_000n);
    // The tick that follows finds everything open and adds nothing.
    await scheduler().tick();
    expect(await capOf(w, 'generation')).toBe(70_000n);
    expect(await capOf(w, 'weekly-runs')).toBe(5_400_000n);
    expect(await db.prisma.monitoringJob.count({ where: { kind: 'month-open' } })).toBe(1);
  });

  it('opens nothing in a grace period', async () => {
    const w = await world('Monitor', 'past_due');
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { pastDueSince: new Date(START.getTime() + DAY_MS) },
    });
    clock.set(new Date(START.getTime() + 2 * DAY_MS));
    await expect(
      ledgerAt().reserve({ amountMicroUsd: 1_000, scope: generationScope(w), label: 'gen' }),
    ).rejects.toMatchObject({ limit: 'budget' });
    expect(await db.prisma.monitoringBudget.count()).toBe(0);
  });

  it('gives a site above the month frozen site limit its allowance once, and no more than the plan holds', async () => {
    const w = await world('Monitor');
    const first = await addSite(w);
    await scheduler().tick();
    expect(await capOf(w, 'generation')).toBe(70_000n);
    // A mid-month upgrade: the month stays frozen at one site slot.
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { tier: 'Pro', siteLimit: 3 },
    });
    const second = await addSite(w);
    const third = await addSite(w);
    const ledger = ledgerAt();
    const draw = (siteId: string, label: string) =>
      ledger.reserve({ amountMicroUsd: 35_000, scope: generationScope(w, siteId), label });
    await draw(first.id, 'first');
    await draw(second.id, 'second');
    await draw(third.id, 'third');
    await draw(second.id, 'second again');
    // Two sites above the frozen limit, one top-up each, however often they draw.
    expect(await capOf(w, 'generation')).toBe(3n * 70_000n);
    expect(await db.prisma.monitoringJob.count({ where: { kind: 'gen-site' } })).toBe(2);

    // Swapping a site does not buy another slot: the plan holds three.
    await swapSite(w, third);
    const fourth = await db.prisma.monitoredSite.findFirstOrThrow({
      where: { accountId: w.accountId, status: 'active' },
      orderBy: { createdAt: 'desc' },
    });
    await draw(fourth.id, 'fourth');
    expect(await capOf(w, 'generation')).toBe(3n * 70_000n);
    expect(await db.prisma.monitoringJob.count({ where: { kind: 'gen-site' } })).toBe(2);
  });

  it('a top-up racing the deletion of the account takes the account lock first and does not deadlock', async () => {
    const w = await world('Monitor');
    await addSite(w);
    await scheduler().tick();
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { tier: 'Pro', siteLimit: 3 },
    });
    const second = await addSite(w);
    let accountLocked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (accountLocked = resolve));

    // Deletion's own order: the account row, then, a moment later, the budget rows.
    const deletion = db.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${w.accountId} FOR UPDATE`;
        accountLocked();
        await new Promise((resolve) => setTimeout(resolve, 500));
        await tx.monitoringBudget.deleteMany({ where: { accountId: w.accountId } });
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
    await lockTaken;
    const draw = ledgerAt()
      .reserve({ amountMicroUsd: 35_000, scope: generationScope(w, second.id), label: 'second' })
      .then(
        () => 'drawn',
        (error: Error) => error.message,
      );

    await expect(deletion).resolves.toBeUndefined();
    expect(await draw).not.toMatch(/deadlock|40P01/i);
  });
});

/** The subscription's budget rows of one kind that no transaction holds. */
const unlockedBudgetRows = (w: World, kind: string) =>
  db.prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "MonitoringBudget"
    WHERE "subscriptionId" = ${w.subscription.id} AND "kind" = ${kind}
    FOR UPDATE SKIP LOCKED`;

/** A transaction that runs `look` right before it calls `monitoringJob[method]`. */
function lookingBefore(method: 'createMany' | 'count', look: () => Promise<void>) {
  return (tx: Prisma.TransactionClient): Prisma.TransactionClient =>
    new Proxy(tx, {
      get: (target, key) => {
        if (key !== 'monitoringJob') return Reflect.get(target, key);
        return new Proxy(target.monitoringJob, {
          get: (model, name) => {
            const member: unknown = Reflect.get(model, name);
            if (name !== method) return member;
            return async (args: unknown) => {
              await look();
              return (member as (query: unknown) => Promise<unknown>).call(model, args);
            };
          },
        });
      },
    });
}

describe('the budget row locks in a session of another time zone', () => {
  it('holds the weekly-runs row while the cap is marked', async () => {
    const w = await world('Monitor');
    const period = billingPeriodOf(w.subscription);
    const key = budgetKeyOf(w.subscription);
    // Committed beforehand, so another connection can see the row at all.
    await ensureBudget(db.prisma, key, 'weekly-runs', 1n);
    let unlocked: { id: string }[] | undefined;
    const zoned = inTimeZone(
      db.prisma,
      'Europe/Kyiv',
      lookingBefore('createMany', async () => {
        unlocked = await unlockedBudgetRows(w, 'weekly-runs');
      }),
    );

    await provisionWeeklyCap(zoned, w.subscription, period, key, monitoringTiers(), START);

    expect(unlocked).toEqual([]);
    expect(await unlockedBudgetRows(w, 'weekly-runs')).toHaveLength(1);
  });

  it('holds the generation row while a site is topped up', async () => {
    const w = await world('Monitor');
    await addSite(w);
    await scheduler().tick();
    const upgraded = await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { tier: 'Pro', siteLimit: 3 },
    });
    const second = await addSite(w);
    let unlocked: { id: string }[] | undefined;
    const zoned = inTimeZone(
      db.prisma,
      'Europe/Kyiv',
      lookingBefore('count', async () => {
        unlocked = await unlockedBudgetRows(w, 'generation');
      }),
    );

    await openGenerationMoney(zoned, upgraded, second.id, monitoringTiers(), START);

    expect(unlocked).toEqual([]);
    expect(await unlockedBudgetRows(w, 'generation')).toHaveLength(1);
  });
});
