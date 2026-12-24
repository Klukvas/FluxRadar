// A grant scan's stop is read twice: per module row, and as the scan-wide verdict that
// decides whether a retry is allowed. The two must not disagree for the customer.
//
// The GEO row is written before the UX review runs. If GEO was only paused (the daily cap,
// "retry later") and the UX review then found the grant's money gone, the scan as a whole is
// a budget stop and a retry is refused (409). The GEO row must not keep saying "retry later".

import type { PrismaClient } from '@prisma/client';

import {
  GRANT_BUDGET_STOP_REASON,
  GRANT_PAUSED_REASON,
  withGrantStopMarker,
  type GrantStop,
} from './grant-capabilities.ts';

const GEO_MODULE = 'AI SEO / GEO';

/**
 * Rewrites a GEO row that says "paused, retry later" to the budget wording once the scan as
 * a whole has become a budget stop. A row with any other reason (finished, or failed for a
 * reason that is not a pause) is left alone. True when a row was rewritten.
 */
export async function escalateGeoStopToScanStop(
  prisma: PrismaClient,
  scanId: string,
  geoRowStop: GrantStop | null,
  scanStop: GrantStop | null,
): Promise<boolean> {
  if (geoRowStop !== 'paused' || scanStop !== 'budget') return false;
  const row = await prisma.scanModule.findUnique({
    where: { scanId_module: { scanId, module: GEO_MODULE } },
    select: { statusReason: true, metadataJson: true },
  });
  if (row === null || row.statusReason !== GRANT_PAUSED_REASON) return false;
  const { count } = await prisma.scanModule.updateMany({
    where: { scanId, module: GEO_MODULE, statusReason: GRANT_PAUSED_REASON },
    data: {
      statusReason: GRANT_BUDGET_STOP_REASON,
      metadataJson: withGrantStopMarker(row.metadataJson, 'budget'),
    },
  });
  return count === 1;
}
