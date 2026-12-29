// The database side of the question set: loading the site and the plan around
// it, counting what counts, and writing questions inside one locked transaction.
//
// Everything is scoped to the account. A site or a question of another account
// answers 404, exactly as a missing one does, so nobody learns that it exists.

import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  MonitoredQuestionView,
  MonitoredQuestionSource,
  MonitoringMarketLanguage,
  MonitoringQuestionsResponse,
  QuestionLimitsView,
  SubscriptionBillingPeriod,
} from '@fluxradar/contracts';
import { QUESTION_GENERATIONS_PER_SERVICE_MONTH } from '@fluxradar/contracts';

import { forbidden, notFound } from '../../http/errors.ts';
import {
  monitoringAccess,
  type AccessSubscription,
  type MonitoringAccess,
} from '../../subscriptions/access.ts';
import { monitoringTiers } from '../config.ts';
import { currentServiceMonthKey, serviceMonthIndex, serviceMonthStart } from '../service-month.ts';
import { countCountedQuestions } from '../sites/limits.ts';
import { effectiveQuestionLanguage } from './language.ts';
import { detectNiche } from './templates.ts';

type Db = PrismaClient | Prisma.TransactionClient;

export const GENERATION_JOB_KIND = 'question-generation';

export type SiteWithProfile = Prisma.MonitoredSiteGetPayload<{ include: { siteProfile: true } }>;
type QuestionRow = Prisma.MonitoredQuestionGetPayload<Record<string, never>>;

export type SubscriptionRow = AccessSubscription & {
  readonly id: string;
  readonly billingPeriod: string;
};

export interface PlanContext {
  readonly subscription: SubscriptionRow | null;
  readonly access: MonitoringAccess;
}

/** The account's one live subscription, if any. */
export function liveSubscription(db: Db, accountId: string): Promise<SubscriptionRow | null> {
  return db.subscription.findFirst({
    where: { accountId, accountActiveKey: accountId },
    select: {
      id: true,
      status: true,
      tier: true,
      billingPeriod: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
      pastDueSince: true,
      siteLimit: true,
      questionLimit: true,
    },
  });
}

export async function loadPlan(
  db: Db,
  accountId: string,
  now: Date,
  graceDays: number,
): Promise<PlanContext> {
  const subscription = await liveSubscription(db, accountId);
  return { subscription, access: monitoringAccess(subscription, now, { graceDays }) };
}

/**
 * A site of this account that is not removed; anything else is "not found". A caller
 * that already holds something paid for on the site's behalf (a generated answer) may
 * ask to see the site even after it was removed, to say so instead of answering 404.
 */
export async function findOwnSite(
  db: Db,
  accountId: string,
  siteId: string,
  options: { readonly includeRemoved?: boolean } = {},
): Promise<SiteWithProfile> {
  const site = await db.monitoredSite.findFirst({
    where: { id: siteId, accountId },
    include: { siteProfile: true },
  });
  if (site === null || (site.status === 'removed' && options.includeRemoved !== true)) {
    throw notFound('monitored site not found');
  }
  return site;
}

export async function findOwnQuestion(
  db: Db,
  accountId: string,
  siteId: string,
  questionId: string,
): Promise<QuestionRow> {
  const question = await db.monitoredQuestion.findFirst({
    where: { id: questionId, accountId, monitoredSiteId: siteId },
  });
  if (question === null) throw notFound('question not found');
  return question;
}

/** Writes need a plan that still grants access; reading history never does. */
export function requireAccess(plan: PlanContext): asserts plan is {
  subscription: SubscriptionRow;
  access: Exclude<MonitoringAccess, { state: 'none' }>;
} {
  if (plan.subscription === null || plan.access.state === 'none') {
    throw forbidden('MONITORING_NOT_AVAILABLE', 'an active monitoring subscription is required');
  }
}

export function countCountedPriority(db: Db, accountId: string): Promise<number> {
  return db.monitoredQuestion.count({
    where: { accountId, status: 'active', isPriority: true, monitoredSite: { status: 'active' } },
  });
}

export function toQuestionView(row: QuestionRow): MonitoredQuestionView {
  return {
    id: row.id,
    text: row.text,
    language: row.language as MonitoringMarketLanguage,
    source: row.source as MonitoredQuestionSource,
    templateKey: row.templateKey,
    status: row.status as MonitoredQuestionView['status'],
    isPriority: row.isPriority,
    priorityRank: row.priorityRank,
    createdAt: row.createdAt.toISOString(),
    disabledAt: row.disabledAt === null ? null : row.disabledAt.toISOString(),
  };
}

export function generationDedupKey(siteId: string, monthKey: string, slot: number): string {
  return `${GENERATION_JOB_KIND}:${siteId}:${monthKey}:${slot}`;
}

export function monthKeyOf(subscription: SubscriptionRow, now: Date): string {
  return currentServiceMonthKey(
    subscription.billingPeriod as SubscriptionBillingPeriod,
    subscription.currentPeriodStart,
    now,
  );
}

/** When the service month `now` is in ends: the slot rows are kept until then. */
export function serviceMonthEnd(subscription: SubscriptionRow, now: Date): Date {
  const index = serviceMonthIndex(
    subscription.billingPeriod as SubscriptionBillingPeriod,
    subscription.currentPeriodStart,
    now,
  );
  return subscription.billingPeriod === 'year' && index === 11
    ? subscription.currentPeriodEnd
    : serviceMonthStart(subscription.currentPeriodStart, index + 1);
}

/** Generations of this service month, counted from the slot rows `claimGenerationSlot` writes (D-C17 is noted there). */
async function generationsUsed(
  db: Db,
  siteId: string,
  subscription: SubscriptionRow,
  now: Date,
): Promise<number> {
  return db.monitoringJob.count({
    where: {
      kind: GENERATION_JOB_KIND,
      monitoredSiteId: siteId,
      dedupKey: {
        startsWith: `${GENERATION_JOB_KIND}:${siteId}:${monthKeyOf(subscription, now)}:`,
      },
    },
  });
}

async function buildLimits(
  db: Db,
  accountId: string,
  siteId: string,
  plan: PlanContext,
  now: Date,
): Promise<QuestionLimitsView | null> {
  const { subscription, access } = plan;
  if (subscription === null || access.state === 'none') return null;
  const tier = monitoringTiers().tiers[access.tier];
  return {
    questionLimit: access.questionLimit,
    countedQuestions: await countCountedQuestions(db, accountId),
    priorityLimit: tier.weeklyQuestions,
    countedPriority: await countCountedPriority(db, accountId),
    allAskedWeekly: tier.weeklyQuestions >= access.questionLimit,
    generationsAllowed: QUESTION_GENERATIONS_PER_SERVICE_MONTH,
    generationsUsed: await generationsUsed(db, siteId, subscription, now),
    pausedQuestions: await db.monitoredQuestion.count({
      where: { accountId, monitoredSiteId: siteId, status: 'paused' },
    }),
  };
}

/** Active ones first, in the order they are asked; the rest, newest change first. */
function orderQuestions(rows: readonly QuestionRow[]): readonly QuestionRow[] {
  const active = rows
    .filter((row) => row.status === 'active')
    .sort(
      (a, b) =>
        Number(b.isPriority) - Number(a.isPriority) ||
        a.priorityRank - b.priorityRank ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    );
  const inactive = rows
    .filter((row) => row.status !== 'active')
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  return [...active, ...inactive];
}

export async function buildResponse(
  db: Db,
  accountId: string,
  site: SiteWithProfile,
  plan: PlanContext,
  now: Date,
): Promise<MonitoringQuestionsResponse> {
  const rows = await db.monitoredQuestion.findMany({
    where: { monitoredSiteId: site.id, accountId },
  });
  const profile = site.siteProfile;
  return {
    site: {
      id: site.id,
      name: profile.name,
      domain: site.domain,
      status: site.status as MonitoringQuestionsResponse['site']['status'],
      marketLanguage: effectiveQuestionLanguage(site),
    },
    access:
      plan.access.state === 'none'
        ? { state: 'none', reason: plan.access.reason }
        : { state: plan.access.state, reason: null },
    limits: await buildLimits(db, accountId, site.id, plan, now),
    detectedNiche: detectNiche(profile),
    questions: orderQuestions(rows).map(toQuestionView),
  };
}

/** Serialises writes of one account: the limits are counts, and a count only limits while nothing adds to it. */
export async function lockAccount(tx: Prisma.TransactionClient, accountId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
}

export async function nextPriorityRank(db: Db, siteId: string): Promise<number> {
  const aggregate = await db.monitoredQuestion.aggregate({
    where: { monitoredSiteId: siteId },
    _max: { priorityRank: true },
  });
  return (aggregate._max.priorityRank ?? 0) + 1;
}
