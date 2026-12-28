// Retention of monitoring data. One pass, called from the main retention sweep.
//
// What is kept, and for how long, is a promise to subscribers, so the lifetimes
// are named here and nowhere else:
//  * finished queue rows: 30 days (they carry no content, only what ran);
//  * stored answer text and extraction output: 12 months, after which the text
//    and the JSON derived from it are emptied while the numbers (position,
//    mention, cost) stay, so trends outlive the text they were read from;
//  * health runs and their findings: 12 months;
//  * delivered Telegram and monitoring e-mail records: 90 days, and those that ended `failed` or
//    `skipped` (they hold a reason, never a body): 90 days from their creation;
//  * action drafts: 12 months;
//  * the free snapshot: until its own `expiresAt`;
//  * the account's claim on its one free snapshot: as long as the account;
//  * the domain's claim on its one free snapshot (no account in it): 730 days;
//  * the sites of a subscription that ended, and removed sites: 12 months.
// Nothing here is allowed to touch an active subscriber's data: every rule below
// is about age, and a site that is still `active` is never deleted.

import type { Prisma, PrismaClient } from '@prisma/client';

import { TERMINAL_SUBSCRIPTION_STATUSES } from '@fluxradar/contracts';

import { EVIDENCE_KEPT_DAYS } from './retention-windows.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

export const MONITORING_RETENTION_DAYS = {
  finishedJob: 30,
  answerText: EVIDENCE_KEPT_DAYS,
  health: EVIDENCE_KEPT_DAYS,
  deliveredNotification: 90,
  actionDraft: 365,
  endedSite: 365,
  snapshotDomainClaim: 730,
  /** A grant scan is a monthly report the customer paid for; it outlives the 30-day Basic scan. */
  grantScan: EVIDENCE_KEPT_DAYS,
} as const;

export interface MonitoringRetentionResult {
  readonly deletedJobCount: number;
  readonly clearedAnswerCount: number;
  readonly clearedExtractionCount: number;
  readonly deletedHealthRunCount: number;
  readonly deletedNotificationCount: number;
  readonly deletedDraftCount: number;
  readonly deletedSnapshotCount: number;
  readonly deletedSnapshotDomainClaimCount: number;
  readonly deletedSiteCount: number;
}

function before(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

async function clearOldAnswerText(prisma: PrismaClient, now: Date) {
  const cutoff = before(now, MONITORING_RETENTION_DAYS.answerText);
  const answers = await prisma.visibilityAnswer.updateMany({
    where: {
      createdAt: { lt: cutoff },
      OR: [
        { rawText: { not: null } },
        { citationsJson: { not: null } },
        { competitorsJson: { not: null } },
        { sourceDomainsJson: { not: null } },
      ],
    },
    data: { rawText: null, citationsJson: null, competitorsJson: null, sourceDomainsJson: null },
  });
  const extractions = await prisma.extractionCache.updateMany({
    where: { createdAt: { lt: cutoff }, resultJson: { not: null } },
    data: { resultJson: null },
  });
  return { answers: answers.count, extractions: extractions.count };
}

type SpentRowColumn = 'status' | 'sentAt' | 'createdAt';
/** Only the columns both outboxes have: a filter on any other one does not compile. */
type SpentRowFilter = Pick<Prisma.TelegramNotificationWhereInput, SpentRowColumn> &
  Pick<Prisma.EmailNotificationWhereInput, SpentRowColumn>;

/**
 * The outbox rows of either channel that are old enough to go. A failed or skipped row has no
 * `sentAt`; its age is its creation, far past any retry by then. A pending row is never matched.
 */
function spentNotificationRows(cutoff: Date): SpentRowFilter[] {
  return [
    { status: 'sent', sentAt: { lt: cutoff } },
    { status: { in: ['failed', 'skipped'] }, createdAt: { lt: cutoff } },
  ];
}

async function deleteOldNotifications(prisma: PrismaClient, now: Date): Promise<number> {
  const cutoff = before(now, MONITORING_RETENTION_DAYS.deliveredNotification);
  const telegram = await prisma.telegramNotification.deleteMany({
    where: { OR: spentNotificationRows(cutoff) },
  });
  // Only monitoring's own e-mail kinds: the other notifications are kept by their own rules.
  const email = await prisma.emailNotification.deleteMany({
    where: { kind: { startsWith: 'monitoring-' }, OR: spentNotificationRows(cutoff) },
  });
  return telegram.count + email.count;
}

/**
 * Sites that were removed, or that belong to a subscription that ended, more than
 * a year ago. An `active` or `paused` site of a live subscription is never matched.
 */
async function deleteEndedSites(prisma: PrismaClient, now: Date): Promise<number> {
  const cutoff = before(now, MONITORING_RETENTION_DAYS.endedSite);
  const result = await prisma.monitoredSite.deleteMany({
    where: {
      OR: [
        { status: 'removed', removedAt: { lt: cutoff } },
        {
          status: 'paused',
          pausedAt: { lt: cutoff },
          subscription: {
            status: { in: [...TERMINAL_SUBSCRIPTION_STATUSES] },
            updatedAt: { lt: cutoff },
          },
        },
      ],
    },
  });
  return result.count;
}

export async function purgeMonitoringData(
  prisma: PrismaClient,
  now: Date,
): Promise<MonitoringRetentionResult> {
  const jobs = await prisma.monitoringJob.deleteMany({
    where: {
      status: { in: ['done', 'failed', 'skipped'] },
      finishedAt: { lt: before(now, MONITORING_RETENTION_DAYS.finishedJob) },
    },
  });
  const cleared = await clearOldAnswerText(prisma, now);
  const healthRuns = await prisma.healthRun.deleteMany({
    where: { createdAt: { lt: before(now, MONITORING_RETENTION_DAYS.health) } },
  });
  const notifications = await deleteOldNotifications(prisma, now);
  const drafts = await prisma.actionDraft.deleteMany({
    where: { createdAt: { lt: before(now, MONITORING_RETENTION_DAYS.actionDraft) } },
  });
  const snapshots = await prisma.visibilitySnapshot.deleteMany({
    where: { expiresAt: { lt: now } },
  });
  const domainClaims = await prisma.visibilitySnapshotClaim.deleteMany({
    where: {
      claimedAt: { lt: before(now, MONITORING_RETENTION_DAYS.snapshotDomainClaim) },
    },
  });
  return {
    deletedJobCount: jobs.count,
    clearedAnswerCount: cleared.answers,
    clearedExtractionCount: cleared.extractions,
    deletedHealthRunCount: healthRuns.count,
    deletedNotificationCount: notifications,
    deletedDraftCount: drafts.count,
    deletedSnapshotCount: snapshots.count,
    deletedSnapshotDomainClaimCount: domainClaims.count,
    deletedSiteCount: await deleteEndedSites(prisma, now),
  };
}
