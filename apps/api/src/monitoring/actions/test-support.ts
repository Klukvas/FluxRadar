// Builders for the action list's database tests: a site with access, health runs and findings,
// a grant scan with issues, and the clock. Written straight to the tables, no handler and no
// provider, so a test names what it is about and everything else gets a valid default.

import type { PrismaClient } from '@prisma/client';

import { seedAccountWithProfile, seedScan } from '../../test-utils/test-db.ts';
import {
  seedGrant,
  seedMonitoredSite,
  seedSubscription,
} from '../../test-utils/monitoring-seed.ts';
import {
  healthFingerprint,
  HEALTH_KIND_SEVERITY,
  type HealthFindingDetail,
} from '../health/finding-kinds.ts';
import type { HealthSummary } from '../health/summary.ts';
import type { ActionReadDeps } from './top-actions.ts';

export interface ActionsWorld {
  readonly accountId: string;
  readonly siteId: string;
  readonly siteProfileId: string;
  readonly domain: string;
  readonly subscriptionId: string;
}

export const FIRST_NOW = new Date('2027-01-20T10:00:00Z');

/** A mutable test clock: the code under test only ever calls `now()`. */
export function testClock(start: Date = FIRST_NOW): { now: () => Date; set: (date: Date) => void } {
  let current = start;
  return {
    now: () => current,
    set: (date) => {
      current = date;
    },
  };
}

export function readDeps(prisma: PrismaClient, now: () => Date): ActionReadDeps {
  return { prisma, now, graceDays: 7, faqDraftsEnabled: true };
}

export async function seedActionsWorld(
  prisma: PrismaClient,
  options: { readonly subscriptionEnded?: boolean } = {},
): Promise<ActionsWorld> {
  const account = await seedAccountWithProfile(prisma);
  const subscription = await seedSubscription(prisma, {
    accountId: account.accountId,
    tier: 'Pro',
    ...(options.subscriptionEnded === true
      ? { status: 'canceled', currentPeriodEnd: new Date('2027-01-01T00:00:00Z') }
      : {}),
  });
  const site = await seedMonitoredSite(prisma, {
    accountId: account.accountId,
    siteProfileId: account.siteProfileId,
    subscriptionId: subscription.id,
    domain: account.domain,
  });
  return {
    accountId: account.accountId,
    siteId: site.id,
    siteProfileId: account.siteProfileId,
    domain: account.domain,
    subscriptionId: subscription.id,
  };
}

export function healthSummary(overrides: Partial<HealthSummary> = {}): HealthSummary {
  return {
    version: 1,
    checkedUrl: 'https://example.com/',
    reachable: true,
    homeTtfbMs: 300,
    egressLocation: 'eu',
    requestCount: 6,
    pages: [
      {
        url: 'https://example.com/',
        status: 200,
        isHtml: true,
        title: 'Smile Clinic',
        h1: 'Smile Clinic',
        structuredDataTypes: ['Dentist'],
      },
    ],
    keyPagesChanged: null,
    sitemapPaths: [],
    directoryLinks: [],
    aiCrawlers: { status: 'checked', blocked: [], trainingOnlyBlocked: [] },
    certificate: { status: 'checked', validTo: '2027-06-01', daysLeft: 130 },
    llmsTxt: 'present',
    ...overrides,
  };
}

export async function seedHealthRun(
  prisma: PrismaClient,
  world: Pick<ActionsWorld, 'siteId'>,
  params: {
    readonly periodKey: string;
    readonly finishedAt: Date;
    readonly status?: 'completed' | 'partial' | 'unreachable';
    readonly summary?: Partial<HealthSummary>;
    readonly findings?: readonly HealthFindingDetail[];
  },
): Promise<{ id: string; fingerprints: readonly string[] }> {
  const run = await prisma.healthRun.create({
    data: {
      monitoredSiteId: world.siteId,
      periodKey: params.periodKey,
      status: params.status ?? 'completed',
      summaryJson: JSON.stringify(healthSummary(params.summary)),
      startedAt: new Date(params.finishedAt.getTime() - 60_000),
      finishedAt: params.finishedAt,
    },
  });
  const findings = params.findings ?? [];
  await prisma.healthFinding.createMany({
    data: findings.map((detail) => ({
      healthRunId: run.id,
      monitoredSiteId: world.siteId,
      kind: detail.kind,
      ruleId: detail.kind === 'page-rule' ? detail.ruleId : null,
      url: 'url' in detail ? detail.url : 'https://example.com/',
      severity: HEALTH_KIND_SEVERITY[detail.kind],
      fingerprint: healthFingerprint(world.siteId, detail),
      detailJson: JSON.stringify(detail),
    })),
  });
  return {
    id: run.id,
    fingerprints: findings.map((detail) => healthFingerprint(world.siteId, detail)),
  };
}

export interface SeededIssue {
  readonly fingerprint: string;
  readonly ruleId?: string;
  readonly severityRank?: number;
  readonly status?: string;
}

export async function seedGrantScan(
  prisma: PrismaClient,
  world: ActionsWorld,
  params: {
    readonly periodKey: string;
    readonly completedAt: Date;
    readonly scanStatus?: 'Completed' | 'Partial' | 'Failed' | 'Running';
    readonly grantStatus?: string;
    readonly issues?: readonly SeededIssue[];
  },
): Promise<{ scanId: string }> {
  const { scan } = await seedScan(prisma, {
    account: {
      accountId: world.accountId,
      siteProfileId: world.siteProfileId,
      domain: world.domain,
    },
    status: params.scanStatus ?? 'Completed',
    plan: 'Complete',
    withPurchase: false,
    completedAt: params.completedAt,
  });
  await seedGrant(prisma, {
    accountId: world.accountId,
    monitoredSiteId: world.siteId,
    subscriptionId: world.subscriptionId,
    scanId: scan.id,
    periodKey: params.periodKey,
    status: params.grantStatus ?? 'completed',
  });
  await prisma.issue.createMany({
    data: (params.issues ?? []).map((issue) => ({
      scanId: scan.id,
      ruleId: issue.ruleId ?? 'SEO-TECH-015',
      module: 'SEO',
      fingerprint: issue.fingerprint,
      severity: 'High',
      severityRank: issue.severityRank ?? 1,
      category: 'SEO',
      status: issue.status ?? 'New',
      targetKind: 'page',
      normalizedUrl: 'https://example.com/',
      normalizedResource: '',
      normalizedSelector: '',
      normalizedParameter: '',
      ruleVariant: 'v1',
      targetUrl: 'https://example.com/',
      evidenceType: 'dom',
      evidenceExcerpt: 'ENGINE-WRITTEN-EXCERPT-MUST-NOT-LEAK',
      recommendation: 'ENGINE-WRITTEN-ADVICE-MUST-NOT-LEAK',
      confidence: 1,
      applicableTargets: 1,
      affectedTargets: 1,
      rulePenalty: 1,
      scoreDelta: -1,
      observedAt: params.completedAt,
    })),
  });
  return { scanId: scan.id };
}
