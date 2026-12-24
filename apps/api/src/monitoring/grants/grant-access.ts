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
import { currentServiceMonthKey } from '../service-month.ts';

/** The columns of the account's `grant-scans` budget row that say how much it can still spend. */
export interface AccountBudgetRow {
  readonly billingPeriodStart: Date;
  readonly capMicroUsd: bigint;
  readonly committedMicroUsd: bigint;
  readonly boundViolationAt: Date | null;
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

export type GrantDenial = 'void' | 'inactive' | 'wrong-period' | 'budget-spent';

/** Reads outlive everything except a void: the customer paid for the report. */
export function grantReadDenial(grant: GrantAccessInput): 'void' | null {
  return grant.status === 'void' ? 'void' : null;
}

/**
 * What an account budget row can still spend. A row shut by a bound violation has nothing:
 * the same answer as `budgetRemaining` (costs/period-budget-rows.ts), kept in step by a test.
 */
export function accountBudgetLeftMicroUsd(row: AccountBudgetRow): bigint {
  if (row.boundViolationAt !== null) return 0n;
  const left = row.capMicroUsd - row.committedMicroUsd;
  return left > 0n ? left : 0n;
}

/** True when the account's row has less than one more request's worth left (or is blocked). */
export function isAccountBudgetSpent(left: bigint | null): boolean {
  return left !== null && left < BigInt(GRANT_SCAN_REQUEST_BOUND_MICRO_USD);
}

function accountBudgetLeftOfGrant(grant: GrantAccessInput): bigint | null {
  const { billingPeriodStart, subscription } = grant;
  if (billingPeriodStart === undefined || subscription?.budgets === undefined) return null;
  const row = subscription.budgets.find(
    (budget) => budget.billingPeriodStart.getTime() === billingPeriodStart.getTime(),
  );
  return row === undefined ? null : accountBudgetLeftMicroUsd(row);
}

export function grantWorkDenial(grant: GrantAccessInput, now: Date): GrantDenial | null {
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
  // The account's own row can be poorer than the grant: another site's overshoot, or a bound
  // violation that shut it. The ledger refuses every reservation then, whatever the grant holds.
  if (isAccountBudgetSpent(accountBudgetLeftOfGrant(grant))) return 'budget-spent';
  return null;
}
