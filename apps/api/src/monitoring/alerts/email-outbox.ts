// The email outbox on `EmailNotification`, for the monitoring kinds only.
//
// A row is written first and sent second, so a crash between the two leaves a row that the
// sweep sends, never a mail nobody can find. Rules that tests pin:
//  - rows are created with `status: 'pending'` explicitly: the column defaults to 'sent', and a row
//    that relied on it would read as delivered;
//  - the claim takes only the two monitoring kinds, so it can never touch the verification or
//    renewal rows that share the table;
//  - a claim is a lease of 2 minutes, taken on one row right before it is sent; a worker that dies
//    leaves a row the next sweep takes over;
//  - at most 5 attempts, with a backoff of 15 minutes doubled each time.

import type { PrismaClient } from '@prisma/client';

export const MONITORING_EMAIL_KINDS = ['monitoring-alert', 'monitoring-digest'] as const;
export type MonitoringEmailKind = (typeof MONITORING_EMAIL_KINDS)[number];

export const EMAIL_MAX_ATTEMPTS = 5;
export const EMAIL_LEASE_MS = 2 * 60 * 1000;
export const EMAIL_RETRY_BASE_MS = 15 * 60 * 1000;
/** The most rows one sweep sends; the next tick takes the rest. */
export const EMAIL_SWEEP_BATCH = 20;
const LAST_ERROR_MAX_LENGTH = 200;

/** Statuses a row can still be sent from: new, or failed with attempts left. */
const SENDABLE_STATUSES = ['pending', 'failed'];

export interface OutboxRow {
  readonly id: string;
  readonly accountId: string;
  readonly eventKey: string;
  readonly kind: MonitoringEmailKind;
  readonly detail: string;
  /** Includes the attempt this claim starts. */
  readonly attemptCount: number;
}

export function alertEventKey(healthRunId: string): string {
  return `monitoring-alert:${healthRunId}`;
}

export function digestEventKey(accountId: string, isoWeek: string): string {
  return `monitoring-digest:${accountId}:${isoWeek}`;
}

/** 15 min, 30, 60, 120 after the 1st, 2nd, 3rd, 4th failed attempt. */
export function retryDelayMs(failedAttempts: number): number {
  return EMAIL_RETRY_BASE_MS * 2 ** Math.max(0, failedAttempts - 1);
}

export interface NewOutboxRow {
  readonly accountId: string;
  readonly eventKey: string;
  readonly kind: MonitoringEmailKind;
  /** The health run id of an alert email, the ISO week of a digest. */
  readonly detail: string;
}

/**
 * Writes the rows that do not exist yet and says how many were new. A row that exists, in any
 * state, is left alone: this is what makes one email per run and one digest per week hold under
 * concurrent callers.
 */
export async function enqueueOutboxRows(
  prisma: PrismaClient,
  rows: readonly NewOutboxRow[],
  now: Date,
): Promise<number> {
  if (rows.length === 0) return 0;
  const { count } = await prisma.emailNotification.createMany({
    data: rows.map((row) => ({
      accountId: row.accountId,
      eventKey: row.eventKey,
      kind: row.kind,
      detail: row.detail,
      status: 'pending',
      attemptCount: 0,
      nextAttemptAt: now,
    })),
    skipDuplicates: true,
  });
  return count;
}

type Candidate = {
  id: string;
  accountId: string;
  eventKey: string;
  kind: string;
  detail: string;
  attemptCount: number;
};

function isMonitoringKind(kind: string): kind is MonitoringEmailKind {
  return (MONITORING_EMAIL_KINDS as readonly string[]).includes(kind);
}

/** Takes the row for this caller with a compare-and-swap on its attempt count; null if lost. */
async function claim(
  prisma: PrismaClient,
  candidate: Candidate,
  now: Date,
): Promise<OutboxRow | null> {
  if (!isMonitoringKind(candidate.kind)) return null;
  const { count } = await prisma.emailNotification.updateMany({
    where: {
      id: candidate.id,
      kind: { in: [...MONITORING_EMAIL_KINDS] },
      status: { in: SENDABLE_STATUSES },
      attemptCount: candidate.attemptCount,
      nextAttemptAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    },
    data: {
      leaseUntil: new Date(now.getTime() + EMAIL_LEASE_MS),
      attemptCount: { increment: 1 },
    },
  });
  if (count === 0) return null;
  return {
    id: candidate.id,
    accountId: candidate.accountId,
    eventKey: candidate.eventKey,
    kind: candidate.kind,
    detail: candidate.detail,
    attemptCount: candidate.attemptCount + 1,
  };
}

/** Rows that ran out of attempts while a lease was held (a crash on the last one) end as failed. */
export async function closeExhaustedRows(prisma: PrismaClient, now: Date): Promise<void> {
  await prisma.emailNotification.updateMany({
    where: {
      kind: { in: [...MONITORING_EMAIL_KINDS] },
      status: 'pending',
      attemptCount: { gte: EMAIL_MAX_ATTEMPTS },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    },
    data: { status: 'failed', lastError: 'attempts-exhausted', leaseUntil: null },
  });
}

/** A lost compare-and-swap means another worker took that row; the next one is looked up anew. */
const CLAIM_RACE_RETRIES = 5;

/**
 * Claims the first due row of the monitoring kinds, or null when none is due. A caller claims one
 * row right before it sends it, never a batch up front: the lease is 2 minutes, and a row that
 * waited in a batch behind a slow send would be sent after another worker could already have
 * taken it over.
 */
export async function claimNextDueRow(prisma: PrismaClient, now: Date): Promise<OutboxRow | null> {
  for (let race = 0; race < CLAIM_RACE_RETRIES; race += 1) {
    const candidate = await prisma.emailNotification.findFirst({
      where: {
        kind: { in: [...MONITORING_EMAIL_KINDS] },
        status: { in: SENDABLE_STATUSES },
        attemptCount: { lt: EMAIL_MAX_ATTEMPTS },
        nextAttemptAt: { lte: now },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
      },
      orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        accountId: true,
        eventKey: true,
        kind: true,
        detail: true,
        attemptCount: true,
      },
    });
    if (candidate === null) return null;
    const row = await claim(prisma, candidate, now);
    if (row !== null) return row;
  }
  return null;
}

/** Claims one named row if it is due and free: the fast path of a row it has just written. */
export async function claimRow(
  prisma: PrismaClient,
  eventKey: string,
  now: Date,
): Promise<OutboxRow | null> {
  const candidate = await prisma.emailNotification.findUnique({
    where: { eventKey },
    select: {
      id: true,
      accountId: true,
      eventKey: true,
      kind: true,
      detail: true,
      attemptCount: true,
    },
  });
  return candidate === null ? null : claim(prisma, candidate, now);
}

export async function markSent(
  prisma: PrismaClient,
  row: OutboxRow,
  now: Date,
  /** Why this sent row needs a note, e.g. the provider already held the send under this key. */
  note: string | null = null,
): Promise<void> {
  await prisma.emailNotification.update({
    where: { id: row.id },
    data: { status: 'sent', sentAt: now, leaseUntil: null, lastError: note },
  });
}

/** Not delivered, and not to be: the customer opted out, or nothing is left to say. */
export async function markSkipped(
  prisma: PrismaClient,
  row: OutboxRow,
  reason: string,
): Promise<void> {
  await prisma.emailNotification.update({
    where: { id: row.id },
    data: {
      status: 'skipped',
      leaseUntil: null,
      lastError: reason.slice(0, LAST_ERROR_MAX_LENGTH),
    },
  });
}

/** Recorded as failed with the reason, and tried again later while attempts are left. */
export async function markFailed(
  prisma: PrismaClient,
  row: OutboxRow,
  reason: string,
  now: Date,
): Promise<void> {
  await prisma.emailNotification.update({
    where: { id: row.id },
    data: {
      status: 'failed',
      lastError: reason.slice(0, LAST_ERROR_MAX_LENGTH),
      leaseUntil: null,
      nextAttemptAt: new Date(now.getTime() + retryDelayMs(row.attemptCount)),
    },
  });
}
