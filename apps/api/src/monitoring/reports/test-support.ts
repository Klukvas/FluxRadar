// Builders for the monthly report's database tests: a site with a subscription and an opened
// service month, a month of answers (weekly and monthly runs), a grant scan with issues, and the
// month's dates. Written straight to the tables, no handler and no provider.

import type { Express } from 'express';
import type { MonitoredQuestion, PrismaClient } from '@prisma/client';
import type { MonitoringEngine } from '@fluxradar/contracts';

import { signInWithProfile, type SignedInUser } from '../../test-utils/monitoring-app.ts';

import { seedAccountWithProfile, seedScan } from '../../test-utils/test-db.ts';
import {
  seedGrant,
  seedMonitoredSite,
  seedSubscription,
} from '../../test-utils/monitoring-seed.ts';
import { seedConsent, seedQuestion, seedResult, seedRun } from '../dashboard/test-support.ts';
import { MONTH_OPEN_JOB_KIND } from '../scheduler/period-budgets.ts';

const at = (iso: string): Date => new Date(iso);

/** The test subscription's first service month (seedSubscription's default period). */
export const JANUARY = {
  key: 'sm-2027-01-10',
  start: at('2027-01-10T12:00:00.000Z'),
  nextStart: at('2027-02-10T12:00:00.000Z'),
  end: at('2027-02-10T11:59:59.999Z'),
  finalAt: at('2027-02-17T11:59:59.999Z'),
} as const;

/** After January is final. */
export const AFTER_FINAL = at('2027-02-18T09:00:00.000Z');
/** January has ended but is still being finalised. */
export const BEFORE_FINAL = at('2027-02-12T09:00:00.000Z');

export const CANARY = 'CANARY-ANSWER-TEXT-7f3e9c1b-must-never-reach-a-pdf';

export interface ReportWorld {
  readonly accountId: string;
  readonly siteId: string;
  readonly siteProfileId: string;
  readonly domain: string;
  readonly subscriptionId: string;
}

export async function seedReportWorld(
  prisma: PrismaClient,
  options: { readonly tier?: 'Monitor' | 'Pro' | 'Agency' } = {},
): Promise<ReportWorld> {
  const account = await seedAccountWithProfile(prisma);
  const subscription = await seedSubscription(prisma, {
    accountId: account.accountId,
    tier: options.tier ?? 'Pro',
  });
  const site = await seedMonitoredSite(prisma, {
    accountId: account.accountId,
    siteProfileId: account.siteProfileId,
    subscriptionId: subscription.id,
    domain: account.domain,
  });
  await seedConsent(prisma, account.accountId);
  return {
    accountId: account.accountId,
    siteId: site.id,
    siteProfileId: account.siteProfileId,
    domain: account.domain,
    subscriptionId: subscription.id,
  };
}

/** The month-open marker: the frozen tier the month was sold at (period-budgets.ts). */
export async function openMonth(
  prisma: PrismaClient,
  world: ReportWorld,
  tier: 'Monitor' | 'Pro' | 'Agency',
  key: string = JANUARY.key,
): Promise<void> {
  await prisma.monitoringJob.create({
    data: {
      kind: MONTH_OPEN_JOB_KIND,
      dedupKey: `${MONTH_OPEN_JOB_KIND}:${world.subscriptionId}:${key}`,
      accountId: world.accountId,
      status: 'done',
      statusReason: 'marker',
      payloadJson: JSON.stringify({ tier, siteLimit: 3, memberSiteIds: [world.siteId] }),
      notBefore: JANUARY.start,
    },
  });
}

const site = (world: ReportWorld) => ({ id: world.siteId, accountId: world.accountId });

/** One weekly run in which each question was answered by ChatGPT, Perplexity and Gemini. */
export async function seedAnsweredWeek(
  prisma: PrismaClient,
  world: ReportWorld,
  periodKey: string,
  questions: readonly MonitoredQuestion[],
  options: { readonly mentioned?: boolean; readonly competitor?: string } = {},
): Promise<void> {
  const run = await seedRun(prisma, { site: site(world), periodKey });
  const engines: readonly MonitoringEngine[] = ['chatgpt', 'perplexity', 'gemini'];
  for (const question of questions) {
    for (const engine of engines) {
      await seedResult(prisma, {
        run,
        question,
        engine,
        mentioned: options.mentioned ?? engine === 'chatgpt',
        position: engine === 'chatgpt' ? 2 : null,
        rawText: `${CANARY} ${engine} said something about ${question.text}`,
        competitors: [
          { name: options.competitor ?? 'Rival Dental Studio', source: 'extracted', domain: null },
        ],
        citations: [
          {
            url: 'https://www.yelp.com/biz/test-site-kyiv',
            title: 'Test Site',
            domain: 'yelp.com',
          },
          { url: 'https://rival.example.org/prices', title: 'Prices', domain: 'rival.example.org' },
        ],
        sourceDomains: ['yelp.com', 'rival.example.org'],
      });
    }
  }
}

/** January's answers: four weekly runs and the month's monthly run (Claude, a single observation). */
export async function seedJanuaryAnswers(
  prisma: PrismaClient,
  world: ReportWorld,
): Promise<{ questions: MonitoredQuestion[] }> {
  const questions = [
    await seedQuestion(prisma, { site: site(world), text: 'Best dentist in Kyiv?' }),
    await seedQuestion(prisma, { site: site(world), text: 'Teeth whitening price in Kyiv?' }),
  ];
  for (const week of ['2027-W02', '2027-W03', '2027-W04', '2027-W05']) {
    await seedAnsweredWeek(prisma, world, week, questions);
  }
  const monthly = await seedRun(prisma, {
    site: site(world),
    periodKey: JANUARY.key,
    cadence: 'monthly',
    scheduledFor: at('2027-01-14T09:00:00Z'),
  });
  for (const question of questions) {
    await seedResult(prisma, {
      run: monthly,
      question,
      engine: 'claude',
      mentioned: true,
      rawText: `${CANARY} claude`,
    });
  }
  return { questions };
}

export interface GrantScanSeed {
  readonly scanStatus?: 'Completed' | 'Partial' | 'Failed' | 'Cancelled' | 'Running';
  readonly grantStatus?: string;
  readonly plan?: 'Basic' | 'Complete';
  readonly aiRequestLimit?: number;
  readonly whiteLabel?: boolean;
  /** The stop recorded on the GEO module (8a's marker). */
  readonly stop?: 'budget' | 'paused' | 'safeguard';
  readonly key?: string;
}

/** The month's grant and its scan, with two issues and a module row. */
export async function seedMonthGrantScan(
  prisma: PrismaClient,
  world: ReportWorld,
  seed: GrantScanSeed = {},
): Promise<{ scanId: string; grantId: string }> {
  const status = seed.scanStatus ?? 'Completed';
  const { scan } = await seedScan(prisma, {
    account: {
      accountId: world.accountId,
      siteProfileId: world.siteProfileId,
      domain: world.domain,
    },
    status,
    plan: seed.plan ?? 'Complete',
    withPurchase: false,
    completedAt: at('2027-01-21T10:00:00Z'),
  });
  const grant = await seedGrant(prisma, {
    accountId: world.accountId,
    monitoredSiteId: world.siteId,
    subscriptionId: world.subscriptionId,
    scanId: scan.id,
    periodKey: seed.key ?? JANUARY.key,
    status: seed.grantStatus ?? 'completed',
  });
  await prisma.monthlyScanGrant.update({
    where: { id: grant.id },
    data: {
      plan: seed.plan ?? 'Complete',
      aiRequestLimit: seed.aiRequestLimit ?? 100,
      whiteLabel: seed.whiteLabel ?? false,
    },
  });
  await prisma.scanModule.create({
    data: {
      scanId: scan.id,
      module: 'SEO',
      runtimeStatus: status === 'Completed' ? 'Completed' : 'Partial',
      usableOutput: true,
      metadataJson: JSON.stringify(seed.stop === undefined ? {} : { grantStop: seed.stop }),
    },
  });
  await prisma.issue.createMany({
    data: [
      { ruleId: 'SEO-TECH-015', severity: 'High', severityRank: 1, fingerprint: 'f-1' },
      { ruleId: 'SEO-TECH-015', severity: 'High', severityRank: 1, fingerprint: 'f-2' },
      { ruleId: 'NO-SUCH-RULE', severity: 'Low', severityRank: 3, fingerprint: 'f-3' },
    ].map((issue) => ({
      ...issue,
      scanId: scan.id,
      module: 'SEO',
      category: 'SEO',
      status: 'New',
      targetKind: 'page',
      normalizedUrl: 'https://example.com/',
      normalizedResource: '',
      normalizedSelector: '',
      normalizedParameter: '',
      ruleVariant: 'v1',
      targetUrl: 'https://example.com/',
      evidenceType: 'dom',
      evidenceExcerpt: `${CANARY} excerpt`,
      recommendation: `${CANARY} recommendation`,
      confidence: 1,
      applicableTargets: 1,
      affectedTargets: 1,
      rulePenalty: 1,
      scoreDelta: -1,
      observedAt: at('2027-01-21T10:00:00Z'),
    })),
  });
  return { scanId: scan.id, grantId: grant.id };
}

/** A signed-in owner with a subscription, a monitored site and January opened on `tier`. */
export async function seedSignedInOwner(
  app: Express,
  prisma: PrismaClient,
  email: string,
  tier: 'Monitor' | 'Pro' | 'Agency' = 'Pro',
): Promise<{ user: SignedInUser; world: ReportWorld }> {
  const user = await signInWithProfile(app, email);
  const subscription = await seedSubscription(prisma, { accountId: user.accountId, tier });
  const domain = `https://${email.split('@')[0]}.example.com`;
  const site = await seedMonitoredSite(prisma, {
    accountId: user.accountId,
    siteProfileId: user.profileId,
    subscriptionId: subscription.id,
    domain,
  });
  await seedConsent(prisma, user.accountId);
  const world = {
    accountId: user.accountId,
    siteId: site.id,
    siteProfileId: user.profileId,
    domain,
    subscriptionId: subscription.id,
  };
  await openMonth(prisma, world, tier);
  return { user, world };
}
