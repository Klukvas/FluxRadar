// The safety net under the renewal webhooks.
//
// A renewal that Creem charged but whose events never reached us would leave a paid
// customer without access when the period turns over. Every hour this fetches the
// subscriptions whose period ends within the next hour (or already ended without a
// renewal being recorded) and applies what Creem reports. The same fetch happens
// on demand when access is about to be denied (access-refresh.ts).
//
// It also repairs access on our side: sites and questions of a subscription whose
// grace window has run out, or whose paid time is over, are paused (never deleted).

import { describeError } from '../http/logger.ts';
import { refreshSubscriptionNow } from './access-refresh.ts';
import { enforceSubscriptionState } from './enforce-limits.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { DAY_MS, HOUR_MS, LATE_RENEWAL_SITE_PAUSE_DELAY_HOURS } from './subscription-state.ts';

const BATCH = 200;
/** A renewal that ended within this long is the sweep's first concern. */
const RECENT_WINDOW_MS = 6 * HOUR_MS;
/** Older than this is the daily reconciliation's job, not the hourly sweep's. */
const OVERDUE_FLOOR_MS = 2 * DAY_MS;
const REFRESHABLE = ['active', 'past_due', 'scheduled_cancel', 'paused'];

export interface RenewalSweepResult {
  readonly refreshed: number;
  readonly enforced: number;
}

export async function runRenewalSweep(runtime: SubscriptionRuntime): Promise<RenewalSweepResult> {
  const now = runtime.now();
  const horizon = new Date(now.getTime() + HOUR_MS);
  const due = await dueRows(runtime, now, horizon);
  let refreshed = 0;
  for (const row of due) {
    const ids: string[] = [];
    if (REFRESHABLE.includes(row.status) && row.currentPeriodEnd <= horizon) {
      ids.push(row.providerSubscriptionId);
    }
    if (
      row.addonProviderSubscriptionId !== null &&
      row.addonStatus === 'active' &&
      row.addonCurrentPeriodEnd !== null &&
      row.addonCurrentPeriodEnd <= horizon
    ) {
      ids.push(row.addonProviderSubscriptionId);
    }
    for (const id of ids) {
      try {
        if (await refreshSubscriptionNow(runtime, id, 'renewal-sweep')) refreshed += 1;
      } catch (error) {
        runtime.logger.warn('renewal refresh failed', { error: describeError(error) });
      }
    }
  }
  refreshed += await refreshExpiredPastDueAddons(runtime, now);
  return { refreshed, enforced: await enforceEndedAccess(runtime) };
}

/**
 * A past-due add-on keeps its units for the grace window only. Nothing may arrive from
 * Creem once it stops retrying, so the sweep re-reads those whose grace ran out: applying
 * the snapshot is what drops the units.
 */
async function refreshExpiredPastDueAddons(
  runtime: SubscriptionRuntime,
  now: Date,
): Promise<number> {
  const rows = await runtime.prisma.subscription.findMany({
    where: {
      addonStatus: 'past_due',
      extraSiteUnits: { gt: 0 },
      addonPastDueSince: { lte: new Date(now.getTime() - runtime.config.graceDays * DAY_MS) },
    },
    select: { addonProviderSubscriptionId: true },
    take: BATCH,
  });
  let refreshed = 0;
  for (const { addonProviderSubscriptionId } of rows) {
    if (addonProviderSubscriptionId === null) continue;
    try {
      const changed = await refreshSubscriptionNow(
        runtime,
        addonProviderSubscriptionId,
        'addon-grace-ended',
      );
      if (changed) refreshed += 1;
    } catch (error) {
      runtime.logger.warn('past-due add-on refresh failed', { error: describeError(error) });
    }
  }
  return refreshed;
}

/**
 * The rows to refresh, nearest renewals first. The window has a floor: a subscription
 * whose period ended long ago (a paused or past-due one nobody pays) would otherwise sit
 * at the head of an oldest-first batch for ever and starve the real renewals behind it.
 * The daily reconciliation still re-reads those.
 */
async function dueRows(runtime: SubscriptionRuntime, now: Date, horizon: Date) {
  const fresh = await dueInWindow(
    runtime,
    new Date(now.getTime() - RECENT_WINDOW_MS),
    horizon,
    BATCH,
  );
  if (fresh.length >= BATCH) return fresh;
  const older = await dueInWindow(
    runtime,
    new Date(now.getTime() - OVERDUE_FLOOR_MS),
    new Date(now.getTime() - RECENT_WINDOW_MS),
    BATCH - fresh.length,
  );
  return [...fresh, ...older];
}

function dueInWindow(runtime: SubscriptionRuntime, from: Date, to: Date, take: number) {
  return runtime.prisma.subscription.findMany({
    where: {
      OR: [
        { status: { in: REFRESHABLE }, currentPeriodEnd: { gte: from, lte: to } },
        { addonStatus: 'active', addonCurrentPeriodEnd: { gte: from, lte: to } },
      ],
    },
    orderBy: { currentPeriodEnd: 'desc' },
    take,
    select: {
      providerSubscriptionId: true,
      addonProviderSubscriptionId: true,
      addonStatus: true,
      addonCurrentPeriodEnd: true,
      currentPeriodEnd: true,
      status: true,
    },
  });
}

/**
 * Pauses what the plan no longer pays for: a grace window that ran out, a period that ended.
 * An active or scheduled-to-cancel row waits 48 hours past its period end first and is
 * re-read from Creem before anything is paused: a renewal that is merely late must not
 * leave the customer's sites paused.
 */
export async function enforceEndedAccess(runtime: SubscriptionRuntime): Promise<number> {
  const now = runtime.now();
  const lateRenewalCutoff = new Date(now.getTime() - LATE_RENEWAL_SITE_PAUSE_DELAY_HOURS * HOUR_MS);
  const rows = await runtime.prisma.subscription.findMany({
    where: {
      sites: { some: { status: 'active' } },
      OR: [
        { status: 'canceled', currentPeriodEnd: { lte: now } },
        {
          status: { in: ['scheduled_cancel', 'active'] },
          currentPeriodEnd: { lte: lateRenewalCutoff },
        },
        { status: { in: ['past_due', 'paused'] } },
      ],
    },
    select: { id: true, status: true, providerSubscriptionId: true },
    take: BATCH,
  });
  let enforced = 0;
  for (const row of rows) {
    try {
      if (row.status === 'active' || row.status === 'scheduled_cancel') {
        await refreshSubscriptionNow(runtime, row.providerSubscriptionId, 'ended-access-check');
      }
      const result = await enforceSubscriptionState(runtime.prisma, {
        subscriptionId: row.id,
        now,
        graceDays: runtime.config.graceDays,
      });
      if (result.pausedSites + result.pausedQuestions + result.resumedSites > 0) enforced += 1;
    } catch (error) {
      runtime.logger.warn('access enforcement failed', { error: describeError(error) });
    }
  }
  return enforced;
}
