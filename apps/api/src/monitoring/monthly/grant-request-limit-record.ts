// The request limit a monthly grant scan really ran with, written down when its attempt ends.
//
// The limit is the smaller of the plan's, the grant's and the operator's
// (`MONITORING_SCAN_AI_REQUEST_LIMIT`), so a report that works it out later, with whatever the
// operator's setting is by then, can print a number the scan never had. The worker records it on
// the scan's module rows beside the stop marker (`grantStop`), and both PDFs and the reports list
// print that. A scan from before this was recorded has no key, and the readers fall back to the
// limit computed today.

import type { PrismaClient, Scan } from '@prisma/client';

import { TARIFFS } from '@fluxradar/contracts';

import { grantRequestLimit, isGrantScanPlan } from './grant-capabilities.ts';

/** The key the limit is stored under in a scan module row's `metadataJson`. */
export const GRANT_REQUEST_LIMIT_METADATA_KEY = 'grantRequestLimit';

function parseObject(metadataJson: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(metadataJson);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** A module row's `metadataJson` with the limit recorded. */
export function withGrantRequestLimit(metadataJson: string, limit: number): string {
  return JSON.stringify({
    ...parseObject(metadataJson),
    [GRANT_REQUEST_LIMIT_METADATA_KEY]: limit,
  });
}

/** The limit a module row carries; null for none, or for anything that is not a positive whole number. */
export function grantRequestLimitOfMetadata(metadataJson: string): number | null {
  const value = parseObject(metadataJson)[GRANT_REQUEST_LIMIT_METADATA_KEY];
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/** The limit the scan recorded: the smallest one its rows carry; null when none was recorded. */
export function recordedGrantRequestLimit(metadataJsons: Iterable<string>): number | null {
  let recorded: number | null = null;
  for (const json of metadataJsons) {
    const limit = grantRequestLimitOfMetadata(json);
    if (limit !== null && (recorded === null || limit < recorded)) recorded = limit;
  }
  return recorded;
}

/**
 * Writes the limit this attempt ran with on every module row of a grant scan. A scan that is not
 * a grant scan, or whose grant is gone, records nothing.
 *
 * A module retry runs the same scan again with whatever the grant and the operator say today.
 * The smaller of the recorded and today's limit is kept. That is a deliberate understatement,
 * chosen so a retry never raises the printed ceiling, even when the retry ran under a higher
 * one. The rows are written in one transaction, so a failure leaves the scan with all of them or none.
 */
export async function recordGrantRequestLimit(
  prisma: PrismaClient,
  scan: Pick<Scan, 'id' | 'plan' | 'monitoringGrantKey'>,
  operatorAiRequestLimit: number | null,
): Promise<void> {
  if (scan.monitoringGrantKey === null) return;
  const grant = await prisma.monthlyScanGrant.findUnique({
    where: { id: scan.monitoringGrantKey },
    select: { aiRequestLimit: true },
  });
  if (grant === null) return;
  if (!isGrantScanPlan(scan.plan)) return;
  const appliedNow = grantRequestLimit(
    TARIFFS[scan.plan].aiRequestLimit,
    grant.aiRequestLimit,
    operatorAiRequestLimit,
  );
  // Read outside the transaction: once the attempt has ended nothing else writes these rows'
  // `metadataJson`, so what is read here cannot change before the writes below.
  const rows = await prisma.scanModule.findMany({
    where: { scanId: scan.id },
    select: { id: true, metadataJson: true },
  });
  const earlier = recordedGrantRequestLimit(rows.map((row) => row.metadataJson));
  // Deliberately the lower of the two: a retry never raises the ceiling a report prints.
  const limit = earlier === null ? appliedNow : Math.min(earlier, appliedNow);
  await prisma.$transaction(
    rows.map((row) =>
      prisma.scanModule.update({
        where: { id: row.id },
        data: { metadataJson: withGrantRequestLimit(row.metadataJson, limit) },
      }),
    ),
  );
}
