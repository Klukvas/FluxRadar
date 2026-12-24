// Builders for the tests of visibility runs: an account with a subscription, its
// budgets and consent, sites with questions, and a run to ask them in. Every field
// a test does not care about gets a valid default.

import { randomUUID } from 'node:crypto';

import type { MonitoredQuestion, MonitoredSite, PrismaClient, VisibilityRun } from '@prisma/client';
import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import type { SubscriptionTier } from '@fluxradar/contracts';

import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { seedAccountWithProfile } from '../../test-utils/test-db.ts';
import { ensureBudget } from '../costs/budget.ts';

export const ALL_PROVIDERS = ['openai', 'perplexity', 'google', 'anthropic'] as const;
export const PERIOD_START = new Date('2027-01-10T12:00:00Z');
export const WEEKLY_PERIOD_KEY = '2027-W02';
export const MONTHLY_PERIOD_KEY = 'sm-2027-01-10';
const ENOUGH_FOR_ANY_TEST = 1_000_000_000n;

export interface RunWorld {
  readonly accountId: string;
  readonly subscriptionId: string;
  readonly tier: SubscriptionTier;
  readonly sites: readonly MonitoredSite[];
}

export async function seedConsent(
  prisma: PrismaClient,
  accountId: string,
  providers: readonly string[] = ALL_PROVIDERS,
  acceptedAt: Date = PERIOD_START,
): Promise<void> {
  await prisma.monitoringConsent.create({
    data: {
      accountId,
      providersJson: JSON.stringify(providers),
      noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
      acceptedAt,
    },
  });
}

/** An account, its subscription, open weekly and monthly budgets, consent and `siteCount` active sites. */
export async function seedRunWorld(
  prisma: PrismaClient,
  options: {
    readonly tier?: SubscriptionTier;
    readonly siteCount?: number;
    readonly budgetCapMicroUsd?: bigint;
    readonly providers?: readonly string[];
    readonly competitors?: readonly string[];
  } = {},
): Promise<RunWorld> {
  const tier = options.tier ?? 'Pro';
  const account = await seedAccountWithProfile(prisma);
  const subscription = await seedSubscription(prisma, {
    accountId: account.accountId,
    tier,
    currentPeriodStart: PERIOD_START,
  });
  for (const kind of ['weekly-runs', 'monthly-runs'] as const) {
    await ensureBudget(
      prisma,
      {
        accountId: account.accountId,
        subscriptionId: subscription.id,
        billingPeriodStart: PERIOD_START,
      },
      kind,
      options.budgetCapMicroUsd ?? ENOUGH_FOR_ANY_TEST,
    );
  }
  await seedConsent(prisma, account.accountId, options.providers);
  const sites: MonitoredSite[] = [];
  for (let index = 0; index < (options.siteCount ?? 1); index += 1) {
    const profile =
      index === 0
        ? { id: account.siteProfileId }
        : await prisma.siteProfile.create({
            data: {
              accountId: account.accountId,
              name: `Test Site ${String(index + 1)}`,
              domain: `https://site-${String(index + 1)}-${randomUUID().slice(0, 8)}.example.com`,
            },
          });
    if (index === 0 && options.competitors !== undefined) {
      await prisma.siteProfile.update({
        where: { id: profile.id },
        data: { competitorsJson: JSON.stringify(options.competitors) },
      });
    }
    sites.push(
      await seedMonitoredSite(prisma, {
        accountId: account.accountId,
        siteProfileId: profile.id,
        subscriptionId: subscription.id,
        domain: index === 0 ? account.domain : `https://site-${String(index + 1)}.example.com`,
        activatedAt: PERIOD_START,
      }),
    );
  }
  return { accountId: account.accountId, subscriptionId: subscription.id, tier, sites };
}

let questionCounter = 0;

/**
 * `count` questions of a site. The first `priority` of them are priority questions
 * ranked from 1; the rest are not. `createdAt` is spaced a second apart from `createdFrom`
 * so the creation order is the order of the call.
 */
export async function seedQuestions(
  prisma: PrismaClient,
  site: Pick<MonitoredSite, 'id' | 'accountId'>,
  options: {
    readonly count: number;
    readonly priority?: number;
    readonly status?: 'active' | 'paused' | 'disabled';
    readonly language?: string;
    readonly text?: (index: number) => string;
    readonly createdFrom?: Date;
    readonly startRank?: number;
  },
): Promise<MonitoredQuestion[]> {
  const created: MonitoredQuestion[] = [];
  const start = options.createdFrom ?? new Date('2027-01-10T12:00:00Z');
  for (let index = 0; index < options.count; index += 1) {
    questionCounter += 1;
    const text =
      options.text?.(index) ?? `Which provider is best for need ${String(questionCounter)}?`;
    const isPriority = index < (options.priority ?? 0);
    created.push(
      await prisma.monitoredQuestion.create({
        data: {
          monitoredSiteId: site.id,
          accountId: site.accountId,
          text,
          normalizedHash: `${text}:${String(questionCounter)}`,
          language: options.language ?? 'en',
          source: 'manual',
          status: options.status ?? 'active',
          isPriority,
          priorityRank: isPriority ? (options.startRank ?? 1) + index : 0,
          createdAt: new Date(start.getTime() + questionCounter * 1000),
        },
      }),
    );
  }
  return created;
}

/** A pending run of a site; `plan` pre-writes the counts the way a started run has them. */
export async function seedRun(
  prisma: PrismaClient,
  world: Pick<RunWorld, 'accountId' | 'subscriptionId'>,
  site: Pick<MonitoredSite, 'id'>,
  options: {
    readonly cadence?: 'weekly' | 'monthly';
    readonly periodKey?: string;
    readonly status?: string;
    readonly plannedAnswers?: number;
    readonly extraRequestsCap?: number;
    readonly startedAt?: Date | null;
    readonly scheduledFor?: Date;
  } = {},
): Promise<VisibilityRun> {
  const cadence = options.cadence ?? 'weekly';
  return prisma.visibilityRun.create({
    data: {
      monitoredSiteId: site.id,
      accountId: world.accountId,
      subscriptionId: world.subscriptionId,
      cadence,
      periodKey:
        options.periodKey ?? (cadence === 'weekly' ? WEEKLY_PERIOD_KEY : MONTHLY_PERIOD_KEY),
      billingPeriodStart: PERIOD_START,
      scheduledFor: options.scheduledFor ?? PERIOD_START,
      status: options.status ?? 'pending',
      plannedAnswers: options.plannedAnswers ?? 0,
      extraRequestsCap: options.extraRequestsCap ?? 0,
      ...(options.startedAt === undefined ? {} : { startedAt: options.startedAt }),
    },
  });
}

/** The job the worker would claim for a run, for tests that call a handler directly. */
export function claimedJobFor(run: Pick<VisibilityRun, 'id' | 'accountId' | 'monitoredSiteId'>) {
  return {
    id: `job-${run.id}`,
    kind: 'visibility-run' as const,
    dedupKey: `visibility-run:${run.id}`,
    accountId: run.accountId,
    monitoredSiteId: run.monitoredSiteId,
    refId: run.id,
    payload: {},
    attempts: 1,
    claimedAt: new Date('2027-01-12T10:00:00Z'),
  };
}
