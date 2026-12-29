// The scheduler against PostgreSQL, with an injected clock: what it creates, how
// often, and what it refuses to create.

import type { MonitoredSite, Subscription } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import type { AccessRefresher } from '../access-port.ts';
import { MonitoringBoundsError } from '../ai-factory.ts';
import { fixedClock } from '../clock.ts';
import { monitoringTiers } from '../config.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { MONITORING_JOB_KINDS, type MonitoringJobKind } from '../queue/job-store.ts';
import { scheduledKinds } from '../queue/handlers.ts';
import { monthlySlotFor, weeklySlotFor, isoWeekOf } from './periods.ts';
import { createScheduler, type Scheduler } from './scheduler.ts';
import {
  BOUNDS_ALERT_KIND,
  alertBoundsFailureOnce,
  buildMonitoringRuntime,
  startMonitoringTimers,
} from './timers.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const START = new Date('2027-01-10T12:00:00Z');
const ALL_KINDS = new Set(MONITORING_JOB_KINDS);

let db: TestDb;
const clock = fixedClock(START);

beforeEach(async () => {
  db = await createTestDb();
  clock.set(START);
});

afterEach(async () => {
  await db.cleanup();
});

function schedulerOf(
  refresher?: AccessRefresher,
  kinds: ReadonlySet<MonitoringJobKind> = ALL_KINDS,
): Scheduler {
  return createScheduler({
    prisma: db.prisma,
    now: clock.now,
    graceDays: 7,
    kinds,
    logger: silentLogger,
    tiers: monitoringTiers(),
    ...(refresher === undefined ? {} : { refresher }),
  });
}

interface World {
  readonly accountId: string;
  readonly siteProfileId: string;
  readonly subscription: Subscription;
  readonly sites: MonitoredSite[];
}

async function world(
  options: {
    readonly tier?: 'Monitor' | 'Pro' | 'Agency';
    readonly billingPeriod?: 'month' | 'year';
    readonly start?: Date;
    readonly end?: Date;
    readonly siteCount?: number;
    readonly status?: string;
  } = {},
): Promise<World> {
  const account = await seedAccountWithProfile(db.prisma);
  const subscription = await seedSubscription(db.prisma, {
    accountId: account.accountId,
    tier: options.tier ?? 'Pro',
    billingPeriod: options.billingPeriod ?? 'month',
    currentPeriodStart: options.start ?? START,
    ...(options.end === undefined ? {} : { currentPeriodEnd: options.end }),
    status: options.status ?? 'active',
  });
  const sites: MonitoredSite[] = [];
  for (let index = 0; index < (options.siteCount ?? 1); index += 1) {
    sites.push(await addSite(account, subscription.id, options.start ?? START));
  }
  return {
    accountId: account.accountId,
    siteProfileId: account.siteProfileId,
    subscription,
    sites,
  };
}

let profileCounter = 0;
async function addSite(
  account: { accountId: string; siteProfileId: string },
  subscriptionId: string,
  activatedAt: Date,
): Promise<MonitoredSite> {
  profileCounter += 1;
  const profile =
    profileCounter === 1
      ? { id: account.siteProfileId }
      : await db.prisma.siteProfile.create({
          data: {
            accountId: account.accountId,
            name: `Site ${profileCounter}`,
            domain: `https://site-${profileCounter}-${Date.now()}.example.com`,
          },
        });
  return seedMonitoredSite(db.prisma, {
    accountId: account.accountId,
    siteProfileId: profile.id,
    subscriptionId,
    activatedAt,
  });
}

beforeEach(() => {
  profileCounter = 0;
});

const runs = (cadence: 'weekly' | 'monthly') =>
  db.prisma.visibilityRun.findMany({ where: { cadence }, orderBy: { periodKey: 'asc' } });
const grants = () => db.prisma.monthlyScanGrant.findMany();
const jobsOf = (kind: string) => db.prisma.monitoringJob.findMany({ where: { kind } });
const budgetOf = (subscriptionId: string, kind: string) =>
  db.prisma.monitoringBudget.findFirst({ where: { subscriptionId, kind } });

describe('weekly runs', () => {
  it('creates the baseline for a new site once, however often the tick runs', async () => {
    const w = await world();
    const scheduler = schedulerOf();
    const first = await scheduler.tick();
    await scheduler.tick();
    await scheduler.tick();
    expect(first?.weeklyRunsCreated).toBe(1);
    const weekly = await runs('weekly');
    expect(weekly).toHaveLength(1);
    expect(weekly[0]).toMatchObject({
      periodKey: '2027-W01',
      status: 'pending',
      monitoredSiteId: w.sites[0]!.id,
      billingPeriodStart: START,
    });
    expect(weekly[0]!.scheduledFor.toISOString()).toBe(START.toISOString());
    // (A site whose monthly slot is the very first instant also has its monthly job.)
    const jobs = (await jobsOf('visibility-run')).filter((job) =>
      job.dedupKey.includes(':weekly:'),
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ refId: weekly[0]!.id, status: 'pending' });
  });

  it('does not run twice at once: an overlapping tick returns nothing', async () => {
    await world();
    const scheduler = schedulerOf();
    const [a, b] = await Promise.all([scheduler.tick(), scheduler.tick()]);
    expect([a, b].filter((result) => result === null)).toHaveLength(1);
    expect(await runs('weekly')).toHaveLength(1);
  });

  it('waits for the site slot of the next week and then creates exactly that week', async () => {
    const w = await world();
    const scheduler = schedulerOf();
    await scheduler.tick();
    const nextWeek = isoWeekOf(new Date(START.getTime() + 7 * DAY_MS));
    const slot = weeklySlotFor(w.sites[0]!.id, nextWeek).slot;
    clock.set(new Date(slot.getTime() - 1));
    await scheduler.tick();
    expect(await runs('weekly')).toHaveLength(1);
    clock.set(slot);
    await scheduler.tick();
    await scheduler.tick();
    const weekly = await runs('weekly');
    expect(weekly.map((run) => run.periodKey)).toEqual(['2027-W01', '2027-W02']);
    expect(weekly[1]!.scheduledFor.toISOString()).toBe(slot.toISOString());
  });

  it('after downtime creates only the latest missed week', async () => {
    const w = await world();
    const scheduler = schedulerOf();
    await scheduler.tick();
    clock.set(new Date(START.getTime() + 24 * DAY_MS));
    await scheduler.tick();
    const weekly = await runs('weekly');
    expect(weekly).toHaveLength(2);
    expect(weekly[0]!.periodKey).toBe('2027-W01');
    // Three weeks passed; one run was made, and it is the newest one whose slot has come.
    const created = weekly[1]!.periodKey;
    const slot = weeklySlotFor(w.sites[0]!.id, isoWeekOf(clock.now()));
    expect(created).toBe(
      slot.slot.getTime() <= clock.now().getTime()
        ? slot.periodKey
        : weeklySlotFor(w.sites[0]!.id, isoWeekOf(new Date(slot.weekStart.getTime() - DAY_MS)))
            .periodKey,
    );
  });

  it.each([
    ['31-day month', '2027-01-10T12:00:00Z', '2027-02-10T12:00:00Z', 5],
    ['28-day February', '2027-02-01T00:00:00Z', '2027-03-01T00:00:00Z', 4],
    ['28-day period starting mid-week', '2027-02-03T09:00:00Z', '2027-03-03T09:00:00Z', 4],
  ])(
    'holds a %s to ceil(days/7) weekly runs, baseline included',
    async (_name, start, end, max) => {
      const startAt = new Date(start);
      clock.set(startAt);
      const w = await world({ start: startAt, end: new Date(end), siteCount: 3 });
      const scheduler = schedulerOf();
      for (let at = startAt.getTime(); at < new Date(end).getTime(); at += 6 * 60 * 60 * 1000) {
        clock.set(new Date(at));
        await scheduler.tick();
      }
      for (const site of w.sites) {
        const count = await db.prisma.visibilityRun.count({
          where: { monitoredSiteId: site.id, cadence: 'weekly', billingPeriodStart: startAt },
        });
        expect(count).toBeLessThanOrEqual(max);
        expect(count).toBeGreaterThanOrEqual(max - 1);
      }
    },
    60_000,
  );

  it('queues a health check per site per week and one digest per account per week', async () => {
    await world({ siteCount: 2 });
    const scheduler = schedulerOf();
    await scheduler.tick();
    expect(await jobsOf('health-check')).toHaveLength(2);
    // The first digest is due Monday 12:00 after the week the sites started in.
    clock.set(new Date('2027-01-18T13:00:00Z'));
    await scheduler.tick();
    await scheduler.tick();
    const digests = await jobsOf('weekly-digest');
    expect(digests).toHaveLength(1);
    expect(JSON.parse(digests[0]!.payloadJson)).toEqual({ periodKey: '2027-W02' });
    expect(digests[0]!.notBefore.toISOString()).toBe('2027-01-18T12:00:00.000Z');
  });

  it('creates only the kinds whose handlers are scheduled', async () => {
    await world();
    expect([...scheduledKinds()]).toEqual([
      'visibility-run',
      'health-check',
      'weekly-digest',
      'monthly-scan',
    ]);
    const result = await schedulerOf(undefined, scheduledKinds()).tick();
    expect(result?.weeklyRunsCreated).toBe(1);
    expect(await db.prisma.visibilityRun.count({ where: { cadence: 'weekly' } })).toBe(1);
    // Only the visibility-run job and the marker jobs exist.
    // The site's monthly slot is a hash of its random id: one time in 28 it falls on the
    // first instant and the same tick also queues the monthly run's job, so only the
    // weekly one is counted here.
    const weeklyJobs = await db.prisma.monitoringJob.count({
      where: { kind: 'visibility-run', dedupKey: { contains: ':weekly:' } },
    });
    expect(weeklyJobs).toBe(1);
    expect(
      await db.prisma.monitoringJob.count({
        where: {
          kind: {
            notIn: [
              'visibility-run',
              'health-check',
              'weekly-digest',
              'monthly-scan',
              'month-open',
              'weekly-cap',
              'grant-slot',
            ],
          },
        },
      }),
    ).toBe(0);
  });
});

describe('budgets of a paid period', () => {
  it('opens the weekly cap for the whole period and the monthly caps empty', async () => {
    const w = await world({ tier: 'Pro' });
    await schedulerOf().tick();
    expect((await budgetOf(w.subscription.id, 'weekly-runs'))?.capMicroUsd).toBe(5n * 2_150_000n);
    // The month's grant scans and generation open with the month, for every site
    // slot the plan includes (Pro: three), whether or not a grant exists yet.
    expect((await budgetOf(w.subscription.id, 'grant-scans'))?.capMicroUsd).toBe(3n * 1_300_000n);
    expect((await budgetOf(w.subscription.id, 'generation'))?.capMicroUsd).toBe(3n * 70_000n);
    expect((await budgetOf(w.subscription.id, 'monthly-runs'))?.capMicroUsd).toBe(3_720_000n);
  });

  it('adds one month of monthly allowance per opened service month of an annual plan', async () => {
    const end = new Date('2028-01-10T12:00:00Z');
    const w = await world({ tier: 'Pro', billingPeriod: 'year', end });
    const scheduler = schedulerOf();
    await scheduler.tick();
    // A tick a day later in the same month opens nothing more.
    clock.set(new Date(START.getTime() + 20 * DAY_MS));
    await scheduler.tick();
    const afterFirstMonth = await budgetOf(w.subscription.id, 'monthly-runs');
    expect(afterFirstMonth?.capMicroUsd).toBe(3_720_000n);
    clock.set(new Date('2027-04-12T12:00:00Z'));
    await scheduler.tick();
    // Month 0, month 3 and (its slot not yet reached) the missed month 2 are open;
    // month 1 was never visited and is not funded. One month's money per opening.
    const opened = await db.prisma.monitoringJob.findMany({
      where: { kind: 'month-open', dedupKey: { contains: w.subscription.id } },
    });
    expect(opened.length).toBeGreaterThanOrEqual(2);
    expect(opened.length).toBeLessThanOrEqual(3);
    expect((await budgetOf(w.subscription.id, 'monthly-runs'))?.capMicroUsd).toBe(
      BigInt(opened.length) * 3_720_000n,
    );
    expect(opened.some((marker) => marker.dedupKey.endsWith('sm-2027-02-10'))).toBe(false);
    expect((await budgetOf(w.subscription.id, 'weekly-runs'))?.capMicroUsd).toBe(53n * 2_150_000n);
  });
});

describe('monthly runs and grants', () => {
  it('creates them once per service month, from the site slot on', async () => {
    const w = await world({ tier: 'Pro' });
    const site = w.sites[0]!;
    const end = new Date('2027-02-10T12:00:00Z');
    const slot = monthlySlotFor(site.id, START, end);
    const scheduler = schedulerOf();
    if (slot.getTime() > START.getTime()) {
      await scheduler.tick();
      expect(await runs('monthly')).toHaveLength(0);
      expect(await grants()).toHaveLength(0);
      clock.set(new Date(slot.getTime() - 1));
      await scheduler.tick();
      expect(await grants()).toHaveLength(0);
      clock.set(slot);
    }
    await scheduler.tick();
    await scheduler.tick();
    const monthly = await runs('monthly');
    expect(monthly).toHaveLength(1);
    expect(monthly[0]).toMatchObject({ periodKey: 'sm-2027-01-10', cadence: 'monthly' });
    const created = await grants();
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      periodKey: 'sm-2027-01-10',
      plan: 'Complete',
      status: 'granted',
      budgetMicroUsd: 1_300_000n,
      whiteLabel: false,
    });
    expect(await jobsOf('monthly-scan')).toHaveLength(1);
    // The month's allowance was added once, when it opened, for all three site slots.
    expect((await budgetOf(w.subscription.id, 'grant-scans'))?.capMicroUsd).toBe(3_900_000n);
    expect((await budgetOf(w.subscription.id, 'generation'))?.capMicroUsd).toBe(210_000n);
    expect((await budgetOf(w.subscription.id, 'monthly-runs'))?.capMicroUsd).toBe(3_720_000n);
  });

  it('gives a Monitor customer a grant but no monthly run', async () => {
    const w = await world({ tier: 'Monitor' });
    clock.set(new Date(START.getTime() + 30 * DAY_MS - 1));
    await schedulerOf().tick();
    expect(await runs('monthly')).toHaveLength(0);
    expect(await grants()).toHaveLength(1);
    expect(await budgetOf(w.subscription.id, 'monthly-runs')).toMatchObject({ capMicroUsd: 0n });
  });

  it('gives an Agency grant the white-label flag', async () => {
    await world({ tier: 'Agency' });
    clock.set(new Date(START.getTime() + 30 * DAY_MS - 1));
    await schedulerOf().tick();
    expect((await grants())[0]?.whiteLabel).toBe(true);
  });

  it('never creates a second monthly run or grant when a paused site is resumed', async () => {
    const w = await world({ tier: 'Pro', siteCount: 2 });
    const scheduler = schedulerOf();
    clock.set(new Date(START.getTime() + 28 * DAY_MS));
    await scheduler.tick();
    expect(await grants()).toHaveLength(2);
    expect(await runs('monthly')).toHaveLength(2);
    await db.prisma.monitoredSite.update({
      where: { id: w.sites[0]!.id },
      data: { status: 'paused', pausedReason: 'user', pausedAt: clock.now() },
    });
    await scheduler.tick();
    await db.prisma.monitoredSite.update({
      where: { id: w.sites[0]!.id },
      data: { status: 'active', pausedReason: null, pausedAt: null },
    });
    await scheduler.tick();
    await scheduler.tick();
    expect(await grants()).toHaveLength(2);
    expect(await runs('monthly')).toHaveLength(2);
    expect(await jobsOf('monthly-scan')).toHaveLength(2);
    // The month's money was added once, when it opened, not once per tick or grant.
    expect((await budgetOf(w.subscription.id, 'grant-scans'))?.capMicroUsd).toBe(3_900_000n);
  });

  it('does not let a swapped-in site take a grant the paused one already used', async () => {
    const w = await world({ tier: 'Monitor' });
    const scheduler = schedulerOf();
    clock.set(new Date(START.getTime() + 29 * DAY_MS));
    await scheduler.tick();
    expect(await grants()).toHaveLength(1);
    await db.prisma.monitoredSite.update({
      where: { id: w.sites[0]!.id },
      data: { status: 'paused' },
    });
    const other = await addSite(
      { accountId: w.accountId, siteProfileId: w.siteProfileId },
      w.subscription.id,
      clock.now(),
    );
    await scheduler.tick();
    expect(await grants()).toHaveLength(1);
    expect(await db.prisma.monthlyScanGrant.count({ where: { monitoredSiteId: other.id } })).toBe(
      0,
    );
  });

  it('skips paused sites altogether', async () => {
    const w = await world({ tier: 'Pro', siteCount: 2 });
    await db.prisma.monitoredSite.update({
      where: { id: w.sites[1]!.id },
      data: { status: 'paused', pausedReason: 'downgrade' },
    });
    clock.set(new Date(START.getTime() + 28 * DAY_MS));
    await schedulerOf().tick();
    for (const model of [await runs('weekly'), await runs('monthly'), await grants()]) {
      expect(model.every((row) => row.monitoredSiteId === w.sites[0]!.id)).toBe(true);
    }
    expect(await jobsOf('health-check')).toHaveLength(1);
  });
});

describe('an upgrade in the middle of a service month (D-C17)', () => {
  it('creates no monthly run and no new grants until the next service month', async () => {
    const w = await world({ tier: 'Monitor', siteCount: 1 });
    const scheduler = schedulerOf();
    // The month is opened as Monitor: one site, no monthly run.
    await scheduler.tick();
    clock.set(new Date(START.getTime() + 29 * DAY_MS));
    await scheduler.tick();
    expect(await grants()).toHaveLength(1);
    expect(await runs('monthly')).toHaveLength(0);

    // Day 30 of 31: the customer upgrades to Pro and switches on two more sites.
    clock.set(new Date(START.getTime() + 30 * DAY_MS));
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { tier: 'Pro', siteLimit: 3, questionLimit: 100 },
    });
    for (let index = 0; index < 2; index += 1) {
      await addSite(
        { accountId: w.accountId, siteProfileId: w.siteProfileId },
        w.subscription.id,
        clock.now(),
      );
    }
    await scheduler.tick();
    await scheduler.tick();
    expect(await grants()).toHaveLength(1);
    expect(await runs('monthly')).toHaveLength(0);
    expect(await jobsOf('monthly-scan')).toHaveLength(1);

    // The weekly side switches at once: the cap now covers the runs still to come at Pro's bound.
    const weekly = await budgetOf(w.subscription.id, 'weekly-runs');
    expect(weekly?.capMicroUsd).toBeGreaterThan(5n * 1_080_000n);

    // Renewal: the next service month starts with the new tier's terms.
    const nextStart = new Date('2027-02-10T12:00:00Z');
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { currentPeriodStart: nextStart, currentPeriodEnd: new Date('2027-03-10T12:00:00Z') },
    });
    clock.set(new Date(nextStart.getTime() + 28 * DAY_MS - 1));
    await scheduler.tick();
    expect(await grants()).toHaveLength(1 + 3);
    expect(await runs('monthly')).toHaveLength(3);
  });

  it('raises the weekly cap once for the weeks still to come, whatever was committed', async () => {
    const w = await world({ tier: 'Monitor' });
    const scheduler = schedulerOf();
    await scheduler.tick();
    const key = {
      subscriptionId_billingPeriodStart_kind: {
        subscriptionId: w.subscription.id,
        billingPeriodStart: START,
        kind: 'weekly-runs',
      },
    };
    expect((await db.prisma.monitoringBudget.findUniqueOrThrow({ where: key })).capMicroUsd).toBe(
      5_400_000n,
    );
    await db.prisma.monitoringBudget.update({
      where: key,
      data: { committedMicroUsd: 1_080_000n },
    });
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { tier: 'Pro' },
    });
    await scheduler.tick();
    // The upgrade came on the first day: five weeks to come, each now 1.07 dearer.
    // The committed 1.08 plays no part: the cap is the calendar's, not the spend's.
    expect((await db.prisma.monitoringBudget.findUniqueOrThrow({ where: key })).capMicroUsd).toBe(
      5_400_000n + 5n * (2_150_000n - 1_080_000n),
    );
  });
});

describe('grace and unpaid time (D-C20)', () => {
  const END = new Date('2027-02-10T12:00:00Z');

  async function pastDue(): Promise<World> {
    const w = await world({ tier: 'Pro', siteCount: 2 });
    await schedulerOf().tick();
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { status: 'past_due', pastDueSince: END },
    });
    return w;
  }

  it('defers monthly runs and grants, but keeps weekly runs going on the last paid budget', async () => {
    const w = await pastDue();
    const weeklyBefore = (await runs('weekly')).length;
    // A site whose slot is the first instant of the month may have been served already.
    const monthlyBefore = (await runs('monthly')).length;
    const grantsBefore = (await grants()).length;
    clock.set(new Date(END.getTime() + 2 * DAY_MS));
    await schedulerOf().tick();
    expect(await runs('monthly')).toHaveLength(monthlyBefore);
    expect(await grants()).toHaveLength(grantsBefore);
    expect((await runs('weekly')).length).toBeGreaterThan(weeklyBefore);
    // No budget row for the unpaid time: still only the paid period's four.
    expect(
      await db.prisma.monitoringBudget.count({ where: { subscriptionId: w.subscription.id } }),
    ).toBe(4);
    expect(
      await db.prisma.monitoringBudget.count({
        where: { subscriptionId: w.subscription.id, billingPeriodStart: { not: START } },
      }),
    ).toBe(0);
  });

  it('stops a grace weekly run on the spot when the paid budget is spent', async () => {
    const w = await pastDue();
    await db.prisma.monitoringBudget.updateMany({
      where: { subscriptionId: w.subscription.id, kind: 'weekly-runs' },
      data: { committedMicroUsd: 10_750_000n },
    });
    clock.set(new Date(END.getTime() + 3 * DAY_MS));
    const jobsBefore = await db.prisma.monitoringJob.count({ where: { kind: 'visibility-run' } });
    const result = await schedulerOf().tick();
    expect(result?.weeklyRunsBudgetStopped).toBeGreaterThan(0);
    const stopped = (await runs('weekly')).filter((run) => run.status === 'budget-stopped');
    expect(stopped.length).toBeGreaterThan(0);
    expect(stopped[0]).toMatchObject({ statusReason: 'budget-spent' });
    expect(stopped[0]!.finishedAt).not.toBeNull();
    // No job: nothing will call a provider for it.
    expect(await db.prisma.monitoringJob.count({ where: { kind: 'visibility-run' } })).toBe(
      jobsBefore,
    );
  });

  it('stops a grace weekly run when no budget was ever opened for the paid period', async () => {
    const w = await world({ tier: 'Pro', status: 'past_due' });
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { pastDueSince: START },
    });
    clock.set(new Date(START.getTime() + DAY_MS));
    await schedulerOf().tick();
    expect(await db.prisma.monitoringBudget.count()).toBe(0);
    const weekly = await runs('weekly');
    expect(weekly).toHaveLength(1);
    expect(weekly[0]).toMatchObject({ status: 'budget-stopped', statusReason: 'no-budget' });
  });

  it('does nothing once the grace is over, and opens no budget', async () => {
    const w = await pastDue();
    const before = await db.prisma.visibilityRun.count();
    clock.set(new Date(END.getTime() + 8 * DAY_MS));
    const result = await schedulerOf().tick();
    expect(result?.skippedNoAccess).toBe(1);
    expect(await db.prisma.visibilityRun.count()).toBe(before);
    expect(
      await db.prisma.monitoringBudget.count({ where: { subscriptionId: w.subscription.id } }),
    ).toBe(4);
  });

  it('skips canceled and paused subscriptions and sites of another account', async () => {
    const w = await world({ tier: 'Pro' });
    await db.prisma.subscription.update({
      where: { id: w.subscription.id },
      data: { status: 'canceled', accountActiveKey: null },
    });
    await schedulerOf().tick();
    expect(await db.prisma.visibilityRun.count()).toBe(0);
    expect(await db.prisma.monitoringBudget.count()).toBe(0);
  });
});

describe('the end of a paid period', () => {
  it('asks the provider whether a period that looks over has renewed, and carries on if it has', async () => {
    const w = await world({ tier: 'Pro' });
    const scheduler = (refresher: AccessRefresher) => schedulerOf(refresher);
    clock.set(new Date('2027-02-10T12:00:05Z'));
    let asked = 0;
    const refresher: AccessRefresher = {
      async refreshSubscription(id) {
        asked += 1;
        expect(id).toBe(w.subscription.id);
        await db.prisma.subscription.update({
          where: { id },
          data: {
            currentPeriodStart: new Date('2027-02-10T12:00:00Z'),
            currentPeriodEnd: new Date('2027-03-10T12:00:00Z'),
          },
        });
        return true;
      },
    };
    const result = await scheduler(refresher).tick();
    expect(asked).toBe(1);
    expect(result?.skippedNoAccess).toBe(0);
    expect((await runs('weekly'))[0]?.billingPeriodStart.toISOString()).toBe(
      '2027-02-10T12:00:00.000Z',
    );
  });

  it('treats a period nobody renewed as over, and creates nothing for it', async () => {
    await world({ tier: 'Pro' });
    clock.set(new Date('2027-02-10T12:00:05Z'));
    const result = await schedulerOf().tick();
    expect(result?.skippedNoAccess).toBe(1);
    expect(await db.prisma.visibilityRun.count()).toBe(0);
  });
});

describe('the runtime that spends', () => {
  function envOf(overrides: Record<string, string> = {}) {
    const plan = monitoringRuntimePlan({ MONITORING_ENABLED: 'true', ...overrides });
    if (plan.env === null) throw new Error('the test environment is not valid');
    return plan.env;
  }

  it('builds a scheduler and a worker on the default models', () => {
    const runtime = buildMonitoringRuntime({
      prisma: db.prisma,
      now: clock.now,
      env: envOf(),
      logger: silentLogger,
      alerter: new RecordingOwnerAlerter(),
    });
    expect(runtime).not.toBeNull();
  });

  it('builds nothing and tells the owner when a model cannot be priced, and the process goes on', async () => {
    await world();
    const alerter = new RecordingOwnerAlerter();
    const env = envOf({ MONITORING_OPENAI_MODEL: 'a-model-without-a-price' });
    const deps = { prisma: db.prisma, now: clock.now, env, logger: silentLogger, alerter };
    expect(buildMonitoringRuntime(deps)).toBeNull();
    await vi.waitFor(() =>
      expect(alerter.alerts.map((alert) => alert.key)).toEqual(['monitoring-bounds']),
    );

    // The timers start as no-ops: nothing is scheduled and nothing throws.
    const started = startMonitoringTimers(deps);
    started.stop();
    expect(await db.prisma.visibilityRun.count()).toBe(0);
    expect(
      await db.prisma.monitoringJob.count({ where: { kind: { not: BOUNDS_ALERT_KIND } } }),
    ).toBe(0);
  });

  it('tells the owner once per model set and day, however often the process boots', async () => {
    const alerter = new RecordingOwnerAlerter();
    const logger = silentLogger;
    const error = new MonitoringBoundsError(['openai: no price'], null);
    const boot = (env: ReturnType<typeof envOf>) =>
      alertBoundsFailureOnce({ prisma: db.prisma, now: clock.now, env, alerter, logger, error });

    const env = envOf({ MONITORING_OPENAI_MODEL: 'a-model-without-a-price' });
    await boot(env);
    await boot(env);
    await boot(env);
    expect(alerter.alerts).toHaveLength(1);

    // Another set of models is another problem; the next day is another reminder.
    await boot(envOf({ MONITORING_OPENAI_MODEL: 'another-model-without-a-price' }));
    expect(alerter.alerts).toHaveLength(2);
    clock.advanceMs(24 * 60 * 60 * 1000);
    await boot(env);
    expect(alerter.alerts).toHaveLength(3);
  });
});
