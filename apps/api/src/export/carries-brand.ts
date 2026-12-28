// Whose brand a scan's report carries. One decision for both printed forms: the server PDF
// (`pdf-routes.ts`) applies it directly, and the scan dashboard sends it to the web print page,
// so a browser print and a download of one scan never disagree.

import type { PrismaClient } from '@prisma/client';
import { planSupports } from '@fluxradar/contracts';

import { isGrantScan } from '../billing/report-access.ts';

/**
 * Whether the report may carry the customer's brand (their branding settings decide whether it
 * does). A one-time scan follows its plan; a monthly grant scan follows its grant (Agency only),
 * because a Complete plan is also what a Pro subscription's grant runs on, and Pro stays on the
 * FluxRadar cover (R2, D-C6).
 */
export async function carriesBrand(
  prisma: PrismaClient,
  scan: { readonly plan: string; readonly monitoringGrantKey: string | null } & Parameters<
    typeof isGrantScan
  >[0],
): Promise<boolean> {
  if (!isGrantScan(scan)) return planSupports(scan.plan, 'whiteLabel');
  if (scan.monitoringGrantKey === null) return false;
  const grant = await prisma.monthlyScanGrant.findUnique({
    where: { id: scan.monitoringGrantKey },
    select: { whiteLabel: true },
  });
  return grant?.whiteLabel === true;
}
