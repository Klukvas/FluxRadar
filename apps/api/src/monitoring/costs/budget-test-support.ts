// Shared by the database ledger's tests: the fixtures (an account, a subscription and its
// budgets), the injected clock and the helpers that read the counters back.
// `useBudgetDb` registers the database hooks of a test file.

import type { PrismaClient, Subscription } from '@prisma/client';
import type { SpendScope } from '@fluxradar/ai';
import { afterAll, beforeAll, beforeEach } from 'vitest';

import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, seedAccountWithProfile, type TestDb } from '../../test-utils/test-db.ts';
import { fixedClock } from '../clock.ts';
import { currentServiceMonthSlice } from '../scheduler/billing-periods.ts';
import { billingPeriodOf, MONTH_OPEN_JOB_KIND } from '../scheduler/period-budgets.ts';
import { monitoringTiers } from '../config.ts';
import { DbSpendLedger, ensureBudget, type AccountBudgetKind } from './budget.ts';
import { RecordingOwnerAlerter } from './owner-alert.ts';

export const PERIOD_START = new Date('2027-01-10T12:00:00Z');
export const NOW = '2027-01-12T10:00:00Z';
export const DAILY_CAP = 50_000_000;
export const SNAPSHOT_CAP = 5_000_000;
export const GRACE_DAYS = 7;
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Subscription states in which monitoring access is over at NOW. */
export const ENDED_ACCESS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['refunded', { status: 'canceled' }],
  [
    'unpaid after the grace',
    { status: 'past_due', pastDueSince: new Date(Date.parse(NOW) - 8 * DAY_MS) },
  ],
  [
    'cancelled and ended',
    { status: 'scheduled_cancel', currentPeriodEnd: new Date(Date.parse(NOW) - 3_600_000) },
  ],
  ['paused', { status: 'paused' }],
];

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const db: TestDb = {} as TestDb;
export const clock = fixedClock(NOW);
export const alerter = new RecordingOwnerAlerter();

export function ledgerOf(
  overrides: {
    daily?: number;
    snapshot?: number;
    prisma?: PrismaClient;
    lockTimeoutMs?: number;
  } = {},
): DbSpendLedger {
  return new DbSpendLedger({
    prisma: overrides.prisma ?? db.prisma,
    now: clock.now,
    dailyCapMicroUsd: overrides.daily ?? DAILY_CAP,
    snapshotDailyCapMicroUsd: overrides.snapshot ?? SNAPSHOT_CAP,
    alerter,
    graceDays: GRACE_DAYS,
    tiers: monitoringTiers(),
    ...(overrides.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: overrides.lockTimeoutMs }),
  });
}

export interface Fixture {
  readonly accountId: string;
  readonly siteId: string;
  readonly subscriptionId: string;
  readonly scope: (kind?: AccountBudgetKind) => SpendScope;
}

export async function fixture(
  budgets: Partial<Record<AccountBudgetKind, bigint>> = {
    'weekly-runs': 10_000_000n,
    generation: 10_000_000n,
  },
  tier: 'Monitor' | 'Pro' | 'Agency' = 'Pro',
): Promise<Fixture> {
  const account = await seedAccountWithProfile(db.prisma);
  const subscription = await seedSubscription(db.prisma, {
    accountId: account.accountId,
    tier,
    currentPeriodStart: PERIOD_START,
  });
  const site = await seedMonitoredSite(db.prisma, {
    accountId: account.accountId,
    siteProfileId: account.siteProfileId,
    subscriptionId: subscription.id,
  });
  for (const [kind, cap] of Object.entries(budgets)) {
    await ensureBudget(
      db.prisma,
      {
        accountId: account.accountId,
        subscriptionId: subscription.id,
        billingPeriodStart: PERIOD_START,
      },
      kind as AccountBudgetKind,
      cap,
    );
  }
  if (budgets.generation !== undefined) await markServiceMonthOpened(subscription);
  return {
    accountId: account.accountId,
    siteId: site.id,
    subscriptionId: subscription.id,
    scope: (kind = 'generation') => ({
      kind,
      accountId: account.accountId,
      subscriptionId: subscription.id,
      billingPeriodStart: PERIOD_START.toISOString(),
    }),
  };
}

/**
 * A fixture's budget rows carry the caps a test chose, so the service month counts as
 * already opened (the scheduler leaves a row and its marker together): the ledger must
 * not add the month's allowance on top when a generation asks for money (D-C79).
 */
async function markServiceMonthOpened(subscription: Subscription): Promise<void> {
  const slice = currentServiceMonthSlice(billingPeriodOf(subscription), new Date(NOW));
  await db.prisma.monitoringJob.create({
    data: {
      kind: MONTH_OPEN_JOB_KIND,
      dedupKey: `${MONTH_OPEN_JOB_KIND}:${subscription.id}:${slice.key}`,
      accountId: subscription.accountId,
      status: 'done',
      statusReason: 'marker',
      payloadJson: JSON.stringify({
        tier: subscription.tier,
        siteLimit: subscription.siteLimit,
        memberSiteIds: [],
      }),
      notBefore: new Date(NOW),
    },
  });
}

export async function committed(
  f: Fixture,
  kind: AccountBudgetKind = 'generation',
): Promise<number> {
  const row = await db.prisma.monitoringBudget.findUniqueOrThrow({
    where: {
      subscriptionId_billingPeriodStart_kind: {
        subscriptionId: f.subscriptionId,
        billingPeriodStart: PERIOD_START,
        kind,
      },
    },
  });
  return Number(row.committedMicroUsd);
}

/** A run with a plan big enough that only the cadence's bound limits it, unless a test says otherwise. */
export async function runOf(
  f: Fixture,
  cadence: 'weekly' | 'monthly',
  plan: { plannedAnswers?: number; extraRequestsCap?: number; siteId?: string } = {},
) {
  return db.prisma.visibilityRun.create({
    data: {
      monitoredSiteId: plan.siteId ?? f.siteId,
      accountId: f.accountId,
      subscriptionId: f.subscriptionId,
      cadence,
      periodKey: cadence === 'weekly' ? '2027-W02' : 'sm-2027-01-10',
      billingPeriodStart: PERIOD_START,
      scheduledFor: new Date(NOW),
      plannedAnswers: plan.plannedAnswers ?? 1_000,
      extraRequestsCap: plan.extraRequestsCap ?? 100,
    },
  });
}

/** A further active site of the fixture's account, for runs that share one week's bound. */
export async function addSite(f: Fixture): Promise<string> {
  const profile = await db.prisma.siteProfile.create({
    data: {
      accountId: f.accountId,
      name: 'Another site',
      domain: `https://another-${String(Math.random()).slice(2)}.example.com`,
    },
  });
  const site = await seedMonitoredSite(db.prisma, {
    accountId: f.accountId,
    siteProfileId: profile.id,
    subscriptionId: f.subscriptionId,
  });
  return site.id;
}

export async function dayCommitted(day: string, kind: 'all' | 'snapshot' = 'all'): Promise<number> {
  const row = await db.prisma.serviceBudgetDay.findUnique({ where: { day_kind: { day, kind } } });
  return Number(row?.committedMicroUsd ?? 0n);
}

export function useBudgetDb(): TestDb {
  beforeAll(async () => {
    Object.assign(db, await createTestDb());
  });
  afterAll(async () => {
    await db.cleanup();
  });
  beforeEach(async () => {
    await db.prisma.serviceBudgetDay.deleteMany();
    alerter.alerts.length = 0;
    clock.set(NOW);
  });
  return db;
}
