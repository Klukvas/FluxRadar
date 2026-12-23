// The scheduler tick: decides what work is due and puts it in the queue.
//
// It spends nothing and calls no provider. Per subscription with access it opens
// the period's budgets, then creates (idempotently) the weekly run and health
// check of every active site, the monthly runs and grants of the service month,
// and the account's weekly digest. The worker takes it from there.
//
// What access means here (D-C20):
//   active   weekly and monthly work; budgets open as periods start.
//   grace    weekly work only, drawing from the last paid period's budget;
//            monthly runs and grants wait; no budget row is ever created.
//   none     nothing. Before a period that looks over is treated as over, the
//            provider is asked once whether it renewed.
//
// Single-flight: a tick that overlaps a running one returns at once.

import type { MonitoredSite, PrismaClient, Subscription } from '@prisma/client';

import { describeError, type ApiLogger } from '../../http/logger.ts';
import {
  allowsMonthlyWork,
  hasMonitoringAccess,
  monitoringAccess,
  type MonitoringAccess,
} from '../../subscriptions/access.ts';
import { noopAccessRefresher, type AccessRefresher } from '../access-port.ts';
import { monitoringTiers, type MonitoringTiersConfig } from '../config.ts';
import type { MonitoringJobKind } from '../queue/job-store.ts';
import { scheduleMonthlyWork } from './monthly-work.ts';
import { provisionPeriodBudgets } from './period-budgets.ts';
import {
  scheduleDigest,
  scheduleWeeklyWork,
  weeklyRunHistory,
  type WeeklyWorkDeps,
} from './weekly-work.ts';

export interface SchedulerDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly graceDays: number;
  readonly kinds: ReadonlySet<MonitoringJobKind>;
  readonly logger: ApiLogger;
  readonly refresher?: AccessRefresher;
  readonly tiers?: MonitoringTiersConfig;
}

export interface TickResult {
  readonly subscriptions: number;
  readonly skippedNoAccess: number;
  readonly weeklyRunsCreated: number;
  readonly weeklyRunsBudgetStopped: number;
  readonly monthlyRunsCreated: number;
  readonly grantsCreated: number;
  readonly healthJobsCreated: number;
  readonly digestJobsCreated: number;
  readonly errors: number;
}

export interface Scheduler {
  /** One pass over every subscription; null when a pass is already running. */
  tick(): Promise<TickResult | null>;
}

const LIVE_STATUSES = ['active', 'scheduled_cancel', 'past_due'];

function emptyResult(): { -readonly [K in keyof TickResult]: TickResult[K] } {
  return {
    subscriptions: 0,
    skippedNoAccess: 0,
    weeklyRunsCreated: 0,
    weeklyRunsBudgetStopped: 0,
    monthlyRunsCreated: 0,
    grantsCreated: 0,
    healthJobsCreated: 0,
    digestJobsCreated: 0,
    errors: 0,
  };
}

export function createScheduler(deps: SchedulerDeps): Scheduler {
  const refresher = deps.refresher ?? noopAccessRefresher;
  let running = false;

  async function accessOf(
    subscription: Subscription,
    now: Date,
  ): Promise<{ subscription: Subscription; access: MonitoringAccess }> {
    const options = { graceDays: deps.graceDays };
    const access = monitoringAccess(subscription, now, options);
    // A period that looks over may simply not have heard of its renewal yet.
    const looksOver = access.state === 'none' && access.reason === 'period-ended';
    if (!looksOver) return { subscription, access };
    const changed = await refresher.refreshSubscription(subscription.id);
    if (!changed) return { subscription, access };
    const reloaded = await deps.prisma.subscription.findUnique({ where: { id: subscription.id } });
    if (reloaded === null) return { subscription, access };
    return { subscription: reloaded, access: monitoringAccess(reloaded, now, options) };
  }

  async function scheduleSubscription(
    candidate: Subscription,
    now: Date,
    tiers: MonitoringTiersConfig,
    result: ReturnType<typeof emptyResult>,
  ): Promise<void> {
    const { subscription, access } = await accessOf(candidate, now);
    if (!hasMonitoringAccess(access)) {
      result.skippedNoAccess += 1;
      return;
    }
    const sites: MonitoredSite[] = await deps.prisma.monitoredSite.findMany({
      where: { accountId: subscription.accountId, status: 'active' },
      orderBy: [{ activatedAt: 'asc' }, { id: 'asc' }],
    });
    if (sites.length === 0) return;
    const work: WeeklyWorkDeps = { prisma: deps.prisma, now, kinds: deps.kinds };
    const history = await weeklyRunHistory(
      deps.prisma,
      subscription,
      sites.map((site) => site.id),
    );
    const inGrace = access.state === 'grace';
    if (!inGrace) {
      await provisionPeriodBudgets(
        deps.prisma,
        subscription,
        tiers,
        Math.max(0, ...history.inPeriod.values()),
      );
    }
    const weekly = await scheduleWeeklyWork(work, subscription, sites, history, inGrace);
    result.weeklyRunsCreated += weekly.runsCreated;
    result.weeklyRunsBudgetStopped += weekly.runsBudgetStopped;
    result.healthJobsCreated += weekly.healthJobsCreated;
    if (await scheduleDigest(work, subscription, sites)) result.digestJobsCreated += 1;
    if (allowsMonthlyWork(access)) {
      const monthly = await scheduleMonthlyWork(
        { prisma: deps.prisma, now, tiers, kinds: deps.kinds },
        subscription,
        sites,
      );
      result.monthlyRunsCreated += monthly.monthlyRunsCreated;
      result.grantsCreated += monthly.grantsCreated;
    }
  }

  return {
    async tick() {
      if (running) return null;
      running = true;
      const result = emptyResult();
      try {
        const now = deps.now();
        const tiers = deps.tiers ?? monitoringTiers();
        const subscriptions = await deps.prisma.subscription.findMany({
          where: {
            status: { in: LIVE_STATUSES },
            account: { monitoredSites: { some: { status: 'active' } } },
          },
          orderBy: { id: 'asc' },
        });
        result.subscriptions = subscriptions.length;
        for (const subscription of subscriptions) {
          try {
            await scheduleSubscription(subscription, now, tiers, result);
          } catch (error) {
            // One broken subscription must not stop everyone else's week.
            result.errors += 1;
            deps.logger.error(
              'monitoring scheduler failed for a subscription',
              { subscriptionId: subscription.id, error: describeError(error) },
              error,
            );
          }
        }
        return result;
      } finally {
        running = false;
      }
    },
  };
}
