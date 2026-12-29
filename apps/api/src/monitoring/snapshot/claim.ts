// Taking a free snapshot's claims, and giving them back.
//
// Every limit is counted and both claims are written in one transaction under one
// advisory lock, so parallel requests cannot all pass a count taken before any of
// them wrote. The claims are inserted with ON CONFLICT DO NOTHING: a row somebody
// else wrote first is a 409, never a failed statement.

import { randomUUID } from 'node:crypto';

import type { Prisma, PrismaClient, VisibilitySnapshot } from '@prisma/client';

import { ApiError, conflict } from '../../http/errors.ts';
import { utcTimestamp } from '../db-time.ts';
import { enqueueJob } from '../queue/job-store.ts';
import { nextUtcDayStart, utcDayKey } from '../scheduler/periods.ts';
import { snapshotRegistrableDomain } from './domain-key.ts';
import { OPEN_SNAPSHOT_STATUSES, type SnapshotEnvelope } from './snapshot-record.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

export const SNAPSHOT_KEPT_DAYS = 30;
export const SNAPSHOT_WINDOW_DAYS = 30;
export const SNAPSHOTS_PER_IP = 3;
export const SNAPSHOTS_PER_REGISTRABLE_DOMAIN = 3;

/** The domain already had a snapshot. It carries the date and nothing else (D-C93). */
export class SnapshotDomainUsedError extends Error {
  readonly claimedAt: Date;

  constructor(claimedAt: Date) {
    super('this domain has already had a free snapshot');
    this.name = 'SnapshotDomainUsedError';
    this.claimedAt = claimedAt;
  }
}

export const snapshotUsedError = (): ApiError =>
  conflict('SNAPSHOT_USED', 'your account has already had its free snapshot');

export function snapshotJobKey(snapshotId: string): string {
  return `snapshot:${snapshotId}`;
}

export interface SnapshotSpendLimits {
  readonly dailyLimit: number;
  /** The most one snapshot can cost. */
  readonly boundMicroUsd: number;
  readonly snapshotDailyCapMicroUsd: number;
  readonly serviceDailyCapMicroUsd: number;
}

export interface NewSnapshot {
  readonly accountId: string;
  readonly claimKey: string;
  readonly ipHash: string;
  readonly envelope: SnapshotEnvelope;
  readonly now: Date;
  readonly limits: SnapshotSpendLimits;
}

/** Test seams: the moments at which a competing request can be placed deterministically. */
export interface ClaimHooks {
  readonly beforeTransaction?: () => Promise<void>;
  readonly afterCounts?: () => Promise<void>;
}

type Db = Prisma.TransactionClient;

async function registrableDomainCount(tx: Db, claimKey: string, since: Date): Promise<number> {
  const domain = snapshotRegistrableDomain(claimKey);
  const subdomains = `%.${domain.replace(/[\\%_]/gu, '\\$&')}`;
  const [row] = await tx.$queryRaw<Array<{ count: number }>>`
    SELECT count(*)::int AS "count" FROM "VisibilitySnapshot"
    WHERE "createdAt" > ${utcTimestamp(since)}
      AND ("domain" = ${domain} OR "domain" LIKE ${subdomains} ESCAPE '\\')`;
  return row?.count ?? 0;
}

const dailyLimitError = (now: Date): ApiError =>
  new ApiError(
    503,
    'SNAPSHOT_DAILY_LIMIT',
    'today’s free snapshots are all taken, try again tomorrow',
    Math.max(1, Math.ceil((nextUtcDayStart(now).getTime() - now.getTime()) / 1000)),
  );

/**
 * A queued snapshot has reserved nothing yet, so every unfinished one is priced at its
 * bound against what is left of both days (D-C101). Whenever it was asked for: one
 * queued before midnight and run after it spends today's money.
 */
async function assertMoneyLeft(tx: Db, input: NewSnapshot): Promise<void> {
  const unfinished = await tx.visibilitySnapshot.count({
    where: { status: { in: [...OPEN_SNAPSHOT_STATUSES] } },
  });
  const rows = await tx.serviceBudgetDay.findMany({ where: { day: utcDayKey(input.now) } });
  const { boundMicroUsd, snapshotDailyCapMicroUsd, serviceDailyCapMicroUsd } = input.limits;
  const days = [
    { kind: 'snapshot', cap: snapshotDailyCapMicroUsd },
    { kind: 'all', cap: serviceDailyCapMicroUsd },
  ];
  for (const { kind, cap } of days) {
    const row = rows.find((candidate) => candidate.kind === kind);
    const remaining =
      row === undefined ? cap : Number(row.capMicroUsd) - Number(row.committedMicroUsd);
    if (remaining - unfinished * boundMicroUsd < boundMicroUsd) throw dailyLimitError(input.now);
  }
}

async function assertWithinLimits(tx: Db, input: NewSnapshot): Promise<void> {
  const since = new Date(input.now.getTime() - SNAPSHOT_WINDOW_DAYS * DAY_MS);
  const fromThisAddress = await tx.visibilitySnapshot.count({
    where: { ipHash: input.ipHash, createdAt: { gt: since } },
  });
  if (fromThisAddress >= SNAPSHOTS_PER_IP) {
    throw new ApiError(429, 'SNAPSHOT_IP_LIMIT', 'too many free snapshots from this network');
  }
  if (
    (await registrableDomainCount(tx, input.claimKey, since)) >= SNAPSHOTS_PER_REGISTRABLE_DOMAIN
  ) {
    throw new ApiError(429, 'SNAPSHOT_DOMAIN_LIMIT', 'too many free snapshots for this domain');
  }
  const dayStart = new Date(`${utcDayKey(input.now)}T00:00:00.000Z`);
  const today = await tx.visibilitySnapshot.count({ where: { createdAt: { gte: dayStart } } });
  if (today >= input.limits.dailyLimit) throw dailyLimitError(input.now);
  await assertMoneyLeft(tx, input);
}

async function insertClaims(tx: Db, input: NewSnapshot, snapshotId: string): Promise<void> {
  const { claimKey, accountId, now } = input;
  const domain = await tx.visibilitySnapshotClaim.createMany({
    data: [{ domain: claimKey, snapshotId, claimedAt: now }],
    skipDuplicates: true,
  });
  if (domain.count === 0) {
    const taken = await tx.visibilitySnapshotClaim.findUnique({ where: { domain: claimKey } });
    throw new SnapshotDomainUsedError(taken?.claimedAt ?? now);
  }
  const account = await tx.visibilitySnapshotAccountClaim.createMany({
    data: [{ accountId, claimedAt: now }],
    skipDuplicates: true,
  });
  if (account.count === 0) throw snapshotUsedError();
}

/** Claims, the snapshot and its job, all or nothing. */
export async function claimAndQueueSnapshot(
  prisma: PrismaClient,
  input: NewSnapshot,
  hooks: ClaimHooks = {},
): Promise<VisibilitySnapshot> {
  await hooks.beforeTransaction?.();
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('visibility-snapshot-day'))`;
      await assertWithinLimits(tx, input);
      await hooks.afterCounts?.();
      const id = randomUUID();
      await insertClaims(tx, input, id);
      const snapshot = await tx.visibilitySnapshot.create({
        data: {
          id,
          accountId: input.accountId,
          domain: input.claimKey,
          status: 'queued',
          questionsJson: JSON.stringify(input.envelope),
          ipHash: input.ipHash,
          createdAt: input.now,
          expiresAt: new Date(input.now.getTime() + SNAPSHOT_KEPT_DAYS * DAY_MS),
        },
      });
      await enqueueJob(tx, {
        kind: 'visibility-snapshot',
        dedupKey: snapshotJobKey(id),
        accountId: input.accountId,
        refId: id,
        notBefore: input.now,
      });
      return snapshot;
    },
    // Requests queue on the lock; the default 2 s wait would fail a burst with a 500.
    { maxWait: 10_000, timeout: 20_000 },
  );
}

/** Both claims of a snapshot that cost no answer money (D-C102). */
export async function releaseSnapshotClaims(
  tx: Db,
  snapshot: { readonly id: string; readonly accountId: string; readonly domain: string },
): Promise<void> {
  await tx.visibilitySnapshotClaim.deleteMany({
    where: { domain: snapshot.domain, snapshotId: snapshot.id },
  });
  await tx.visibilitySnapshotAccountClaim.deleteMany({
    where: { accountId: snapshot.accountId },
  });
}
