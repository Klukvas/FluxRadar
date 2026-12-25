// The 10 FAQ drafts of a site per service month, as slot markers (D-C69 (a)).
//
// A slot is a marker row `draft-slot:<accountId>:<domain>:<serviceMonth>:<n>` (n = 1...10),
// claimed before the call. The key carries the site's frozen domain rather than its id, so
// removing a site and adding the same address again does not hand out ten new drafts. The
// markers follow the marker pattern of `grant-slot` and `gen-site` (`status = 'done'`,
// `finishedAt = null`, no site link), so the retention sweep of finished jobs never frees one
// and only the account's deletion takes them away. The unique key is the arbiter: of any number
// of concurrent claims, at most ten succeed.

import type { Prisma, PrismaClient } from '@prisma/client';

export const DRAFT_SLOT_JOB_KIND = 'draft-slot';
export const FAQ_DRAFTS_PER_SERVICE_MONTH = 10;

type Db = PrismaClient | Prisma.TransactionClient;

export interface DraftSlotScope {
  readonly accountId: string;
  /** The site's frozen domain (`MonitoredSite.domain`). */
  readonly domain: string;
  /** The service month key, `sm-YYYY-MM-DD`. */
  readonly serviceMonth: string;
}

export function draftSlotPrefix(scope: DraftSlotScope): string {
  return `${DRAFT_SLOT_JOB_KIND}:${scope.accountId}:${scope.domain}:${scope.serviceMonth}:`;
}

export function draftSlotKey(scope: DraftSlotScope, slot: number): string {
  return `${draftSlotPrefix(scope)}${String(slot)}`;
}

/** The slot key claimed, or null when all ten of the month are taken. */
export async function claimDraftSlot(
  prisma: PrismaClient,
  scope: DraftSlotScope & { readonly siteId: string; readonly now: Date },
): Promise<string | null> {
  for (let slot = 1; slot <= FAQ_DRAFTS_PER_SERVICE_MONTH; slot += 1) {
    const dedupKey = draftSlotKey(scope, slot);
    const { count } = await prisma.monitoringJob.createMany({
      data: [
        {
          kind: DRAFT_SLOT_JOB_KIND,
          dedupKey,
          accountId: scope.accountId,
          status: 'done',
          statusReason: 'marker',
          payloadJson: JSON.stringify({ siteId: scope.siteId }),
          notBefore: scope.now,
        },
      ],
      skipDuplicates: true,
    });
    if (count === 1) return dedupKey;
  }
  return null;
}

/**
 * Gives a slot back. Only for a call the spend guard proved was not billed: nothing was
 * reserved, or the reservation was released before billing.
 */
export async function releaseDraftSlot(prisma: PrismaClient, slotKey: string): Promise<void> {
  await prisma.monitoringJob.deleteMany({
    where: { kind: DRAFT_SLOT_JOB_KIND, dedupKey: slotKey },
  });
}

export function usedDraftSlots(db: Db, scope: DraftSlotScope): Promise<number> {
  return db.monitoringJob.count({
    where: { kind: DRAFT_SLOT_JOB_KIND, dedupKey: { startsWith: draftSlotPrefix(scope) } },
  });
}
