// Who may download which month's PDF, and how the list describes each month.
//
// The PDF depends on the tier the month was opened with, never the current one: a month bought on
// Monitor has no PDF after an upgrade, and a month bought on Pro keeps its PDF after a downgrade.
// A month whose grant was voided (refund or dispute) has none (D-C6). A month is offered only once
// it is final (D-C70). Reads are allowed in any access state (D-C46): a paused or ended
// subscription still reads the months it paid for.
//
// Branding: a month with a grant follows the grant's white-label flag, which was frozen with the
// month's terms; a month without one follows the tier it was opened with (Agency). Either way the
// account's branding must be switched on. Pro keeps the plain FluxRadar cover even with branding
// enabled.

import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  MonitoringReportKind,
  MonthlyReportListItem,
  MonthlyReportUnavailableReason,
  SubscriptionTier,
} from '@fluxradar/contracts';

import { isMonthFinal } from '../actions/top-actions.ts';
import { monitoringTiers } from '../config.ts';
import { grantScanFacts } from './grant-summary.ts';
import type { ReportMonth } from './report-months.ts';

type Db = PrismaClient | Prisma.TransactionClient;

function reportKindOf(tier: SubscriptionTier): MonitoringReportKind {
  return monitoringTiers().tiers[tier].report;
}

/** Why the month has no PDF to download now; null when it does. */
export function unavailableReasonOf(
  month: ReportMonth,
  now: Date,
): MonthlyReportUnavailableReason | null {
  if (month.grant?.status === 'void') return 'void';
  if (reportKindOf(month.tier) === 'none') return 'not-in-plan';
  if (!isMonthFinal(month.end, now)) return 'not-final';
  return null;
}

/** The month may carry a brand: its grant is white-label, or without a grant it was opened on Agency. */
export function isWhiteLabelMonth(month: ReportMonth): boolean {
  return month.grant !== null ? month.grant.whiteLabel : month.tier === 'Agency';
}

/** Whether the account has switched its report branding on. */
export async function isBrandingEnabled(db: Db, accountId: string): Promise<boolean> {
  const row = await db.reportBranding.findUnique({
    where: { accountId },
    select: { enabled: true },
  });
  return row?.enabled === true;
}

/** The zone the account reads its dates in (its notification zone); UTC while it has set none. */
export async function displayTimeZoneOf(db: Db, accountId: string): Promise<string> {
  const settings = await db.monitoringSettings.findUnique({
    where: { accountId },
    select: { timezone: true },
  });
  return settings?.timezone ?? 'UTC';
}

/** What the account's current tier includes, for the upsell; 'none' without a live subscription. */
export async function currentReportKind(db: Db, accountId: string): Promise<MonitoringReportKind> {
  const live = await db.subscription.findFirst({
    where: { accountId, accountActiveKey: accountId },
    select: { tier: true },
  });
  const tiers = monitoringTiers().tiers;
  if (live === null || !(live.tier in tiers)) return 'none';
  return reportKindOf(live.tier as SubscriptionTier);
}

export async function listItemOf(
  db: Db,
  month: ReportMonth,
  context: {
    readonly now: Date;
    readonly brandingEnabled: boolean;
    readonly operatorAiRequestLimit: number | null;
  },
): Promise<MonthlyReportListItem> {
  const reason = unavailableReasonOf(month, context.now);
  const facts =
    month.grant === null
      ? null
      : await grantScanFacts(db, month.grant, context.operatorAiRequestLimit);
  return {
    periodKey: month.periodKey,
    from: month.start.toISOString(),
    to: month.end.toISOString(),
    finalAt: month.finalAt.toISOString(),
    available: reason === null,
    unavailableReason: reason,
    branded: context.brandingEnabled && isWhiteLabelMonth(month),
    grantScan:
      facts === null
        ? null
        : {
            status: facts.status,
            plan: facts.plan,
            scanId: facts.scanId,
            reportPath: facts.reportPath,
            partialReason: facts.partialReason,
            requestLimit: facts.requestLimit,
          },
  };
}
