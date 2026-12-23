// Who may use the monitoring subscription right now.
//
// One pure function, decided from the subscription row and an injected clock.
// It never reads the `Entitlement` table: those belong to one-time purchases and
// stay exactly as they were. The Creem lifecycle writes the row; this reads it.

import type {
  MonitoringAccessDenialReason,
  SubscriptionStatus,
  SubscriptionTier,
} from '@fluxradar/contracts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The columns access depends on, so a caller can pass a Prisma row or a literal. */
export interface AccessSubscription {
  readonly status: string;
  readonly tier: string;
  readonly currentPeriodStart: Date;
  readonly currentPeriodEnd: Date;
  readonly pastDueSince: Date | null;
  readonly siteLimit: number;
  readonly questionLimit: number;
}

export interface AccessOptions {
  /** Days a non-paying subscription keeps its weekly runs; MONITORING_GRACE_DAYS. */
  readonly graceDays: number;
}

interface Granted {
  readonly tier: SubscriptionTier;
  readonly siteLimit: number;
  readonly questionLimit: number;
  /** The end of what has been paid for, or of the grace that follows a failed payment. */
  readonly accessEndsAt: Date;
}

export type MonitoringAccess =
  | ({ readonly state: 'active' } & Granted)
  | ({ readonly state: 'grace' } & Granted)
  | { readonly state: 'none'; readonly reason: MonitoringAccessDenialReason };

const NO_SUBSCRIPTION: MonitoringAccess = { state: 'none', reason: 'no-subscription' };

const DENIED_BY_STATUS: Partial<Record<SubscriptionStatus, MonitoringAccessDenialReason>> = {
  incomplete: 'not-started',
  canceled: 'canceled',
  paused: 'paused',
};

function granted(subscription: AccessSubscription, accessEndsAt: Date): Granted {
  return {
    tier: subscription.tier as SubscriptionTier,
    siteLimit: subscription.siteLimit,
    questionLimit: subscription.questionLimit,
    accessEndsAt,
  };
}

/**
 * - `active` / `scheduled_cancel`: full access until the period that was paid for ends.
 *   A cancellation keeps access to that date; nothing here shortens it.
 * - `past_due`: a grace window starting at the first failed payment. Weekly runs
 *   continue inside it; monthly work does not (see `allowsMonthlyWork`).
 * - everything else: none, with the reason the customer is told.
 */
export function monitoringAccess(
  subscription: AccessSubscription | null,
  now: Date,
  options: AccessOptions,
): MonitoringAccess {
  if (subscription === null) return NO_SUBSCRIPTION;
  const status = subscription.status as SubscriptionStatus;
  const denied = DENIED_BY_STATUS[status];
  if (denied !== undefined) return { state: 'none', reason: denied };

  if (status === 'active' || status === 'scheduled_cancel') {
    if (now.getTime() >= subscription.currentPeriodEnd.getTime()) {
      return { state: 'none', reason: 'period-ended' };
    }
    return { state: 'active', ...granted(subscription, subscription.currentPeriodEnd) };
  }

  if (status === 'past_due') {
    const since = subscription.pastDueSince ?? subscription.currentPeriodEnd;
    const graceEndsAt = new Date(since.getTime() + options.graceDays * DAY_MS);
    if (now.getTime() >= graceEndsAt.getTime()) return { state: 'none', reason: 'unpaid' };
    return { state: 'grace', ...granted(subscription, graceEndsAt) };
  }

  return NO_SUBSCRIPTION;
}

export function hasMonitoringAccess(access: MonitoringAccess): boolean {
  return access.state !== 'none';
}

/** Monthly runs and monthly grant scans wait out a grace period; weekly runs do not. */
export function allowsMonthlyWork(access: MonitoringAccess): boolean {
  return access.state === 'active';
}
