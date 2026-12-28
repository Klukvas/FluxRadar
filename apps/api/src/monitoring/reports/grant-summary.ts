// A month's grant scan as the reports list and the monthly PDF state it (interface B facts).
//
// A grant scan is finished when its scan is terminal with a report that is ready, never by
// `grant.status`. A Completed scan is `finished`, a Partial one `partial`, and one that Failed or
// was Cancelled is `failed`: it could not read the site, so it has no issue counts to report. A
// void month's cancelled scan is the refund's doing, not a failed read, so it lists as `none`.
// Only a stop on the customer's money is named ("monthly cost limit reached");
// a pause or the cost safeguard's hold reads as a Partial with no reason, and that copy never
// promises a retry (D-C71). The request limit is the one the scan ran with: the worker records it
// on the scan's module rows when an attempt ends (grant-request-limit-record.ts); a scan from before
// that falls back to the plan's limit, lowered by the grant's own and by the operator's (D-C67),
// through 8a's helper.
//
// Only counts and rule ids are read (the PDF titles them from the rule catalogue); no excerpt,
// recommendation or other engine-written text.

import type { MonthlyScanGrant, Prisma, PrismaClient } from '@prisma/client';
import {
  TARIFFS,
  type GrantScanReportStatus,
  type GrantScanReportView,
} from '@fluxradar/contracts';

import { isReportSnapshotReady } from '../../scans/report-readiness.ts';
import {
  grantRequestLimit,
  isGrantScanPlan,
  readGrantStop,
} from '../monthly/grant-capabilities.ts';
import { recordedGrantRequestLimit } from '../monthly/grant-request-limit-record.ts';

type Db = PrismaClient | Prisma.TransactionClient;

/** The most issue titles the PDF lists. */
export const GRANT_ISSUE_TITLES_SHOWN = 10;
export const ISSUE_SEVERITIES = ['Critical', 'High', 'Medium', 'Low'] as const;

export interface GrantScanFacts extends GrantScanReportView {
  readonly finishedAt: Date | null;
}

export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number];

export interface GrantScanIssueRules {
  readonly bySeverity: Readonly<Record<IssueSeverity, number>>;
  readonly total: number;
  /** Distinct rule ids, most severe first, at most 10. */
  readonly topRuleIds: readonly string[];
}

/** The request limit a grant scan of this plan ran with; null for a plan that is not a grant plan. */
export function grantScanRequestLimit(
  plan: string,
  grantAiRequestLimit: number,
  operatorAiRequestLimit: number | null,
): number | null {
  if (!isGrantScanPlan(plan)) return null;
  return grantRequestLimit(
    TARIFFS[plan].aiRequestLimit,
    grantAiRequestLimit,
    operatorAiRequestLimit,
  );
}

/** The report status of a scan: its terminal status once its report is ready. */
function reportStatusOf(scanStatus: string, isReady: boolean): GrantScanReportStatus {
  if (!isReady) return 'running';
  if (scanStatus === 'Completed') return 'finished';
  if (scanStatus === 'Partial') return 'partial';
  return 'failed';
}

/** Whether the PDF may load and print the scan's issue counts: only a Completed or Partial read. */
export function hasIssueCounts(status: GrantScanReportStatus): boolean {
  return status === 'finished' || status === 'partial';
}

function noScan(plan: GrantScanFacts['plan'], requestLimit: number | null): GrantScanFacts {
  return {
    status: 'none',
    plan,
    scanId: null,
    reportPath: null,
    partialReason: null,
    requestLimit,
    finishedAt: null,
  };
}

/**
 * A grant that made its scan (`scan-created`, `completed`) and now points at none lost it: the
 * scan row was deleted and the grant's link was cleared with it. Such a month's scan "is no longer
 * kept"; a grant that never made one ("granted") or was refunded ("void") has "no scan".
 */
function isScanDeleted(grant: MonthlyScanGrant): boolean {
  return grant.status === 'scan-created' || grant.status === 'completed';
}

/** What the list and the PDF say about a month's grant scan. */
export async function grantScanFacts(
  db: Db,
  grant: MonthlyScanGrant,
  operatorAiRequestLimit: number | null,
): Promise<GrantScanFacts> {
  const scan =
    grant.scanId === null
      ? null
      : await db.scan.findFirst({
          where: { id: grant.scanId, accountId: grant.accountId },
          select: {
            id: true,
            status: true,
            completedAt: true,
            job: { select: { status: true } },
            modules: { select: { metadataJson: true } },
          },
        });
  const plan = isGrantScanPlan(grant.plan) ? grant.plan : null;
  // The limit the scan ran with when it recorded one; older scans get today's computed limit.
  const requestLimit =
    recordedGrantRequestLimit(scan?.modules.map((module) => module.metadataJson) ?? []) ??
    grantScanRequestLimit(grant.plan, grant.aiRequestLimit, operatorAiRequestLimit);
  const isVoid = grant.status === 'void';
  if (scan === null && isScanDeleted(grant))
    return { ...noScan(plan, requestLimit), status: 'removed' };
  if (scan === null || (isVoid && scan.status === 'Cancelled')) return noScan(plan, requestLimit);
  const ready = isReportSnapshotReady(scan, scan.job);
  const status = reportStatusOf(scan.status, ready);
  return {
    status,
    plan,
    scanId: scan.id,
    // A void month's scan report is refused (D-C6), so there is nothing to link to.
    reportPath: isVoid ? null : `/scans/${scan.id}`,
    partialReason:
      status === 'partial'
        ? readGrantStop(scan.modules.map((module) => module.metadataJson))
        : null,
    requestLimit,
    finishedAt: hasIssueCounts(status) ? scan.completedAt : null,
  };
}

/** Issue counts by severity and the most severe rules of a finished grant scan. */
export async function grantScanIssueRules(db: Db, scanId: string): Promise<GrantScanIssueRules> {
  const [bySeverity, byRule] = await Promise.all([
    db.issue.groupBy({ by: ['severity'], where: { scanId }, _count: { _all: true } }),
    db.issue.groupBy({
      by: ['ruleId'],
      where: { scanId },
      _min: { severityRank: true },
      orderBy: [{ _min: { severityRank: 'asc' } }, { ruleId: 'asc' }],
      take: GRANT_ISSUE_TITLES_SHOWN,
    }),
  ]);
  const counted = new Map(bySeverity.map((row) => [row.severity, row._count._all]));
  const counts = Object.fromEntries(
    ISSUE_SEVERITIES.map((severity) => [severity, counted.get(severity) ?? 0]),
  ) as Record<IssueSeverity, number>;
  return {
    bySeverity: counts,
    total: bySeverity.reduce((sum, row) => sum + row._count._all, 0),
    topRuleIds: byRule.map((row) => row.ruleId),
  };
}
