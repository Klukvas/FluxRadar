// Seeds for monitoring tests: a subscription, a monitored site, a grant. Every
// field a test does not care about gets a valid default, so a test names only
// what it is about.

import { randomUUID } from 'node:crypto';
import type { MonitoredSite, MonthlyScanGrant, PrismaClient, Subscription } from '@prisma/client';

export interface SeedSubscriptionParams {
  readonly accountId: string;
  readonly tier?: 'Monitor' | 'Pro' | 'Agency';
  readonly billingPeriod?: 'month' | 'year';
  readonly status?: string;
  readonly currentPeriodStart?: Date;
  readonly currentPeriodEnd?: Date;
  readonly pastDueSince?: Date | null;
  readonly siteLimit?: number;
  readonly questionLimit?: number;
  /** Null makes the subscription terminal: it no longer holds the account's live slot. */
  readonly live?: boolean;
}

const TIER_LIMITS = {
  Monitor: { siteLimit: 1, questionLimit: 25 },
  Pro: { siteLimit: 3, questionLimit: 100 },
  Agency: { siteLimit: 10, questionLimit: 300 },
} as const;

export async function seedSubscription(
  prisma: PrismaClient,
  params: SeedSubscriptionParams,
): Promise<Subscription> {
  const tier = params.tier ?? 'Pro';
  const start = params.currentPeriodStart ?? new Date('2027-01-10T12:00:00Z');
  const billingPeriod = params.billingPeriod ?? 'month';
  const end =
    params.currentPeriodEnd ??
    new Date(
      Date.UTC(
        start.getUTCFullYear() + (billingPeriod === 'year' ? 1 : 0),
        start.getUTCMonth() + (billingPeriod === 'year' ? 0 : 1),
        start.getUTCDate(),
        12,
      ),
    );
  return prisma.subscription.create({
    data: {
      accountId: params.accountId,
      provider: 'creem',
      providerSubscriptionId: `sub_${randomUUID()}`,
      providerCustomerId: `cust_${randomUUID()}`,
      customerEmailHash: 'hash',
      tier,
      billingPeriod,
      status: params.status ?? 'active',
      currentPeriodStart: start,
      currentPeriodEnd: end,
      pastDueSince: params.pastDueSince ?? null,
      siteLimit: params.siteLimit ?? TIER_LIMITS[tier].siteLimit,
      questionLimit: params.questionLimit ?? TIER_LIMITS[tier].questionLimit,
      accountActiveKey: params.live === false ? null : params.accountId,
    },
  });
}

export async function seedMonitoredSite(
  prisma: PrismaClient,
  params: {
    readonly accountId: string;
    readonly siteProfileId: string;
    readonly subscriptionId?: string | null;
    readonly domain?: string;
    readonly status?: 'active' | 'paused' | 'removed';
    readonly activatedAt?: Date;
  },
): Promise<MonitoredSite> {
  return prisma.monitoredSite.create({
    data: {
      accountId: params.accountId,
      siteProfileId: params.siteProfileId,
      subscriptionId: params.subscriptionId ?? null,
      domain: params.domain ?? 'https://example.com',
      status: params.status ?? 'active',
      marketLanguage: 'en',
      activatedAt: params.activatedAt ?? new Date('2027-01-10T12:00:00Z'),
    },
  });
}

export async function seedGrant(
  prisma: PrismaClient,
  params: {
    readonly accountId: string;
    readonly monitoredSiteId: string;
    readonly subscriptionId: string | null;
    readonly scanId: string | null;
    readonly periodKey?: string;
    readonly status?: string;
    readonly budgetMicroUsd?: bigint;
    readonly committedMicroUsd?: bigint;
    readonly billingPeriodStart?: Date;
    /** False leaves the scan unmarked: a scan from before the marker existed. */
    readonly mark?: boolean;
  },
): Promise<MonthlyScanGrant> {
  const grant = await prisma.monthlyScanGrant.create({
    data: {
      accountId: params.accountId,
      monitoredSiteId: params.monitoredSiteId,
      subscriptionId: params.subscriptionId,
      scanId: params.scanId,
      periodKey: params.periodKey ?? 'sm-2027-01-10',
      billingPeriodStart: params.billingPeriodStart ?? new Date('2027-01-10T12:00:00Z'),
      plan: 'Complete',
      status: params.status ?? 'granted',
      budgetMicroUsd: params.budgetMicroUsd ?? 1_300_000n,
      committedMicroUsd: params.committedMicroUsd ?? 0n,
      aiRequestLimit: 100,
    },
  });
  // The marker is written with the grant, as the real creation will: it is what
  // keeps the scan from ever reading as a free one.
  if (params.scanId !== null && params.mark !== false) {
    await prisma.scan.update({
      where: { id: params.scanId },
      data: { monitoringGrantKey: grant.id },
    });
  }
  return grant;
}
