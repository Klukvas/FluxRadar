// Who may still read a paid report.
//
// A full refund or a chargeback suspends the entitlement, and the reason is
// written where the suspension is written (creem/refund-events.ts): "a
// buyer whose money was returned must not keep the report the money paid for".
// Until this module existed, only two places asked — the worker
// (orchestrator/worker.ts) and the module retry — so a suspension stopped future
// work and revoked nothing a customer could already see: the scan, its
// dashboard, its issues and its export all served the paid report exactly as
// before. This is the one rule those read paths now share.
//
// EXPIRY IS NOT SUSPENSION, and it deliberately does not revoke a read.
// `ENTITLEMENT_DAYS` (30) bounds what may still be BOUGHT with the purchase —
// "after expiry no new scans/retries are queued, a Running scan may finish"
// (packages/contracts/src/tariffs.ts) — so a report that was paid for and
// delivered stays readable afterwards. The retry route asks the stricter
// question, and says so by asking for `now`.

import { conflict, forbidden } from '../http/errors.ts';
import {
  grantReadDenial,
  grantWorkDenial,
  type GrantAccessInput,
} from '../monitoring/grants/grant-access.ts';
import { PURCHASE_STATUSES } from './constants.ts';

/**
 * The Prisma `include` every one of these checks needs, and nothing more: the
 * purchase's billing status and the entitlement's two fields. Selecting instead
 * of loading the rows whole keeps a report read from carrying payment details it
 * has no business seeing.
 */
export const PAID_ACCESS_INCLUDE = {
  purchase: {
    select: {
      status: true,
      entitlement: { select: { suspended: true, expiresAt: true } },
    },
  },
  // A scan with no purchase is either an internal free scan or a monthly grant
  // scan of the monitoring subscription; the grant is what tells them apart, so
  // it is loaded with the scan rather than looked up by whoever remembers to.
  monthlyScanGrant: {
    select: {
      status: true,
      periodKey: true,
      billingPeriodStart: true,
      budgetMicroUsd: true,
      committedMicroUsd: true,
      subscription: {
        select: {
          status: true,
          tier: true,
          billingPeriod: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          pastDueSince: true,
          siteLimit: true,
          questionLimit: true,
          // The account's grant-scan row of this period decides whether a retry can spend
          // at all (a bound violation shuts it). Newest first, so the few that matter are read.
          budgets: {
            where: { kind: 'grant-scans' },
            orderBy: { billingPeriodStart: 'desc' },
            take: 3,
            select: {
              billingPeriodStart: true,
              capMicroUsd: true,
              committedMicroUsd: true,
              boundViolationAt: true,
            },
          },
        },
      },
    },
  },
} as const;

export interface PaidAccessEntitlement {
  readonly suspended: boolean;
  readonly expiresAt: Date;
}

export interface PaidAccessPurchase {
  readonly status: string;
  readonly entitlement: PaidAccessEntitlement | null;
}

/** A scan loaded with {@link PAID_ACCESS_INCLUDE}. */
export interface PaidAccessScan {
  readonly purchaseId: string | null;
  readonly purchase: PaidAccessPurchase | null;
  /** Present on scans loaded with the include; null for every scan that has no grant. */
  readonly monthlyScanGrant?: GrantAccessInput | null;
  /**
   * The marker of a monitoring grant scan (Scan.monitoringGrantKey). Required, so
   * a query that forgets to select it fails to compile instead of failing open.
   */
  readonly monitoringGrantKey: string | null;
}

/** Whether the monitoring subscription, not a purchase, is what pays for this scan. */
export function isGrantScan(
  scan: Pick<PaidAccessScan, 'monitoringGrantKey' | 'monthlyScanGrant'>,
): boolean {
  return scan.monitoringGrantKey !== null || (scan.monthlyScanGrant ?? null) !== null;
}

/** Why paid access is gone, or null when it is intact. */
export type PaidAccessDenial =
  | 'refunded'
  | 'suspended'
  | 'missing'
  | 'expired'
  /** A monthly grant scan whose grant was voided (full refund or dispute). */
  | 'grant-void'
  /** A monthly grant scan that may not do more work: wrong month, no access, no budget. */
  | 'grant-inactive'
  /** A monthly grant scan whose account budget our cost safeguard holds for review. */
  | 'grant-paused';

/**
 * The single decision. `null` means the scan may be read.
 *
 * A Free scan has no purchase, so there is nothing to revoke and nothing to
 * check — the one-time Free check must keep working after any billing event on
 * an unrelated purchase.
 *
 * Everything else fails CLOSED: a paid scan whose purchase row cannot be seen is
 * denied rather than served, because the only ways to get here are a purchase
 * that was deleted and a caller that forgot the include.
 *
 * Pass `now` to also apply the entitlement window; leave it out for reads, which
 * outlive it (see the note at the top of this file).
 */
export function paidAccessDenial(
  scan: PaidAccessScan,
  options: { readonly now?: Date } = {},
): PaidAccessDenial | null {
  if (scan.purchaseId === null) {
    return grantDenial(scan.monthlyScanGrant ?? null, scan.monitoringGrantKey, options.now);
  }
  const purchase = scan.purchase;
  if (purchase === null || purchase === undefined) return 'missing';
  if (purchase.status !== PURCHASE_STATUSES.paid) return 'refunded';
  const entitlement = purchase.entitlement;
  if (entitlement === null) return 'missing';
  if (entitlement.suspended) return 'suspended';
  if (options.now !== undefined && entitlement.expiresAt.getTime() <= options.now.getTime()) {
    return 'expired';
  }
  return null;
}

/**
 * A scan with no purchase is free unless a monitoring grant owns it, in which
 * case the grant decides (see monitoring/grants/grant-access.ts). A scan that
 * carries the grant marker but has no grant row is not free: it is treated as a
 * voided grant, because "the row is missing" must never read as "nothing to pay".
 */
function grantDenial(
  grant: GrantAccessInput | null,
  markerKey: string | null,
  now: Date | undefined,
): PaidAccessDenial | null {
  if (grant === null) return markerKey === null ? null : 'grant-void';
  if (now === undefined) return grantReadDenial(grant) === null ? null : 'grant-void';
  const denial = grantWorkDenial(grant, now);
  if (denial === null) return null;
  if (denial === 'void') return 'grant-void';
  return denial === 'account-blocked' ? 'grant-paused' : 'grant-inactive';
}

export function isPaidAccessActive(scan: PaidAccessScan): boolean {
  return paidAccessDenial(scan) === null;
}

/**
 * The guard for every read of paid report data: the scan itself, its dashboard,
 * its issues and evidence, and its export.
 *
 * 403 and not 404: the account does own this scan, and pretending it never
 * existed would leave a customer who was refunded staring at a workspace that
 * lost a scan. The list still shows the row — without its report payload — so
 * the message and the list say the same thing.
 */
export function assertPaidReportAccess(scan: PaidAccessScan): void {
  if (paidAccessDenial(scan) === null) return;
  throw forbidden(
    'ENTITLEMENT_SUSPENDED',
    'this report is no longer available: the payment for it was refunded or reversed',
  );
}

/**
 * The stricter guard, for buying more work with a purchase rather than reading
 * what it already produced: the module retry and the process trigger. Expiry
 * counts here, and the code stays `ENTITLEMENT_INACTIVE` (D-194).
 */
export function assertPaidWorkAllowed(scan: PaidAccessScan, now: Date): void {
  const denial = paidAccessDenial(scan, { now });
  if (denial === null) return;
  // A grant scan that may not do more work is a conflict with the state of the
  // subscription, not a missing right. A past month or a spent budget is never reopened for
  // this grant (the next service month brings a new scan); a hold by the cost safeguard is
  // the one refusal that lifts within the month, so it has its own code.
  if (denial === 'grant-paused') {
    throw conflict(
      'MONITORING_GRANT_PAUSED',
      'this monthly scan is paused by our cost safeguard while we review it; it can run again this month once the review is done',
    );
  }
  if (denial === 'grant-inactive') {
    throw conflict(
      'MONITORING_GRANT_UNAVAILABLE',
      'this monthly scan cannot be run again: its service month is over, its budget is spent or the subscription is not active',
    );
  }
  throw forbidden(
    'ENTITLEMENT_INACTIVE',
    'this scan is unavailable after entitlement expiry or suspension',
  );
}
