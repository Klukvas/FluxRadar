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
import { HOUR_MS } from './subscription-state.ts';

const BATCH = 200;
const REFRESHABLE = ['active', 'past_due', 'scheduled_cancel', 'paused'];

export interface RenewalSweepResult {
  readonly refreshed: number;
  readonly enforced: number;
}

export async function runRenewalSweep(runtime: SubscriptionRuntime): Promise<RenewalSweepResult> {
  const now = runtime.now();
  const horizon = new Date(now.getTime() + HOUR_MS);
  const due = await runtime.prisma.subscription.findMany({
    where: {
      OR: [
        { status: { in: REFRESHABLE }, currentPeriodEnd: { lte: horizon } },
        { addonStatus: 'active', addonCurrentPeriodEnd: { lte: horizon } },
      ],
    },
    orderBy: { currentPeriodEnd: 'asc' },
    take: BATCH,
    select: {
      providerSubscriptionId: true,
      addonProviderSubscriptionId: true,
      addonStatus: true,
      addonCurrentPeriodEnd: true,
      currentPeriodEnd: true,
      status: true,
    },
  });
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
  return { refreshed, enforced: await enforceEndedAccess(runtime) };
}

/** Pauses what the plan no longer pays for: a grace window that ran out, a period that ended. */
export async function enforceEndedAccess(runtime: SubscriptionRuntime): Promise<number> {
  const now = runtime.now();
  const rows = await runtime.prisma.subscription.findMany({
    where: {
      sites: { some: { status: 'active' } },
      OR: [
        {
          status: { in: ['canceled', 'scheduled_cancel', 'active'] },
          currentPeriodEnd: { lte: now },
        },
        { status: { in: ['past_due', 'paused'] } },
      ],
    },
    select: { id: true },
    take: BATCH,
  });
  let enforced = 0;
  for (const row of rows) {
    try {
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
