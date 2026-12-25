// Shared by the grant-scan tests: one subscribed account with a site and a granted month,
// the context a `monthly-scan` handler is called with, and a direct (no proxy) egress.

import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import type { MonthlyScanGrant, PrismaClient } from '@prisma/client';

import { silentLogger } from '../../http/logger.ts';
import { createEgressLocationMonitor } from '../../integrations/crawl-egress-monitor.ts';
import { resolveLaunchEgressLocation, type LaunchEgress } from '../../scans/launch-egress.ts';
import {
  seedGrant,
  seedMonitoredSite,
  seedSubscription,
  type SeedSubscriptionParams,
} from '../../test-utils/monitoring-seed.ts';
import { seedAccountWithProfile, type SeededAccount } from '../../test-utils/test-db.ts';
import { monitoringTiers } from '../config.ts';
import { ensureBudget } from '../costs/period-budget-rows.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import type { ClaimedJob } from '../queue/job-store.ts';
import type { JobContext } from '../queue/handler-types.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import type { VisibilityEngines } from '../runs/engines.ts';

/** Inside the default seeded service month (it starts on 2027-01-10). */
export const MONTH_NOW = new Date('2027-01-15T10:00:00Z');
export const MONTH_KEY = 'sm-2027-01-10';
export const GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_ACCOUNT_BUDGET_CAP = 3_900_000n;

export interface MonthFixture {
  readonly account: SeededAccount;
  readonly subscriptionId: string;
  readonly siteId: string;
  readonly grant: MonthlyScanGrant;
  readonly job: ClaimedJob;
}

export interface SeedMonthOptions {
  /** An account that already exists (one signed in over HTTP); a new one when omitted. */
  readonly account?: SeededAccount;
  readonly tier?: 'Monitor' | 'Pro' | 'Agency';
  readonly subscription?: Partial<Omit<SeedSubscriptionParams, 'accountId' | 'tier'>>;
  readonly siteStatus?: 'active' | 'paused' | 'removed';
  readonly periodKey?: string;
  readonly budgetMicroUsd?: bigint;
  readonly committedMicroUsd?: bigint;
  readonly grantStatus?: string;
  readonly whiteLabel?: boolean;
  /** False leaves the account without a monitoring consent. */
  readonly consent?: boolean;
  readonly providers?: readonly string[];
  /**
   * The cap of the account's `grant-scans` row for the grant's period, which the scheduler opens
   * before it queues a month's scans. Null leaves the period without a row.
   */
  readonly accountBudgetCapMicroUsd?: bigint | null;
}

/** A subscribed account with a site, a granted month and the queued job that would scan it. */
export async function seedMonth(
  prisma: PrismaClient,
  options: SeedMonthOptions = {},
): Promise<MonthFixture> {
  const tier = options.tier ?? 'Pro';
  const account = options.account ?? (await seedAccountWithProfile(prisma));
  const subscription = await seedSubscription(prisma, {
    accountId: account.accountId,
    tier,
    ...options.subscription,
  });
  const site = await seedMonitoredSite(prisma, {
    accountId: account.accountId,
    siteProfileId: account.siteProfileId,
    subscriptionId: subscription.id,
    ...(options.siteStatus === undefined ? {} : { status: options.siteStatus }),
  });
  const seeded = await seedGrant(prisma, {
    accountId: account.accountId,
    monitoredSiteId: site.id,
    subscriptionId: subscription.id,
    scanId: null,
    ...(options.periodKey === undefined ? {} : { periodKey: options.periodKey }),
    ...(options.budgetMicroUsd === undefined ? {} : { budgetMicroUsd: options.budgetMicroUsd }),
    ...(options.committedMicroUsd === undefined
      ? {}
      : { committedMicroUsd: options.committedMicroUsd }),
    ...(options.grantStatus === undefined ? {} : { status: options.grantStatus }),
  });
  const grant = await prisma.monthlyScanGrant.update({
    where: { id: seeded.id },
    data: {
      plan: tier === 'Monitor' ? 'Basic' : 'Complete',
      whiteLabel: options.whiteLabel ?? tier === 'Agency',
    },
  });
  const accountBudgetCap =
    options.accountBudgetCapMicroUsd === undefined
      ? DEFAULT_ACCOUNT_BUDGET_CAP
      : options.accountBudgetCapMicroUsd;
  if (accountBudgetCap !== null) {
    await ensureBudget(
      prisma,
      {
        accountId: account.accountId,
        subscriptionId: subscription.id,
        billingPeriodStart: grant.billingPeriodStart,
      },
      'grant-scans',
      accountBudgetCap,
    );
  }
  if (options.consent !== false) {
    await prisma.monitoringConsent.create({
      data: {
        accountId: account.accountId,
        subscriptionId: subscription.id,
        providersJson: JSON.stringify(options.providers ?? ['openai', 'anthropic']),
        noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
        acceptedAt: new Date('2027-01-10T12:00:00Z'),
      },
    });
  }
  return { account, subscriptionId: subscription.id, siteId: site.id, grant, job: jobOf(grant) };
}

export function jobOf(
  grant: Pick<MonthlyScanGrant, 'id' | 'accountId' | 'monitoredSiteId'>,
): ClaimedJob {
  return {
    id: `job-${grant.id}`,
    kind: 'monthly-scan',
    dedupKey: `monthly-scan:${grant.monitoredSiteId}:test`,
    accountId: grant.accountId,
    monitoredSiteId: grant.monitoredSiteId,
    refId: grant.id,
    payload: {},
    attempts: 1,
    claimedAt: MONTH_NOW,
  };
}

const ENGINES_NOT_USED: VisibilityEngines = {
  ask: () => {
    throw new Error('a monthly-scan handler asks no engine');
  },
  extract: () => {
    throw new Error('a monthly-scan handler asks no engine');
  },
} as unknown as VisibilityEngines;

export function handlerContext(
  prisma: PrismaClient,
  now: () => Date,
  alerter: RecordingOwnerAlerter = new RecordingOwnerAlerter(),
): JobContext {
  return {
    prisma,
    now,
    signal: new AbortController().signal,
    logger: silentLogger,
    ledger: {} as never,
    limiter: providerRateLimiter(monitoringTiers(), now),
    alerter,
    graceDays: GRACE_DAYS,
    engines: ENGINES_NOT_USED,
  };
}

/** The default location of a deployment with no proxies: a direct crawl. */
export function directEgress(): Promise<LaunchEgress> {
  return resolveLaunchEgressLocation(
    createEgressLocationMonitor({ locations: [], logger: silentLogger }),
    undefined,
  );
}

/** A subscription whose payment failed `daysAgo` days before `now`. */
export function pastDue(now: Date, daysAgo: number): Partial<SeedSubscriptionParams> {
  return { status: 'past_due', pastDueSince: new Date(now.getTime() - daysAgo * DAY_MS) };
}
