// Makes the monitored sites and questions match what the subscription grants.
//
// Runs after every state change that can shrink or end a plan (a downgrade at
// period end, a cancellation, a refund, the end of the grace window) and as the
// hourly sweep's repair pass. Everything is PAUSED, never deleted: the customer's
// data and history stay, and a bigger plan or a payment brings it back.

import type { Prisma, PrismaClient } from '@prisma/client';
import type { SubscriptionKeepChoice } from '@fluxradar/contracts';

import { monitoringTiers } from '../monitoring/config.ts';
import { fitAccountQuestionsToLimits } from '../monitoring/questions/resume.ts';
import { selectSitesToPause } from '../monitoring/sites/limits.ts';
import { monitoringAccess } from './access.ts';
import { HOUR_MS, LATE_RENEWAL_SITE_PAUSE_DELAY_HOURS } from './subscription-state.ts';

export type PauseReason = 'downgrade' | 'unpaid' | 'ended' | 'refunded';

export interface QuestionForPausing {
  readonly id: string;
  readonly isPriority: boolean;
  readonly priorityRank: number;
}

/** The customer's choice first, then priority questions in their own order. Returns ids to pause. */
export function selectQuestionsToPause(
  questions: readonly QuestionForPausing[],
  limit: number,
  keepIds: readonly string[] = [],
): readonly string[] {
  if (questions.length <= limit) return [];
  const keep = new Set(keepIds);
  const ranked = [...questions].sort((a, b) => {
    const aKept = keep.has(a.id) ? 0 : 1;
    const bKept = keep.has(b.id) ? 0 : 1;
    if (aKept !== bKept) return aKept - bKept;
    if (a.isPriority !== b.isPriority) return a.isPriority ? -1 : 1;
    return a.priorityRank - b.priorityRank || a.id.localeCompare(b.id);
  });
  return ranked.slice(limit).map((question) => question.id);
}

export interface EnforceParams {
  readonly subscriptionId: string;
  readonly now: Date;
  readonly graceDays: number;
  readonly keep?: SubscriptionKeepChoice | null;
  /** Overrides the reason sites are paused with when access has ended (a refund or dispute). */
  readonly endedReason?: PauseReason;
  /**
   * Why sites above the new limit are paused while access goes on. A smaller plan is a
   * `downgrade` (the default); add-on units dropped for want of payment are `unpaid`, so
   * the sites come back with the payment instead of waiting for the customer to switch them on.
   */
  readonly surplusPauseReason?: PauseReason;
}

export interface EnforceResult {
  readonly pausedSites: number;
  readonly pausedQuestions: number;
  readonly resumedSites: number;
}

const NOTHING_CHANGED: EnforceResult = { pausedSites: 0, pausedQuestions: 0, resumedSites: 0 };

export async function enforceSubscriptionState(
  prisma: PrismaClient,
  params: EnforceParams,
): Promise<EnforceResult> {
  return prisma.$transaction((tx) => enforceInTransaction(tx, params), {
    maxWait: 10_000,
    timeout: 30_000,
  });
}

/**
 * The same as {@link enforceSubscriptionState}, on the caller's transaction. A state
 * change that shrinks the limits calls it in the very transaction that wrote them:
 * the account lock is taken, surplus sites are paused, then the questions are fitted
 * to the new limits, so no commit shows new limits with the old sites still running.
 */
export async function enforceInTransaction(
  tx: Prisma.TransactionClient,
  params: EnforceParams,
): Promise<EnforceResult> {
  const subscription = await tx.subscription.findUnique({ where: { id: params.subscriptionId } });
  if (subscription === null) return NOTHING_CHANGED;
  // The same lock the site activation takes, so a site switched on concurrently is counted.
  await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${subscription.accountId} FOR UPDATE`;
  const access = monitoringAccess(subscription, params.now, { graceDays: params.graceDays });
  const accountId = subscription.accountId;

  if (access.state === 'none') {
    // An incomplete or never-started subscription has nothing to pause.
    if (access.reason === 'no-subscription' || access.reason === 'not-started')
      return NOTHING_CHANGED;
    if (
      params.endedReason === undefined &&
      access.reason === 'period-ended' &&
      isWithinLateRenewalDelay(subscription.currentPeriodEnd, params.now)
    ) {
      // The renewal may simply be a little late: sites are paused only if it stays missing.
      return NOTHING_CHANGED;
    }
    const reason: PauseReason =
      params.endedReason ?? (access.reason === 'unpaid' ? 'unpaid' : 'ended');
    const paused = await tx.monitoredSite.updateMany({
      where: { accountId, status: 'active' },
      data: { status: 'paused', pausedReason: reason, pausedAt: params.now },
    });
    return { ...NOTHING_CHANGED, pausedSites: paused.count };
  }

  const activeSites = await tx.monitoredSite.findMany({
    where: { accountId, status: 'active' },
    select: { id: true, activatedAt: true },
  });
  const sitesToPause = selectSitesToPause(
    activeSites,
    access.siteLimit,
    params.keep?.siteIds ?? [],
  );
  if (sitesToPause.length > 0) {
    await tx.monitoredSite.updateMany({
      where: { accountId, id: { in: [...sitesToPause] } },
      data: {
        status: 'paused',
        pausedReason: params.surplusPauseReason ?? 'downgrade',
        pausedAt: params.now,
      },
    });
  }

  const pausedByChoice = await pauseSurplusQuestions(
    tx,
    accountId,
    access.questionLimit,
    params.keep,
  );
  // What the customer's choice did not settle: any question still over the limit, and the
  // priority marks the new plan asks about weekly no longer has room for.
  const fitted = await fitAccountQuestionsToLimits(tx, accountId, {
    questionLimit: access.questionLimit,
    priorityLimit: monitoringTiers().tiers[access.tier].weeklyQuestions,
  });
  const pausedQuestions = pausedByChoice + fitted.paused;
  const resumedSites =
    access.state === 'active'
      ? await resumePausedSites(
          tx,
          subscription.id,
          accountId,
          access.siteLimit - (activeSites.length - sitesToPause.length),
        )
      : 0;
  return { pausedSites: sitesToPause.length, pausedQuestions, resumedSites };
}

function isWithinLateRenewalDelay(periodEnd: Date, now: Date): boolean {
  return now.getTime() < periodEnd.getTime() + LATE_RENEWAL_SITE_PAUSE_DELAY_HOURS * HOUR_MS;
}

async function pauseSurplusQuestions(
  tx: Prisma.TransactionClient,
  accountId: string,
  limit: number,
  keep: SubscriptionKeepChoice | null | undefined,
): Promise<number> {
  const counted = await tx.monitoredQuestion.findMany({
    where: { accountId, status: 'active', monitoredSite: { status: 'active' } },
    select: { id: true, isPriority: true, priorityRank: true },
  });
  const toPause = selectQuestionsToPause(counted, limit, keep?.questionIds ?? []);
  if (toPause.length === 0) return 0;
  const result = await tx.monitoredQuestion.updateMany({
    where: { accountId, id: { in: [...toPause] } },
    data: { status: 'paused' },
  });
  return result.count;
}

/**
 * Sites paused only because the money stopped come back when it is paid again, oldest first,
 * up to the free slots: a failed payment (`unpaid`), or a period that ended before a late
 * renewal arrived (`ended`, of this same subscription: a new subscription starts afresh).
 */
async function resumePausedSites(
  tx: Prisma.TransactionClient,
  subscriptionId: string,
  accountId: string,
  freeSlots: number,
): Promise<number> {
  if (freeSlots <= 0) return 0;
  const candidates = await tx.monitoredSite.findMany({
    where: {
      accountId,
      status: 'paused',
      OR: [{ pausedReason: 'unpaid' }, { pausedReason: 'ended', subscriptionId }],
    },
    orderBy: [{ activatedAt: 'asc' }, { id: 'asc' }],
    take: freeSlots,
    select: { id: true },
  });
  if (candidates.length === 0) return 0;
  const result = await tx.monitoredSite.updateMany({
    where: { id: { in: candidates.map((site) => site.id) } },
    data: { status: 'active', pausedReason: null, pausedAt: null },
  });
  return result.count;
}
