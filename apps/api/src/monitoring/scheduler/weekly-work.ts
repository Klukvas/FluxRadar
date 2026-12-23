// The weekly work of one subscription: a visibility run and a health check per
// active site, and the digest per account.
//
// Each period is created with INSERT ... ON CONFLICT DO NOTHING on its natural
// key (site + cadence + ISO week), so a repeated tick, a second process or a
// restart can only ever find what is already there. After downtime only the
// newest period whose slot has passed is created; older ones stay missing, and
// the dashboard shows the gap.

import { randomUUID } from 'node:crypto';

import type { MonitoredSite, PrismaClient, Subscription } from '@prisma/client';

import { budgetRemaining } from '../costs/period-budget-rows.ts';
import { enqueueJob, type MonitoringJobKind } from '../queue/job-store.ts';
import { weeklyRunsPerPeriod, type BillingPeriod } from './billing-periods.ts';
import { DAY_MS, isoWeekKey, isoWeekOf, isoWeekStart, latestWeeklySlot } from './periods.ts';
import { billingPeriodOf } from './period-budgets.ts';

export interface WeeklyWorkDeps {
  readonly prisma: PrismaClient;
  readonly now: Date;
  readonly kinds: ReadonlySet<MonitoringJobKind>;
}

export interface WeeklyRunHistory {
  /** Weekly runs per site in the subscription's current billing period. */
  readonly inPeriod: ReadonlyMap<string, number>;
  /** The newest weekly period each site has a run for, in any billing period. */
  readonly newestPeriodKey: ReadonlyMap<string, string>;
}

export async function weeklyRunHistory(
  prisma: PrismaClient,
  subscription: Subscription,
  siteIds: readonly string[],
): Promise<WeeklyRunHistory> {
  const [inPeriod, newest] = await Promise.all([
    prisma.visibilityRun.groupBy({
      by: ['monitoredSiteId'],
      where: {
        subscriptionId: subscription.id,
        cadence: 'weekly',
        billingPeriodStart: subscription.currentPeriodStart,
        monitoredSiteId: { in: [...siteIds] },
      },
      _count: { _all: true },
    }),
    prisma.visibilityRun.groupBy({
      by: ['monitoredSiteId'],
      where: { cadence: 'weekly', monitoredSiteId: { in: [...siteIds] } },
      _max: { periodKey: true },
    }),
  ]);
  return {
    inPeriod: new Map(inPeriod.map((row) => [row.monitoredSiteId, row._count._all])),
    newestPeriodKey: new Map(
      newest.flatMap((row) =>
        row._max.periodKey === null ? [] : [[row.monitoredSiteId, row._max.periodKey] as const],
      ),
    ),
  };
}

export interface WeeklyWorkResult {
  readonly runsCreated: number;
  readonly runsBudgetStopped: number;
  readonly healthJobsCreated: number;
}

/**
 * A new site is asked at once (the baseline); after that, at its own slot of each
 * week. Null when the newest slot that has come is not newer than what the site
 * already has: the baseline of a week whose slot is still ahead must not be
 * followed by a run for the week before it. ISO week keys sort as dates do.
 */
function weeklyTarget(site: MonitoredSite, now: Date, newestKey: string | undefined) {
  if (newestKey === undefined) return { periodKey: isoWeekKey(now), scheduledFor: now };
  const slot = latestWeeklySlot(site.id, now);
  if (slot.periodKey <= newestKey) return null;
  return { periodKey: slot.periodKey, scheduledFor: slot.slot };
}

async function createWeeklyRun(
  deps: WeeklyWorkDeps,
  subscription: Subscription,
  site: MonitoredSite,
  target: { readonly periodKey: string; readonly scheduledFor: Date },
  inGrace: boolean,
): Promise<'created' | 'budget-stopped' | 'exists'> {
  const { prisma, now } = deps;
  // Grace never opens money: the run draws on what the last paid period has left,
  // and is stopped on the spot when that is nothing (no job, no provider call).
  let stoppedReason: string | null = null;
  if (inGrace) {
    const left = await budgetRemaining(
      prisma,
      subscription.id,
      subscription.currentPeriodStart,
      'weekly-runs',
    );
    if (left === null) stoppedReason = 'no-budget';
    else if (left <= 0n) stoppedReason = 'budget-spent';
  }
  const id = randomUUID();
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.visibilityRun.createMany({
      data: [
        {
          id,
          monitoredSiteId: site.id,
          accountId: subscription.accountId,
          subscriptionId: subscription.id,
          cadence: 'weekly',
          periodKey: target.periodKey,
          billingPeriodStart: subscription.currentPeriodStart,
          scheduledFor: target.scheduledFor,
          status: stoppedReason === null ? 'pending' : 'budget-stopped',
          statusReason: stoppedReason,
          finishedAt: stoppedReason === null ? null : now,
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return 'exists';
    if (stoppedReason !== null) return 'budget-stopped';
    await enqueueJob(tx, {
      kind: 'visibility-run',
      dedupKey: `visibility-run:${site.id}:weekly:${target.periodKey}`,
      accountId: subscription.accountId,
      monitoredSiteId: site.id,
      refId: id,
      payload: { cadence: 'weekly', periodKey: target.periodKey },
      notBefore: target.scheduledFor,
    });
    return 'created';
  });
}

export async function scheduleWeeklyWork(
  deps: WeeklyWorkDeps,
  subscription: Subscription,
  sites: readonly MonitoredSite[],
  history: WeeklyRunHistory,
  inGrace: boolean,
): Promise<WeeklyWorkResult> {
  const period: BillingPeriod = billingPeriodOf(subscription);
  const perPeriodLimit = weeklyRunsPerPeriod(period);
  let runsCreated = 0;
  let runsBudgetStopped = 0;
  let healthJobsCreated = 0;
  for (const site of sites) {
    const target = weeklyTarget(site, deps.now, history.newestPeriodKey.get(site.id));
    if (target === null) continue;
    // In grace the last paid budget's remaining money is the bound (D-C20): the
    // paid period's run count is already spent by the time its grace begins.
    const withinRunCount = inGrace || (history.inPeriod.get(site.id) ?? 0) < perPeriodLimit;
    if (deps.kinds.has('visibility-run') && withinRunCount) {
      const outcome = await createWeeklyRun(deps, subscription, site, target, inGrace);
      if (outcome === 'created') runsCreated += 1;
      if (outcome === 'budget-stopped') runsBudgetStopped += 1;
    }
    if (deps.kinds.has('health-check')) {
      const queued = await enqueueJob(deps.prisma, {
        kind: 'health-check',
        dedupKey: `health-check:${site.id}:${target.periodKey}`,
        accountId: subscription.accountId,
        monitoredSiteId: site.id,
        payload: { periodKey: target.periodKey },
        notBefore: target.scheduledFor,
      });
      if (queued) healthJobsCreated += 1;
    }
  }
  return { runsCreated, runsBudgetStopped, healthJobsCreated };
}

/** The digest of the week that just ended goes out Monday 12:00 UTC, once per account. */
const DIGEST_HOUR_MS = 12 * 60 * 60 * 1000;

export async function scheduleDigest(
  deps: WeeklyWorkDeps,
  subscription: Subscription,
  sites: readonly MonitoredSite[],
): Promise<boolean> {
  if (!deps.kinds.has('weekly-digest') || sites.length === 0) return false;
  const thisWeek = isoWeekOf(deps.now);
  let slot = isoWeekStart(thisWeek).getTime() + DIGEST_HOUR_MS;
  if (slot > deps.now.getTime()) slot -= 7 * DAY_MS;
  const digestWeek = isoWeekOf(new Date(slot - DAY_MS));
  const weekEnd = isoWeekStart(digestWeek).getTime() + 7 * DAY_MS;
  // Nothing to report for a week that ended before the first site was switched on.
  const firstActivation = Math.min(...sites.map((site) => site.activatedAt.getTime()));
  if (firstActivation >= weekEnd) return false;
  const periodKey = isoWeekKey(isoWeekStart(digestWeek));
  return enqueueJob(deps.prisma, {
    kind: 'weekly-digest',
    dedupKey: `weekly-digest:${subscription.accountId}:${periodKey}`,
    accountId: subscription.accountId,
    payload: { periodKey },
    notBefore: new Date(slot),
  });
}
