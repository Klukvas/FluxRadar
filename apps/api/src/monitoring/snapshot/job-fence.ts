// A worker may write a snapshot only while its claim on the job is the current one. A
// lease that ran out is requeued or failed, and the worker that held it may not know yet.

import type { Prisma } from '@prisma/client';

import { utcTimestamp } from '../db-time.ts';
import type { ClaimedJob } from '../queue/job-store.ts';

export type JobClaim = Pick<ClaimedJob, 'id' | 'claimedAt'>;

/**
 * Whether the claim still holds; the share lock keeps it so until the transaction ends,
 * because a recovery has to wait for it. Lock order: the job row, then the snapshot row.
 */
export async function holdsJobClaim(
  tx: Prisma.TransactionClient,
  claim: JobClaim,
): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM "MonitoringJob"
    WHERE "id" = ${claim.id} AND "status" = 'claimed'
      AND "claimedAt" = ${utcTimestamp(claim.claimedAt)}
    FOR SHARE`;
  return rows.length === 1;
}
