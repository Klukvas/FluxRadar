// Who may read, retry or run a monthly grant scan.
//
// A grant scan is an ordinary scan with no purchase behind it, so the rule that
// "no purchase means a free scan, nothing to revoke" must not apply to it: it is
// paid for by the subscription, and the subscription decides.
//
// - READING a delivered report is denied only when the grant was voided (a full
//   refund or a dispute of the period it belongs to).
// - DOING MORE WORK - the worker, `/retry`, `/process` - needs all of: an active
//   subscription (not in grace), the grant belonging to the CURRENT service
//   month, and budget left on the grant for one more request. A grant from an
//   earlier month, or one whose budget is spent, can therefore never be used to
//   buy more AI calls.

import type { SubscriptionBillingPeriod } from '@fluxradar/contracts';

import { monitoringAccess, type AccessSubscription } from '../../subscriptions/access.ts';
import { GRANT_SCAN_REQUEST_BOUND_MICRO_USD } from '../monthly/grant-capabilities.ts';
import {
  budgetRowCapLeftMicroUsd,
  isBudgetRowHeld,
  type BudgetRowFigures,
} from '../costs/period-budget-rows.ts';
import { currentServiceMonthKey } from '../service-month.ts';

/** The columns of the account's `grant-scans` budget row that say how much it can still spend. */
export interface AccountBudgetRow extends BudgetRowFigures {
  readonly billingPeriodStart: Date;
}

export interface GrantSubscription extends AccessSubscription {
  readonly billingPeriod: string;
  /**
   * The subscription's `grant-scans` budget rows, newest period first. Loaded with the scan
   * (billing/report-access.ts); when they are absent the account budget is not judged here.
   */
  readonly budgets?: readonly AccountBudgetRow[];
}

/** The columns the decision reads, loaded alongside the scan. */
export interface GrantAccessInput {
  readonly status: string;
  readonly periodKey: string;
  /** The grant's own billing period, which names its row among the account's budgets. */
  readonly billingPeriodStart?: Date;
  readonly budgetMicroUsd: bigint;
  readonly committedMicroUsd: bigint;
  /** Null once the subscription row is gone: the grant can no longer do work. */
  readonly subscription: GrantSubscription | null;
}

/**
 * Why a grant cannot do more work. `account-blocked` is the cost safeguard holding the
 * account's row after a bound violation: nothing is spent or lost, the owner is reviewing it,
 * and the scan can run again once the hold is lifted. `budget-spent` is money that is really
 * short, the grant's own or the account's.
 */
export type GrantDenial = 'void' | 'inactive' | 'wrong-period' | 'budget-spent' | 'account-blocked';

/** Reads outlive everything except a void: the customer paid for the report. */
export function grantReadDenial(grant: GrantAccessInput): 'void' | null {
  return grant.status === 'void' ? 'void' : null;
}

/**
 * True when `left` is less than one more request's worth. Callers pass what the row's cap still
 * holds (a hold does not change that figure), so a row that is only held is not "spent".
 */
export function isAccountBudgetSpent(left: bigint | null): boolean {
  return left !== null && left < BigInt(GRANT_SCAN_REQUEST_BOUND_MICRO_USD);
}

/**
 * What the account's row of the grant's period says about one more request: `spent` when its cap
 * is short (a held row that is also short reads as spent: the money really is missing),
 * `blocked` when the safeguard holds a row that could still pay, null when it can pay or was not
 * loaded (then the account is not judged here). Rows that WERE loaded but hold none for the
 * grant's period read as spent: the ledger refuses a reservation with no open row as `budget`.
 */
function accountRowDenial(grant: GrantAccessInput): 'account-blocked' | 'budget-spent' | null {
  const { billingPeriodStart, subscription } = grant;
  if (billingPeriodStart === undefined || subscription?.budgets === undefined) return null;
  const row = subscription.budgets.find(
    (budget) => budget.billingPeriodStart.getTime() === billingPeriodStart.getTime(),
  );
  if (row === undefined) return 'budget-spent';
  if (isAccountBudgetSpent(budgetRowCapLeftMicroUsd(row))) return 'budget-spent';
  return isBudgetRowHeld(row) ? 'account-blocked' : null;
}

/** What `grantOwnDenial` can answer: everything about the grant itself, nothing about the account's row. */
export type GrantOwnDenial = Exclude<GrantDenial, 'account-blocked'>;

/**
 * The part of the work decision that needs only the grant and its subscription: void, no active
 * access, another service month, the grant's own budget. The monthly handler loads no account
 * budget rows and reads its row itself, so it asks only this and can never be told `account-blocked`.
 */
export function grantOwnDenial(grant: GrantAccessInput, now: Date): GrantOwnDenial | null {
  if (grant.status === 'void') return 'void';
  const subscription = grant.subscription;
  if (subscription === null) return 'inactive';
  // Grace is not enough: a grace period defers monthly work. The window length is
  // irrelevant to this question, so none is passed.
  if (monitoringAccess(subscription, now, { graceDays: 0 }).state !== 'active') return 'inactive';
  const currentKey = currentServiceMonthKey(
    subscription.billingPeriod as SubscriptionBillingPeriod,
    subscription.currentPeriodStart,
    now,
  );
  if (grant.periodKey !== currentKey) return 'wrong-period';
  // "Spent" means "cannot afford one more request": the ledger would refuse the next
  // reservation anyway, and a retry that can only be refused must read as a stop (409)
  // rather than start work that spends nothing and ends Partial again.
  if (grant.budgetMicroUsd - grant.committedMicroUsd < BigInt(GRANT_SCAN_REQUEST_BOUND_MICRO_USD)) {
    return 'budget-spent';
  }
  return null;
}

export function grantWorkDenial(grant: GrantAccessInput, now: Date): GrantDenial | null {
  const own = grantOwnDenial(grant, now);
  if (own !== null) return own;
  // The account's own row can be poorer than the grant: another site's overshoot, or a bound
  // violation that holds it. The ledger refuses every reservation then, whatever the grant holds.
  // A held row is the safeguard's doing, not the customer's money running out, and says so.
  return accountRowDenial(grant);
}
