// Handler of `monthly-scan` jobs: the full scan a subscription includes each service
// month, tied to a MonthlyScanGrant (PLAN-678 8a).
//
// The handler makes the scan and nothing else. The scan then runs in the ordinary scan
// queue, and every paid call it makes is reserved against the grant (ai-factory.ts). What
// this decides is whether a scan may be made at all:
//
//   - a grant of another service month, a void one, or one with no budget left for one more
//     request is skipped, and a grant skipped for the month stays `granted`: a scan is never
//     made for a past month;
//   - the same goes for a grant whose ACCOUNT row cannot pay for one more request because
//     another site overshot it: the scan would be refused on every call, so making it would
//     spend the site's one grant on nothing;
//   - a row held by the cost safeguard (a bound violation) delays the month's scan the way
//     grace does: the job is deferred a day at a time, so clearing the hold brings the
//     month's scans back, and a hold that outlives the month ends them as `wrong-period`;
//   - a subscription in its grace period delays the month's scan, it does not forfeit it:
//     the job is deferred a day at a time, and runs once access is active again within the
//     same service month;
//   - a site that is paused or removed gets no scan, and at most one scan exists per grant
//     (the unique site + month key, and the compare-and-set in `createGrantScan`).

import type { PrismaClient } from '@prisma/client';
import type { MonitoringMarketLanguage, SubscriptionBillingPeriod } from '@fluxradar/contracts';

import { ApiError } from '../../http/errors.ts';
import { readCrawlEgressLocations } from '../../integrations/crawl-egress-config.ts';
import { readEgressProbeOptions } from '../../integrations/crawl-egress-health.ts';
import {
  createEgressLocationMonitor,
  type EgressLocationMonitor,
} from '../../integrations/crawl-egress-monitor.ts';
import {
  EGRESS_LOCATION_UNAVAILABLE,
  resolveLaunchEgressLocation,
  type LaunchEgress,
} from '../../scans/launch-egress.ts';
import { monitoringAccess } from '../../subscriptions/access.ts';
import { latestMonitoringConsent } from '../consent.ts';
import { readBudgetStanding } from '../costs/period-budget-rows.ts';
import {
  grantOwnDenial,
  isAccountBudgetSpent,
  type GrantAccessInput,
  type GrantOwnDenial,
} from '../grants/grant-access.ts';
import type { HandlerOutcome, JobContext, MonitoringJobHandler } from '../queue/handler-types.ts';
import { currentServiceMonthKey } from '../service-month.ts';
import { grantScanConsentFor, type GrantScanBoundCheck } from './grant-capabilities.ts';
import { createGrantScan } from './grant-scan.ts';
import { alertGrantScansOffOnce, currentGrantScanBoundCheck } from './grant-scan-wiring.ts';

export const scheduled = true;

/** How long a grant waits before it is looked at again while the subscription is in grace. */
export const GRACE_RECHECK_MS = 24 * 60 * 60 * 1000;
/** How long a scan waits for an egress location that is not answering. */
export const EGRESS_RECHECK_MS = 60 * 60 * 1000;

const SKIPPED = {
  grantsOff: 'grant-scans-off',
  grantMissing: 'grant-missing',
  noConsent: 'no-consent',
  inactive: 'inactive',
  /** The account's grant-scan row cannot pay for one more request (overshoot, or a bound violation). */
  accountBudgetSpent: 'account-budget-spent',
  /** The cost safeguard holds the account's grant-scan row; the scan waits for the review. */
  accountHeld: 'account-held',
} as const;

export interface MonthlyScanHandlerOptions {
  /** Whether grant scans may run with the configured models; the process environment by default. */
  readonly boundCheck?: () => GrantScanBoundCheck;
  /** The default egress location for the scan; the configured proxies by default. */
  readonly resolveEgress?: (context: JobContext) => Promise<LaunchEgress>;
}

interface LoadedGrant {
  readonly id: string;
  readonly accountId: string;
  readonly subscriptionId: string | null;
  readonly billingPeriodStart: Date;
  readonly plan: string;
  readonly status: string;
  readonly periodKey: string;
  readonly access: GrantAccessInput;
  readonly site: {
    readonly status: string;
    readonly siteProfileId: string;
    readonly marketLanguage: string;
  };
}

async function loadGrant(prisma: PrismaClient, grantId: string): Promise<LoadedGrant | null> {
  const grant = await prisma.monthlyScanGrant.findUnique({
    where: { id: grantId },
    select: {
      id: true,
      accountId: true,
      subscriptionId: true,
      billingPeriodStart: true,
      plan: true,
      status: true,
      periodKey: true,
      budgetMicroUsd: true,
      committedMicroUsd: true,
      subscription: {
        select: {
          status: true,
          tier: true,
          billingPeriod: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          pastDueSince: true,
          siteLimit: true,
          questionLimit: true,
        },
      },
      monitoredSite: { select: { status: true, siteProfileId: true, marketLanguage: true } },
    },
  });
  if (grant === null) return null;
  return {
    id: grant.id,
    accountId: grant.accountId,
    subscriptionId: grant.subscriptionId,
    billingPeriodStart: grant.billingPeriodStart,
    plan: grant.plan,
    status: grant.status,
    periodKey: grant.periodKey,
    access: {
      status: grant.status,
      periodKey: grant.periodKey,
      budgetMicroUsd: grant.budgetMicroUsd,
      committedMicroUsd: grant.committedMicroUsd,
      subscription: grant.subscription,
    },
    site: grant.monitoredSite,
  };
}

function isCurrentServiceMonth(grant: LoadedGrant, now: Date): boolean {
  const subscription = grant.access.subscription;
  if (subscription === null) return false;
  return (
    currentServiceMonthKey(
      subscription.billingPeriod as SubscriptionBillingPeriod,
      subscription.currentPeriodStart,
      now,
    ) === grant.periodKey
  );
}

/** What an `inactive` grant is: a grace period that may recover this month, or a stop. */
function inactiveOutcome(grant: LoadedGrant, context: JobContext, now: Date): HandlerOutcome {
  const access = monitoringAccess(grant.access.subscription, now, { graceDays: context.graceDays });
  if (access.state !== 'grace') return { outcome: 'skipped', reason: SKIPPED.inactive };
  // The month is over: a late payment must not buy a scan for a month that is gone.
  if (!isCurrentServiceMonth(grant, now)) return { outcome: 'skipped', reason: 'wrong-period' };
  return {
    outcome: 'deferred',
    notBefore: new Date(now.getTime() + GRACE_RECHECK_MS),
    reason: 'grace-period',
  };
}

/**
 * What the account's `grant-scans` row of this grant's period says about making the scan:
 * `short` when its cap cannot pay for one more request (a held row that is also short is
 * short: the money is really missing, as report-access reads it) or when the period has no
 * row at all (the ledger refuses a reservation with no open row), `held` while the cost
 * safeguard has a row that could still pay shut for review (the month's scans wait for the
 * owner's decision), null when it can pay.
 */
async function accountRowStateFor(
  prisma: PrismaClient,
  grant: LoadedGrant,
): Promise<'held' | 'short' | null> {
  if (grant.subscriptionId === null) return null;
  const standing = await readBudgetStanding(
    prisma,
    grant.subscriptionId,
    grant.billingPeriodStart,
    'grant-scans',
  );
  if (standing === null) return 'short';
  if (isAccountBudgetSpent(standing.capLeftMicroUsd)) return 'short';
  return standing.isHeld ? 'held' : null;
}

/** The hold is the owner's to clear, so the month's scan waits a day and is looked at again. */
function heldOutcome(now: Date): HandlerOutcome {
  return {
    outcome: 'deferred',
    notBefore: new Date(now.getTime() + GRACE_RECHECK_MS),
    reason: SKIPPED.accountHeld,
  };
}

function skippedFor(denial: Exclude<GrantOwnDenial, 'inactive'>): HandlerOutcome {
  return { outcome: 'skipped', reason: denial === 'void' ? 'grant-void' : denial };
}

function defaultEgressResolver(): (context: JobContext) => Promise<LaunchEgress> {
  let monitor: EgressLocationMonitor | null = null;
  return (context) => {
    monitor ??= createEgressLocationMonitor({
      locations: readCrawlEgressLocations(),
      logger: context.logger,
      now: context.now,
      probeOptions: readEgressProbeOptions(),
    });
    return resolveLaunchEgressLocation(monitor, undefined);
  };
}

export function createMonthlyScanHandler(
  options: MonthlyScanHandlerOptions = {},
): MonitoringJobHandler {
  const boundCheck =
    options.boundCheck ?? ((): GrantScanBoundCheck => currentGrantScanBoundCheck());
  const resolveEgress = options.resolveEgress ?? defaultEgressResolver();

  return async (job, context) => {
    const { prisma } = context;
    const now = context.now();
    if (job.refId === null) return { outcome: 'skipped', reason: 'ref-missing' };

    const check = boundCheck();
    if (!check.ok) {
      await alertGrantScansOffOnce({
        prisma,
        now: context.now,
        alerter: context.alerter,
        reason: check.reason,
      });
      return { outcome: 'skipped', reason: SKIPPED.grantsOff };
    }

    const grant = await loadGrant(prisma, job.refId);
    if (grant === null) return { outcome: 'skipped', reason: SKIPPED.grantMissing };
    if (grant.status === 'void') return skippedFor('void');
    // Already scanned (by this job's earlier attempt or another worker): nothing to do.
    if (grant.status !== 'granted') return { outcome: 'done' };
    if (grant.site.status !== 'active') {
      return { outcome: 'skipped', reason: `site-${grant.site.status}` };
    }

    const denial = grantOwnDenial(grant.access, now);
    if (denial === 'inactive') return inactiveOutcome(grant, context, now);
    if (denial !== null) return skippedFor(denial);
    const accountRow = await accountRowStateFor(prisma, grant);
    if (accountRow === 'short') return { outcome: 'skipped', reason: SKIPPED.accountBudgetSpent };
    // A held row keeps the month's scan, it does not forfeit it: the month check above ends the
    // job as `wrong-period` once the service month is over.
    if (accountRow === 'held') return heldOutcome(now);

    const stored = await latestMonitoringConsent(prisma, grant.accountId, context.logger);
    if (grantScanConsentFor('consent-check', stored) === null) {
      return { outcome: 'skipped', reason: SKIPPED.noConsent };
    }

    let egress: LaunchEgress;
    try {
      egress = await resolveEgress(context);
    } catch (error) {
      if (error instanceof ApiError && error.code === EGRESS_LOCATION_UNAVAILABLE) {
        return {
          outcome: 'deferred',
          notBefore: new Date(now.getTime() + EGRESS_RECHECK_MS),
          reason: 'egress-unavailable',
        };
      }
      throw error;
    }

    await createGrantScan({
      prisma,
      grant,
      siteProfileId: grant.site.siteProfileId,
      marketLanguage: grant.site.marketLanguage as MonitoringMarketLanguage,
      egress,
      consentFor: (scanId) => {
        const consent = grantScanConsentFor(scanId, stored);
        if (consent === null) throw new Error('the grant-scan consent disappeared mid-handler');
        return consent;
      },
      now,
    });
    // A lost compare-and-set is as good as a created scan: the other worker's is the month's.
    return { outcome: 'done' };
  };
}

export const handle: MonitoringJobHandler = createMonthlyScanHandler();
