// A grant scan's stop is read twice: per module row, and as the scan-wide verdict that
// decides whether a retry is allowed. The two must not disagree for the customer.
//
// A module row is worded when it is written, by what that stage saw. Two things can make the
// scan's stop worse than a row's: a later stage (the UX review finds the grant's money gone
// after GEO was only paused), and the state the grant is left in when the attempt ends (the
// day cap paused the call, but the grant has less than one request left, so a retry would be
// refused). In both cases the row must not keep saying "retry later".

import type { PrismaClient } from '@prisma/client';

import { PAID_ACCESS_INCLUDE } from '../../billing/report-access.ts';
import { grantWorkDenial } from '../grants/grant-access.ts';
import {
  grantStopOfMetadata,
  grantStopReason,
  isWorseGrantStop,
  withGrantStopMarker,
  type GrantStop,
} from './grant-capabilities.ts';

const STOP_MODULES = ['AI SEO / GEO', 'UX/Conversion'];

/**
 * Rewrites the stop wording of the stages that carry a stop, from `fromStop` to the worse
 * `toStop`. A row is touched only where it still says the old thing: its reason when the reason
 * is the old stop's words, its marker when the marker is the old stop. A row that finished or
 * failed for another reason keeps its own reason. True when any row was rewritten.
 */
export async function escalateGrantStopWording(
  prisma: PrismaClient,
  scanId: string,
  fromStop: GrantStop | null,
  toStop: GrantStop | null,
): Promise<boolean> {
  if (fromStop === null || toStop === null || !isWorseGrantStop(toStop, fromStop)) return false;
  const rows = await prisma.scanModule.findMany({
    where: { scanId, module: { in: STOP_MODULES } },
    select: { module: true, statusReason: true, metadataJson: true },
  });
  let rewritten = false;
  for (const row of rows) {
    const saysOldReason = row.statusReason === grantStopReason(fromStop);
    const hasOldMarker = grantStopOfMetadata(row.metadataJson) === fromStop;
    if (!saysOldReason && !hasOldMarker) continue;
    await prisma.scanModule.update({
      where: { scanId_module: { scanId, module: row.module } },
      data: {
        ...(saysOldReason ? { statusReason: grantStopReason(toStop) } : {}),
        ...(hasOldMarker ? { metadataJson: withGrantStopMarker(row.metadataJson, toStop) } : {}),
      },
    });
    rewritten = true;
  }
  return rewritten;
}

/**
 * At the end of an attempt: a scan that was only paused (or held by the safeguard) but whose
 * grant would now refuse a retry is worded by the refusal it will meet, so the row and the
 * retry's answer agree. Returns the scan's stop after that.
 */
export async function escalateStopToRetryRefusal(
  prisma: PrismaClient,
  scanId: string,
  stop: GrantStop | null,
  now: Date,
): Promise<GrantStop | null> {
  if (stop === null || stop === 'budget') return stop;
  const scan = await prisma.scan.findUnique({
    where: { id: scanId },
    include: PAID_ACCESS_INCLUDE,
  });
  const grant = scan?.monthlyScanGrant ?? null;
  const denial = grant === null ? null : grantWorkDenial(grant, now);
  const refusal: GrantStop | null =
    denial === 'budget-spent' ? 'budget' : denial === 'account-blocked' ? 'safeguard' : null;
  if (refusal === null || !isWorseGrantStop(refusal, stop)) return stop;
  await escalateGrantStopWording(prisma, scanId, stop, refusal);
  return refusal;
}
