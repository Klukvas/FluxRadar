// The request limit a monthly grant scan really ran with, written down when its attempt ends.
//
// The limit is the smaller of the plan's, the grant's and the operator's
// (`MONITORING_SCAN_AI_REQUEST_LIMIT`), so a report that works it out later, with whatever the
// operator's setting is by then, can print a number the scan never had. The worker records it on
// the scan's module rows beside the stop marker (`grantStop`), and both PDFs and the reports list
// print that. A scan from before this was recorded has no key, and the readers fall back to the
// limit computed today. The printed number is about assistant requests, so only an attempt that
// used the request quota (AI SEO / GEO or UX/Conversion, run-attempt.ts) writes it.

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

export interface GrantAttemptLimit {
  /** `MONITORING_SCAN_AI_REQUEST_LIMIT` as this attempt had it; null when the operator set none. */
  readonly operatorAiRequestLimit: number | null;
  /** `ScanAttemptFacts.targetsGeo`: the assistant questions, AI SEO / GEO, are part of this run. */
  readonly targetsGeo: boolean;
  /** `ScanAttemptFacts.targetsUx`: UX/Conversion, which draws on the same quota, is part of it. */
  readonly targetsUx: boolean;
}

/**
 * Writes the limit this attempt ran with on every module row of a grant scan. A scan that is not
 * a grant scan, or whose grant is gone, records nothing.
 *
 * An attempt that targets AI SEO / GEO replaces the earlier value, raised or lowered, because that
 * is the ceiling its questions were asked under. One that targets UX/Conversion without it only
 * raises the value: the GEO answers it keeps were asked under the earlier ceiling, so a lower one
 * would not be true of them. One that targets neither records nothing. The rows are written in one
 * transaction, so a failure leaves all of them as they were.
 */
export async function recordGrantRequestLimit(
  prisma: PrismaClient,
  scan: Pick<Scan, 'id' | 'plan' | 'monitoringGrantKey'>,
  attempt: GrantAttemptLimit,
): Promise<void> {
  if (scan.monitoringGrantKey === null || !(attempt.targetsGeo || attempt.targetsUx)) return;
  const grant = await prisma.monthlyScanGrant.findUnique({
    where: { id: scan.monitoringGrantKey },
    select: { aiRequestLimit: true },
  });
  if (grant === null) return;
  if (!isGrantScanPlan(scan.plan)) return;
  const appliedNow = grantRequestLimit(
    TARIFFS[scan.plan].aiRequestLimit,
    grant.aiRequestLimit,
    attempt.operatorAiRequestLimit,
  );
  // Read outside the transaction: once the attempt has ended nothing else writes these rows'
  // `metadataJson`, so what is read here cannot change before the writes below.
  const rows = await prisma.scanModule.findMany({
    where: { scanId: scan.id },
    select: { id: true, metadataJson: true },
  });
  const earlier = recordedGrantRequestLimit(rows.map((row) => row.metadataJson)) ?? appliedNow;
  const limit = attempt.targetsGeo ? appliedNow : Math.max(earlier, appliedNow);
  await prisma.$transaction(
    rows.map((row) =>
      prisma.scanModule.update({
        where: { id: row.id },
        data: { metadataJson: withGrantRequestLimit(row.metadataJson, limit) },
      }),
    ),
  );
}
