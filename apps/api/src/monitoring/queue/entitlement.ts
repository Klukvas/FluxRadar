// Whether a queued job may still run.
//
// A job is queued while its subscription has access and may be claimed long
// after: a refund, a cancellation that ran out, an unpaid month, a paused site
// all happen in between. The worker asks this before it hands the job to a
// handler, so nothing is asked of a provider for work nobody is entitled to any
// more. The answer is a reason to record on the job, or null to go ahead.

import type { PrismaClient, Subscription } from '@prisma/client';

import { monitoringAccess } from '../../subscriptions/access.ts';
import { isOpenSnapshot } from '../snapshot/snapshot-record.ts';
import { OPEN_RUN_STATUSES, type ClaimedJob } from './job-store.ts';

interface JobSubject {
  readonly problem: string | null;
  readonly subscriptionId: string | null;
}

async function subjectOfJob(prisma: PrismaClient, job: ClaimedJob): Promise<JobSubject> {
  // A run or a scan job must name the row it spends on: without one nothing can be
  // judged, and nothing is spent. The other kinds work on no row of their own.
  if ((job.kind === 'visibility-run' || job.kind === 'monthly-scan') && job.refId === null) {
    return { problem: 'ref-missing', subscriptionId: null };
  }
  if (job.kind === 'visibility-run' && job.refId !== null) {
    const run = await prisma.visibilityRun.findUnique({
      where: { id: job.refId },
      select: { status: true, subscriptionId: true },
    });
    if (run === null) return { problem: 'run-missing', subscriptionId: null };
    const open: readonly string[] = OPEN_RUN_STATUSES;
    if (!open.includes(run.status)) return { problem: 'run-finished', subscriptionId: null };
    return { problem: null, subscriptionId: run.subscriptionId };
  }
  if (job.kind === 'monthly-scan' && job.refId !== null) {
    const grant = await prisma.monthlyScanGrant.findUnique({
      where: { id: job.refId },
      select: { status: true, subscriptionId: true },
    });
    if (grant === null) return { problem: 'grant-missing', subscriptionId: null };
    if (grant.status === 'void') return { problem: 'grant-void', subscriptionId: null };
    return { problem: null, subscriptionId: grant.subscriptionId };
  }
  return { problem: null, subscriptionId: null };
}

async function snapshotProblem(prisma: PrismaClient, job: ClaimedJob): Promise<string | null> {
  const snapshot =
    job.refId === null
      ? null
      : await prisma.visibilitySnapshot.findUnique({
          where: { id: job.refId },
          select: { status: true },
        });
  if (snapshot === null) return 'snapshot-missing';
  return isOpenSnapshot(snapshot.status) ? null : 'snapshot-finished';
}

async function subscriptionOfJob(
  prisma: PrismaClient,
  job: ClaimedJob,
  subscriptionId: string | null,
): Promise<Subscription | null> {
  if (subscriptionId !== null) {
    return prisma.subscription.findUnique({ where: { id: subscriptionId } });
  }
  if (job.accountId === null) return null;
  return prisma.subscription.findFirst({
    where: { accountId: job.accountId },
    orderBy: { currentPeriodEnd: 'desc' },
  });
}

/**
 * Null when the job may run; otherwise the reason it must not. The checks, in
 * order: the run or grant it works on is still open, its site is still active,
 * and its subscription still has access at `now` (grace counts, D-C20).
 */
export async function jobEntitlementProblem(
  prisma: PrismaClient,
  job: ClaimedJob,
  now: Date,
  graceDays: number,
): Promise<string | null> {
  // A free snapshot has no subscription behind it: only its own row is judged.
  if (job.kind === 'visibility-snapshot') return snapshotProblem(prisma, job);
  const subject = await subjectOfJob(prisma, job);
  if (subject.problem !== null) return subject.problem;
  if (job.monitoredSiteId !== null) {
    const site = await prisma.monitoredSite.findUnique({
      where: { id: job.monitoredSiteId },
      select: { status: true },
    });
    if (site === null) return 'site-missing';
    if (site.status !== 'active') return `site-${site.status}`;
  }
  if (job.accountId === null && subject.subscriptionId === null) return null;
  const subscription = await subscriptionOfJob(prisma, job, subject.subscriptionId);
  const access = monitoringAccess(subscription, now, { graceDays });
  return access.state === 'none' ? `no-access:${access.reason}` : null;
}
