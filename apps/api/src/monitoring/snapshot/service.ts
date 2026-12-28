// The free snapshot as the routes use it: the order of the refusals, what is captured
// for the job, and the reads of the caller's own snapshot.

import type { PrismaClient, SiteProfile, VisibilitySnapshot } from '@prisma/client';
import type { SnapshotRequest, SnapshotState, SnapshotView } from '@fluxradar/contracts';
import { z } from 'zod';

import { ApiError, forbidden, notFound } from '../../http/errors.ts';
import { describeError, stdoutLogger, type ApiLogger } from '../../http/logger.ts';
import type { MonitoringEnv } from '../config.ts';
import { resolveMarketLanguage } from '../sites/service.ts';
import {
  SnapshotDomainUsedError,
  claimAndQueueSnapshot,
  snapshotJobKey,
  snapshotUsedError,
  type ClaimHooks,
} from './claim.ts';
import { snapshotClaimKey } from './domain-key.ts';
import { snapshotIpHash } from './ip-key.ts';
import { snapshotBoundMicroUsd } from './snapshot-bound.ts';
import { finishSnapshot } from './snapshot-finish.ts';
import { DEAD_JOB_STATUSES, isOpenSnapshot, type SnapshotEnvelope } from './snapshot-record.ts';
import { buildSnapshotView } from './snapshot-view.ts';

export interface SnapshotServiceDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly env: MonitoringEnv;
  /** False while the emergency stop is on: nothing new is queued. */
  readonly schedulerOn: boolean;
  /** The HMAC secret of the address key; null means no snapshot can be taken. */
  readonly ipSecret: string | null;
  readonly logger?: ApiLogger;
  /** Test seam. */
  readonly hooks?: ClaimHooks;
}

const competitorsSchema = z.array(z.string());

/** An unreadable list does not stop the snapshot: it is asked without competitors. */
function storedCompetitors(profile: SiteProfile, logger: ApiLogger): string[] {
  if (profile.competitorsJson === null) return [];
  try {
    return competitorsSchema.parse(JSON.parse(profile.competitorsJson));
  } catch (error) {
    logger.warn('monitoring.snapshot-competitors-unreadable', {
      siteProfileId: profile.id,
      error: describeError(error),
    });
    return [];
  }
}

const pausedError = (): ApiError =>
  new ApiError(503, 'SNAPSHOT_PAUSED', 'free snapshots are paused for now, try again later');

function hasBusinessFacts(profile: SiteProfile): boolean {
  return [profile.industry, profile.offerings, profile.businessDescription].some(
    (fact) => (fact?.trim() ?? '') !== '',
  );
}

/** Everything the job will read: a later edit of the profile changes nothing. */
function captureEnvelope(
  profile: SiteProfile,
  marketLanguage: SnapshotEnvelope['marketLanguage'],
  consent: SnapshotRequest['consent'],
  competitors: string[],
): SnapshotEnvelope {
  return {
    version: 1,
    subject: {
      name: profile.name,
      domain: profile.domain,
      competitors,
    },
    facts: {
      industry: profile.industry,
      region: profile.region,
      offerings: profile.offerings,
      targetAudience: profile.targetAudience,
      businessDescription: profile.businessDescription,
    },
    marketLanguage,
    consent: { providers: consent.providers, noticeVersion: consent.noticeVersion },
    questions: [],
  };
}

export function createSnapshotService(deps: SnapshotServiceDeps) {
  const { prisma, env } = deps;
  const logger = deps.logger ?? stdoutLogger;

  async function viewOf(row: VisibilitySnapshot): Promise<SnapshotView> {
    const job = await prisma.monitoringJob.findUnique({
      where: { dedupKey: snapshotJobKey(row.id) },
      select: { status: true },
    });
    const jobStatus = job?.status ?? null;
    return buildSnapshotView({
      row: await endedIfJobDied(row, jobStatus),
      schedulerOn: deps.schedulerOn,
      jobStatus,
    });
  }

  /** The sweep does the same; a read must not wait for it to give the claims back. */
  async function endedIfJobDied(
    row: VisibilitySnapshot,
    jobStatus: string | null,
  ): Promise<VisibilitySnapshot> {
    const isDead = jobStatus !== null && DEAD_JOB_STATUSES.has(jobStatus);
    if (!isDead || !isOpenSnapshot(row.status)) return row;
    await finishSnapshot(deps, row.id, 'job-died');
    return prisma.visibilitySnapshot.findUniqueOrThrow({ where: { id: row.id } });
  }

  /** The refusals in their order; nothing is written or spent before the claim. */
  async function create(
    accountId: string,
    ip: string,
    input: SnapshotRequest,
  ): Promise<SnapshotView> {
    const account = await prisma.account.findUnique({
      where: { id: accountId },
      select: { emailVerifiedAt: true },
    });
    if (account === null || account.emailVerifiedAt === null) {
      throw forbidden('EMAIL_NOT_VERIFIED', 'confirm your email address first');
    }
    const profile = await prisma.siteProfile.findFirst({
      where: { id: input.siteProfileId, accountId },
    });
    if (profile === null) throw notFound('site profile not found');
    const claimKey = snapshotClaimKey(profile.domain);
    const marketLanguage = resolveMarketLanguage(claimKey, input.marketLanguage, profile.language);
    const domainClaim = await prisma.visibilitySnapshotClaim.findUnique({
      where: { domain: claimKey },
    });
    if (domainClaim !== null) throw new SnapshotDomainUsedError(domainClaim.claimedAt);
    const accountClaim = await prisma.visibilitySnapshotAccountClaim.findUnique({
      where: { accountId },
    });
    if (accountClaim !== null) throw snapshotUsedError();
    if (!hasBusinessFacts(profile)) {
      throw new ApiError(
        422,
        'PROFILE_INCOMPLETE',
        'add the industry, services or a description to the site profile first',
      );
    }
    if (!deps.schedulerOn || deps.ipSecret === null) throw pausedError();
    const row = await claimAndQueueSnapshot(
      prisma,
      {
        accountId,
        claimKey,
        ipHash: snapshotIpHash(deps.ipSecret, ip),
        envelope: captureEnvelope(
          profile,
          marketLanguage,
          input.consent,
          storedCompetitors(profile, logger),
        ),
        now: deps.now(),
        limits: {
          dailyLimit: env.snapshotDailyLimit,
          boundMicroUsd: snapshotBoundMicroUsd(env.models),
          snapshotDailyCapMicroUsd: env.snapshotDailyCapMicroUsd,
          serviceDailyCapMicroUsd: env.dailyCapMicroUsd,
        },
      },
      deps.hooks,
    );
    return viewOf(row);
  }

  /** The caller's own snapshot only: a foreign or unknown id is the same 404. */
  async function view(accountId: string, id: string): Promise<SnapshotView> {
    const row = await prisma.visibilitySnapshot.findFirst({
      where: { id, accountId, expiresAt: { gt: deps.now() } },
    });
    if (row === null) throw notFound('snapshot not found');
    return viewOf(row);
  }

  async function state(accountId: string): Promise<SnapshotState> {
    const [account, row] = await Promise.all([
      prisma.account.findUnique({ where: { id: accountId }, select: { emailVerifiedAt: true } }),
      prisma.visibilitySnapshot.findFirst({
        where: { accountId, expiresAt: { gt: deps.now() } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    const snapshot = row === null ? null : await viewOf(row);
    // Read last: showing a snapshot whose job died may have just released the claim.
    const claim = await prisma.visibilitySnapshotAccountClaim.findUnique({ where: { accountId } });
    return {
      emailVerified: account !== null && account.emailVerifiedAt !== null,
      accountClaimed: claim !== null,
      snapshot,
    };
  }

  return { create, view, state };
}
