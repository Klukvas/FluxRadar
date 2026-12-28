// The database SpendLedger: reserve before a paid call, settle to what it cost.
//
// One reservation is ONE transaction across every budget the call draws on, each
// a conditional UPDATE (`committed + x <= cap`). The row lock of the UPDATE is the
// arbiter, so concurrent reservations can never exceed a cap, and a refusal on any
// scope rolls back the ones already taken. Lock order is fixed (snapshot day, day,
// account budget, grant, run) so two reservations cannot deadlock.
//
//   * service day  (ServiceBudgetDay 'all')      MONITORING_DAILY_USD_CAP
//   * snapshot day (ServiceBudgetDay 'snapshot') MONITORING_SNAPSHOT_DAILY_USD_CAP, stops first
//   * account      (MonitoringBudget per kind)   per billing period, per kind
//   * grant        (MonthlyScanGrant)            one scan's own budget
//   * run          (VisibilityRun.costMicroUsd)  the run's own cap (D-C35, below)
//
// The run's cap is computed inside the reserve transaction, after the account lock:
// min((plannedAnswers + extraRequestsCap) x the costliest per-answer bound of the
// run's cadence, the cadence's run bound minus what the account's other runs of the
// same cadence and period have booked). The lock serializes an account's runs, so
// a week's site runs together can never exceed one run bound and one site can never
// take another's share. A run whose plan is not written yet has a cap of 0.
//
// Settlement follows D-C4: the actual cost is booked even when it exceeds the
// reservation, which then blocks the account budget (or the snapshot day) and
// tells the owner once. Releasing is the guard's call and only for errors proven
// to have happened before billing; nothing in this module ever releases on its
// own, so a crashed worker's reservation stays committed at its bound.
//
// The reservation id carries the UTC day it was made on, so a settlement after
// midnight adjusts the day it reserved from. The returned scope is fully
// resolved (subscription, period), so settle needs no lookup that could fail.

import { randomUUID } from 'node:crypto';

import { Prisma, type PrismaClient, type Subscription } from '@prisma/client';
import {
  SpendLimitReachedError,
  type SpendLedger,
  type SpendLimitKind,
  type SpendReservation,
  type SpendReservationRequest,
  type SpendScope,
  type SpendScopeKind,
  type SpendSettlement,
} from '@fluxradar/ai';
import type { SubscriptionTier } from '@fluxradar/contracts';

import {
  hasMonitoringAccess,
  monitoringAccess,
  type MonitoringAccess,
} from '../../subscriptions/access.ts';
import {
  DEFAULT_MONITORING_MODELS,
  monitoringPrices,
  monitoringTiers,
  type MonitoringTiersConfig,
} from '../config.ts';
import { nextUtcDayStart, utcDayKey } from '../scheduler/periods.ts';
import { lockAccountRow } from '../../subscriptions/sync-types.ts';
import { computeEngineBounds } from '../runs/engine-requests.ts';
import { openGenerationMoney } from './generation-money.ts';
import { createPriceTable } from './pricing.ts';
import type { OwnerAlerter } from './owner-alert.ts';
import type { AccountBudgetKind } from './period-budget-rows.ts';

export {
  ACCOUNT_BUDGET_KINDS,
  addToBudgetCap,
  budgetRemaining,
  ensureBudget,
  type AccountBudgetKind,
  type PeriodBudgetKey,
} from './period-budget-rows.ts';

/**
 * A scope as this ledger reads it: the shared one plus the site a generation is
 * for, which lets the ledger give a site above the month's frozen site limit its
 * one-time allowance (generation-money.ts). Other kinds ignore it.
 */
export interface MonitoringSpendScope extends SpendScope {
  readonly monitoredSiteId?: string;
}

export interface DbSpendLedgerOptions {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  /** MONITORING_DAILY_USD_CAP in micro-USD: the service-wide ceiling per UTC day. */
  readonly dailyCapMicroUsd: number;
  /** MONITORING_SNAPSHOT_DAILY_USD_CAP in micro-USD: stops the free snapshot before the ceiling. */
  readonly snapshotDailyCapMicroUsd: number;
  readonly alerter: OwnerAlerter;
  /** MONITORING_GRACE_DAYS: how long a past-due subscription still has access (D-C20). */
  readonly graceDays: number;
  /** Defaults to the validated tiers.json; a test passes its own. */
  readonly tiers?: MonitoringTiersConfig;
  /**
   * The costliest single answer plus its extraction, per cadence, in micro-USD: what a
   * run's request count is priced at (D-C35). The estimator computes it on the built
   * requests of the configured models; without it the default models' figures apply.
   */
  readonly runAnswerBounds?: RunAnswerBounds;
  /**
   * `SET LOCAL lock_timeout` for the reserve transaction, in ms; none by default. The
   * HTTP ledger sets a short one so a request waiting behind a long account lock gives
   * up with `ledger-unavailable` instead of hanging. Settle and release never use it
   * (D-C53): a timed-out settle would turn an ordinary lock queue into money stuck at
   * its bound.
   */
  readonly lockTimeoutMs?: number;
}

export interface RunAnswerBounds {
  readonly weekly: number;
  readonly monthly: number;
}

let defaultRunAnswerBounds: RunAnswerBounds | null = null;

function defaultAnswerBounds(): RunAnswerBounds {
  if (defaultRunAnswerBounds === null) {
    const bounds = computeEngineBounds(
      DEFAULT_MONITORING_MODELS,
      createPriceTable(monitoringPrices().models),
    );
    defaultRunAnswerBounds = { weekly: bounds.costliestWeekly, monthly: bounds.costliestMonthly };
  }
  return defaultRunAnswerBounds;
}

interface ResolvedTarget {
  readonly scope: SpendScope;
  /** The tier's USD bound of the run's cadence for the whole account, when the scope names a run. */
  readonly cadenceRunBoundMicroUsd: number | null;
}

type Db = Prisma.TransactionClient;

/** A run in one of these is over: it may not draw money again. */
const FINISHED_RUN_STATUSES: ReadonlySet<string> = new Set([
  'completed',
  'partial',
  'budget-stopped',
  'failed',
  'skipped',
]);

/**
 * Every ledger transaction first waits for the account lock, which a snapshot apply
 * holds for up to 20 s. Prisma's default 5 s timeout would expire a settle or a
 * release queued behind it and leave the money committed at its bound, so the
 * longest holder plus a margin is the budget here.
 */
const LEDGER_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 25_000 } as const;

/** Prisma's code for a transaction that expired or was closed before it finished. */
const TRANSACTION_EXPIRED_CODE = 'P2028';

/** PostgreSQL's `lock_not_available`, which `lock_timeout` raises. */
const LOCK_NOT_AVAILABLE_CODE = '55P03';

/** Prisma wraps the database error differently per client path, so every place it can sit is read. */
function isLockTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const meta = (error as { meta?: unknown }).meta;
  return (
    error.message.includes(LOCK_NOT_AVAILABLE_CODE) ||
    error.message.toLowerCase().includes('lock timeout') ||
    (typeof meta === 'object' &&
      meta !== null &&
      JSON.stringify(meta).includes(LOCK_NOT_AVAILABLE_CODE))
  );
}

function isExpiredTransaction(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === TRANSACTION_EXPIRED_CODE
  );
}

const BUDGET_KIND_OF_CADENCE: Readonly<Record<string, AccountBudgetKind>> = {
  weekly: 'weekly-runs',
  monthly: 'monthly-runs',
};

function refuse(limit: Exclude<SpendLimitKind, 'blocked'>, detail: string): never {
  throw new SpendLimitReachedError(limit, detail);
}

/**
 * Why the ledger said `blocked`. Only `bound-violation` means a settled call cost more
 * than its bound and the budget was shut because of it; the others are refusals of
 * the scope, the run, the grant or the account's access, which say nothing about money.
 */
export type BlockedCause =
  'bound-violation' | 'no-access' | 'invalid-scope' | 'void-grant' | 'finished-run';

/** A `blocked` refusal that carries its cause; what is refused, and when, is the same as before. */
export class LedgerBlockedError extends SpendLimitReachedError {
  readonly blockedCause: BlockedCause;

  constructor(blockedCause: BlockedCause, detail: string) {
    super('blocked', detail);
    this.blockedCause = blockedCause;
  }
}

/** True for the one `blocked` refusal that is a bound violation. */
export function isBoundViolation(error: unknown): boolean {
  return error instanceof LedgerBlockedError && error.blockedCause === 'bound-violation';
}

function refuseBlocked(cause: BlockedCause, detail: string): never {
  throw new LedgerBlockedError(cause, detail);
}

/**
 * A date as the columns hold it: UTC without a zone. A bound Date would be read in the
 * session's zone, and on a database set to another one no period budget would match.
 */
function utcTimestamp(date: Date): Prisma.Sql {
  return Prisma.sql`${date.toISOString()}::timestamptz AT TIME ZONE 'UTC'`;
}

function assertWholeAmount(value: number, what: string, minimum: number): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(
      `${what} is a ${minimum === 0 ? 'non-negative' : 'positive'} whole number of micro-USD`,
    );
  }
}

function reservationDay(reservation: SpendReservation): string {
  const day = reservation.id.split('|')[0] ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new RangeError('a reservation id from this ledger starts with its UTC day');
  }
  return day;
}

// Never call reserve, settle or release from inside a transaction that already holds
// the account row lock: each opens its own transaction and takes that lock first, so
// the call would wait on the very transaction that is making it.
export class DbSpendLedger implements SpendLedger {
  private readonly options: DbSpendLedgerOptions;

  constructor(options: DbSpendLedgerOptions) {
    this.options = options;
  }

  async reserve(
    request: SpendReservationRequest & { readonly scope: MonitoringSpendScope },
  ): Promise<SpendReservation> {
    assertWholeAmount(request.amountMicroUsd, 'a reservation', 1);
    const target = await this.resolve(request.scope);
    const now = this.options.now();
    const day = utcDayKey(now);
    try {
      await this.options.prisma.$transaction(async (tx) => {
        await this.setLockTimeout(tx);
        await this.lockOwner(tx, target.scope);
        await this.takeFromDays(tx, day, now, target.scope.kind, request.amountMicroUsd);
        await this.takeFromAccountBudget(tx, target.scope, now, request.amountMicroUsd);
        await this.takeFromGrant(tx, target.scope, request.amountMicroUsd);
        await this.takeFromRun(tx, target, request.amountMicroUsd);
      }, LEDGER_TRANSACTION_OPTIONS);
    } catch (error) {
      if (error instanceof SpendLimitReachedError && error.limit === 'service-cap') {
        await this.alertServiceCapOnce(day, now);
      }
      if (isLockTimeout(error)) {
        // Nothing was taken: the transaction rolled back whole, and the caller has not
        // spent anything, so it can fall back or be asked again.
        throw new SpendLimitReachedError('ledger-unavailable', 'the spend ledger is busy', {
          cause: error,
        });
      }
      throw error;
    }
    return {
      id: `${day}|${randomUUID()}`,
      amountMicroUsd: request.amountMicroUsd,
      scope: target.scope,
    };
  }

  async settle(reservation: SpendReservation, actualMicroUsd: number): Promise<SpendSettlement> {
    assertWholeAmount(actualMicroUsd, 'a settlement', 0);
    const day = reservationDay(reservation);
    const now = this.options.now();
    const boundViolation = actualMicroUsd > reservation.amountMicroUsd;
    const delta = actualMicroUsd - reservation.amountMicroUsd;
    const firstViolation = await this.retryOnceIfExpired(() =>
      this.options.prisma.$transaction(async (tx) => {
        await this.lockOwner(tx, reservation.scope);
        await this.applyDelta(tx, reservation.scope, day, now, delta);
        return boundViolation ? this.blockAfterViolation(tx, reservation.scope, day, now) : false;
      }, LEDGER_TRANSACTION_OPTIONS),
    );
    if (boundViolation) await this.reportViolation(reservation, actualMicroUsd, firstViolation);
    return { boundViolation };
  }

  async release(reservation: SpendReservation): Promise<void> {
    const day = reservationDay(reservation);
    await this.retryOnceIfExpired(() =>
      this.options.prisma.$transaction(async (tx) => {
        await this.lockOwner(tx, reservation.scope);
        await this.applyDelta(
          tx,
          reservation.scope,
          day,
          this.options.now(),
          -reservation.amountMicroUsd,
        );
      }, LEDGER_TRANSACTION_OPTIONS),
    );
  }

  /**
   * An expired transaction (Prisma's P2028) was rolled back whole, so running it again
   * normally cannot count anything twice. That is the only reason this retry is safe,
   * and it is why a forced P2028 is tested to apply exactly once.
   *
   * Accepted residual (D-C53, L3): P2028 is also what Prisma reports for a transaction
   * it closed while the database was still finishing the last statement. If a settle
   * were ever applied twice that way, its delta is almost always negative (the actual
   * cost sits below the reserved bound), so the books would under-count spend by at
   * most one request's slack, never over a cap by more than that. A release applied
   * twice has the same bound. A per-reservation marker would need a table for an
   * error smaller than one request.
   *
   * Reserve is not retried: its caller has not spent anything yet and can simply be
   * refused or requeued, while a settle or release has money to give back. A settle or
   * release that still fails leaves the money at its reserved bound, which over-counts
   * by at most one request and is reported by the guard's `settle-failed` event (L2).
   */
  private async retryOnceIfExpired<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (!isExpiredTransaction(error)) throw error;
      return run();
    }
  }

  /**
   * The owning account's row, before any budget, grant or run row is touched. Account
   * deletion takes it first and then deletes those rows (grants before budgets), so a
   * spend that held the budget row and then reached for a grant row could wait on the
   * deletion while the deletion waited on it. A snapshot spend has no account.
   */
  private async setLockTimeout(tx: Db): Promise<void> {
    const { lockTimeoutMs } = this.options;
    if (lockTimeoutMs === undefined) return;
    assertWholeAmount(lockTimeoutMs, 'a lock timeout', 1);
    // Transaction-local: set_config(..., true) ends with the transaction, so a pooled
    // connection never carries the short timeout into the next caller.
    await tx.$queryRaw`SELECT set_config('lock_timeout', ${`${String(lockTimeoutMs)}ms`}, true)`;
  }

  private async lockOwner(tx: Db, scope: SpendScope): Promise<void> {
    if (scope.accountId !== undefined) await lockAccountRow(tx, scope.accountId);
  }

  // -- reserve ---------------------------------------------------------------

  /**
   * The budgets a scope draws on, looked up once and written into the reservation.
   * What a call draws on is decided here from the rows it names, not from the
   * kind the caller put on the scope: a run draws on the pool of its own cadence,
   * a grant on the grant-scan pool.
   */
  private async resolve(scope: MonitoringSpendScope): Promise<ResolvedTarget> {
    if (scope.kind === 'snapshot') {
      // A snapshot draws on the service day only. A scope that also names a row would
      // look like a paid call and be booked as a free one, so it is refused, not trimmed.
      if (
        scope.accountId !== undefined ||
        scope.subscriptionId !== undefined ||
        scope.runId !== undefined ||
        scope.grantId !== undefined
      ) {
        refuseBlocked(
          'invalid-scope',
          'a snapshot scope names no account, subscription, run or grant',
        );
      }
      return { scope: { kind: 'snapshot' }, cadenceRunBoundMicroUsd: null };
    }
    if (scope.grantId !== undefined && scope.runId !== undefined) {
      refuseBlocked('invalid-scope', 'a scope names a grant or a run, not both');
    }
    // Only generation and the free snapshot are not tied to a row of their own. Any
    // other kind without a run or a grant could draw on a pool it has no claim to.
    if (scope.grantId === undefined && scope.runId === undefined && scope.kind !== 'generation') {
      refuseBlocked('invalid-scope', `a ${scope.kind} scope must name its run or its grant`);
    }
    const { prisma } = this.options;
    let { kind, accountId, subscriptionId, billingPeriodStart } = scope;
    let cadenceRunBoundMicroUsd: number | null = null;

    if (scope.grantId !== undefined) {
      const grant = await prisma.monthlyScanGrant.findUnique({
        where: { id: scope.grantId },
        select: { accountId: true, subscriptionId: true, billingPeriodStart: true, status: true },
      });
      if (grant === null) refuse('budget', 'the scan grant no longer exists');
      if (grant.status === 'void') refuseBlocked('void-grant', 'the scan grant is void');
      kind = 'grant-scans';
      accountId = grant.accountId;
      subscriptionId = grant.subscriptionId ?? undefined;
      billingPeriodStart = grant.billingPeriodStart.toISOString();
    }
    if (scope.runId !== undefined) {
      const run = await prisma.visibilityRun.findUnique({
        where: { id: scope.runId },
        select: {
          accountId: true,
          subscriptionId: true,
          billingPeriodStart: true,
          cadence: true,
          status: true,
        },
      });
      if (run === null) refuse('budget', 'the run no longer exists');
      if (FINISHED_RUN_STATUSES.has(run.status))
        refuseBlocked('finished-run', 'the run is already finished');
      const runKind = BUDGET_KIND_OF_CADENCE[run.cadence];
      if (runKind === undefined) refuseBlocked('invalid-scope', 'the run has an unknown cadence');
      kind = runKind;
      accountId = run.accountId;
      subscriptionId = run.subscriptionId ?? undefined;
      billingPeriodStart = run.billingPeriodStart.toISOString();
      const subscription =
        run.subscriptionId === null
          ? null
          : await prisma.subscription.findUnique({
              where: { id: run.subscriptionId },
              select: { tier: true },
            });
      cadenceRunBoundMicroUsd = this.runBound(subscription?.tier ?? null, run.cadence);
    }
    const rowless = scope.grantId === undefined && scope.runId === undefined;
    if (rowless) {
      // A generation names no row of its own, so what it draws on comes from the
      // subscription row, never from the caller's word (D-C28: the row's period is
      // the last paid one). What the caller did say has to agree with it.
      if (subscriptionId === undefined) {
        refuse('budget', 'the scope names no subscription period to draw on');
      }
      const owner = await this.requireAccess(subscriptionId);
      if (accountId !== undefined && accountId !== owner.subscription.accountId) {
        refuseBlocked(
          'invalid-scope',
          'the scope names an account that does not own the subscription',
        );
      }
      if (
        billingPeriodStart !== undefined &&
        new Date(billingPeriodStart).getTime() !== owner.subscription.currentPeriodStart.getTime()
      ) {
        refuseBlocked(
          'invalid-scope',
          "the scope names a period other than the subscription's current one",
        );
      }
      accountId = owner.subscription.accountId;
      billingPeriodStart = owner.subscription.currentPeriodStart.toISOString();
      if (kind === 'generation') {
        await this.openGenerationMoney(owner.subscription, owner.access, scope);
      }
    } else {
      if (subscriptionId === undefined || billingPeriodStart === undefined) {
        refuse('budget', 'the scope names no subscription period to draw on');
      }
      await this.requireAccess(subscriptionId);
    }
    if (subscriptionId === undefined || billingPeriodStart === undefined) {
      refuse('budget', 'the scope names no subscription period to draw on');
    }
    return {
      scope: {
        kind,
        ...(accountId === undefined ? {} : { accountId }),
        subscriptionId,
        billingPeriodStart: new Date(billingPeriodStart).toISOString(),
        ...(scope.grantId === undefined ? {} : { grantId: scope.grantId }),
        ...(scope.runId === undefined ? {} : { runId: scope.runId }),
      },
      cadenceRunBoundMicroUsd,
    };
  }

  /**
   * Queued work outlives the access it was queued under (a refund, an unpaid
   * month, a cancellation that has run out): money is only ever drawn while the
   * subscription still has access. Grace counts, as D-C20 says.
   */
  private async requireAccess(
    subscriptionId: string,
  ): Promise<{ subscription: Subscription; access: MonitoringAccess }> {
    const subscription = await this.options.prisma.subscription.findUnique({
      where: { id: subscriptionId },
    });
    const access = monitoringAccess(subscription, this.options.now(), {
      graceDays: this.options.graceDays,
    });
    if (subscription === null || !hasMonitoringAccess(access)) {
      refuseBlocked('no-access', 'the subscription has no monitoring access');
    }
    return { subscription, access };
  }

  /**
   * A generation may be asked for before the scheduler's first tick has opened the
   * period's budgets (a subscription activated a moment ago). Only an active
   * subscription, and only its current period: grace never opens money.
   */
  private async openGenerationMoney(
    subscription: Subscription,
    access: MonitoringAccess,
    scope: MonitoringSpendScope,
  ): Promise<void> {
    if (access.state !== 'active') return;
    await openGenerationMoney(
      this.options.prisma,
      subscription,
      scope.monitoredSiteId,
      this.options.tiers ?? monitoringTiers(),
      this.options.now(),
    );
  }

  private runBound(tier: string | null, cadence: string): number {
    if (tier === null) return refuse('budget', 'the run has no subscription to price it by');
    const tiers = this.options.tiers ?? monitoringTiers();
    const config = tiers.tiers[tier as SubscriptionTier] as
      MonitoringTiersConfig['tiers'][SubscriptionTier] | undefined;
    if (config === undefined) return refuse('budget', 'the run belongs to an unknown tier');
    const bound =
      cadence === 'monthly' ? config.monthlyRunBoundMicroUsd : config.weeklyRunBoundMicroUsd;
    // A tier with no monthly runs has a zero bound: nothing may be spent on one.
    return bound;
  }

  private async ensureDayRow(
    tx: Db,
    day: string,
    kind: 'all' | 'snapshot',
    now: Date,
  ): Promise<void> {
    const cap =
      kind === 'all' ? this.options.dailyCapMicroUsd : this.options.snapshotDailyCapMicroUsd;
    await tx.$executeRaw`
      INSERT INTO "ServiceBudgetDay" ("day", "kind", "capMicroUsd", "committedMicroUsd", "updatedAt")
      VALUES (${day}, ${kind}, ${BigInt(cap)}, 0, ${utcTimestamp(now)})
      ON CONFLICT ("day", "kind") DO NOTHING`;
  }

  private async takeFromDays(
    tx: Db,
    day: string,
    now: Date,
    kind: SpendScopeKind,
    amount: number,
  ): Promise<void> {
    const wanted = BigInt(amount);
    if (kind === 'snapshot') {
      await this.ensureDayRow(tx, day, 'snapshot', now);
      const taken = await tx.$executeRaw`
        UPDATE "ServiceBudgetDay"
        SET "committedMicroUsd" = "committedMicroUsd" + ${wanted}, "updatedAt" = ${utcTimestamp(now)}
        WHERE "day" = ${day} AND "kind" = 'snapshot'
          AND "committedMicroUsd" + ${wanted} <= "capMicroUsd"`;
      if (taken === 0) refuse('budget', 'the snapshot daily cap is reached');
    }
    await this.ensureDayRow(tx, day, 'all', now);
    const taken = await tx.$executeRaw`
      UPDATE "ServiceBudgetDay"
      SET "committedMicroUsd" = "committedMicroUsd" + ${wanted}, "updatedAt" = ${utcTimestamp(now)}
      WHERE "day" = ${day} AND "kind" = 'all'
        AND "committedMicroUsd" + ${wanted} <= "capMicroUsd"`;
    if (taken === 0) refuse('service-cap', 'the service daily cap is reached');
  }

  private async takeFromAccountBudget(
    tx: Db,
    scope: SpendScope,
    now: Date,
    amount: number,
  ): Promise<void> {
    if (scope.kind === 'snapshot') return;
    const wanted = BigInt(amount);
    const start = new Date(scope.billingPeriodStart!);
    const taken = await tx.$executeRaw`
      UPDATE "MonitoringBudget"
      SET "committedMicroUsd" = "committedMicroUsd" + ${wanted}, "updatedAt" = ${utcTimestamp(now)}
      WHERE "subscriptionId" = ${scope.subscriptionId!} AND "billingPeriodStart" = ${utcTimestamp(start)}
        AND "kind" = ${scope.kind} AND "boundViolationAt" IS NULL
        AND "committedMicroUsd" + ${wanted} <= "capMicroUsd"`;
    if (taken === 1) return;
    const row = await tx.monitoringBudget.findUnique({
      where: {
        subscriptionId_billingPeriodStart_kind: {
          subscriptionId: scope.subscriptionId!,
          billingPeriodStart: start,
          kind: scope.kind,
        },
      },
      select: { boundViolationAt: true },
    });
    if (row === null) refuse('budget', `no ${scope.kind} budget is open for this period`);
    if (row.boundViolationAt !== null) {
      refuseBlocked(
        'bound-violation',
        `the ${scope.kind} budget is blocked after a bound violation`,
      );
    }
    refuse('budget', `the ${scope.kind} budget is spent`);
  }

  private async takeFromGrant(tx: Db, scope: SpendScope, amount: number): Promise<void> {
    if (scope.grantId === undefined) return;
    const wanted = BigInt(amount);
    const taken = await tx.$executeRaw`
      UPDATE "MonthlyScanGrant"
      SET "committedMicroUsd" = "committedMicroUsd" + ${wanted}
      WHERE "id" = ${scope.grantId} AND "status" <> 'void'
        AND "committedMicroUsd" + ${wanted} <= "budgetMicroUsd"`;
    if (taken === 0) refuse('budget', "the scan grant's own budget is spent");
  }

  private async takeFromRun(tx: Db, target: ResolvedTarget, amount: number): Promise<void> {
    if (target.scope.runId === undefined || target.cadenceRunBoundMicroUsd === null) return;
    const cap = await this.runCap(tx, target.scope.runId, target.cadenceRunBoundMicroUsd);
    const taken = await tx.$executeRaw`
      UPDATE "VisibilityRun"
      SET "costMicroUsd" = "costMicroUsd" + ${amount}
      WHERE "id" = ${target.scope.runId}
        AND "costMicroUsd" + ${amount} <= ${cap}`;
    if (taken === 0) refuse('budget', "the run's own USD cap is spent");
  }

  /**
   * D-C35: the run's own cap, read after the account lock is held. What the run may
   * book is the lesser of its plan priced at the costliest answer of its cadence
   * (counts x bound: the plan is written once and never raised) and what the
   * cadence's run bound leaves after the account's other runs of the same period.
   * No plan yet, no money.
   */
  private async runCap(tx: Db, runId: string, cadenceRunBound: number): Promise<number> {
    const run = await tx.visibilityRun.findUnique({
      where: { id: runId },
      select: {
        accountId: true,
        cadence: true,
        periodKey: true,
        plannedAnswers: true,
        extraRequestsCap: true,
      },
    });
    if (run === null) return refuse('budget', 'the run no longer exists');
    const bounds = this.options.runAnswerBounds ?? defaultAnswerBounds();
    const costliest = run.cadence === 'monthly' ? bounds.monthly : bounds.weekly;
    const ownCap = (run.plannedAnswers + run.extraRequestsCap) * costliest;
    const others = await tx.visibilityRun.aggregate({
      where: {
        accountId: run.accountId,
        cadence: run.cadence,
        periodKey: run.periodKey,
        id: { not: runId },
      },
      _sum: { costMicroUsd: true },
    });
    const accountCap = cadenceRunBound - (others._sum.costMicroUsd ?? 0);
    return Math.max(0, Math.min(ownCap, accountCap));
  }

  // -- settle and release ----------------------------------------------------

  /** Moves every row the reservation touched by `delta`; the caps are not rechecked. */
  private async applyDelta(
    tx: Db,
    scope: SpendScope,
    day: string,
    now: Date,
    delta: number,
  ): Promise<void> {
    if (delta === 0) return;
    const amount = BigInt(delta);
    if (scope.kind === 'snapshot') {
      await tx.$executeRaw`
        UPDATE "ServiceBudgetDay"
        SET "committedMicroUsd" = "committedMicroUsd" + ${amount}, "updatedAt" = ${utcTimestamp(now)}
        WHERE "day" = ${day} AND "kind" = 'snapshot'`;
    }
    await tx.$executeRaw`
      UPDATE "ServiceBudgetDay"
      SET "committedMicroUsd" = "committedMicroUsd" + ${amount}, "updatedAt" = ${utcTimestamp(now)}
      WHERE "day" = ${day} AND "kind" = 'all'`;
    if (scope.kind === 'snapshot') return;
    await tx.$executeRaw`
      UPDATE "MonitoringBudget"
      SET "committedMicroUsd" = "committedMicroUsd" + ${amount}, "updatedAt" = ${utcTimestamp(now)}
      WHERE "subscriptionId" = ${scope.subscriptionId!}
        AND "billingPeriodStart" = ${utcTimestamp(new Date(scope.billingPeriodStart!))}
        AND "kind" = ${scope.kind}`;
    if (scope.grantId !== undefined) {
      await tx.$executeRaw`
        UPDATE "MonthlyScanGrant"
        SET "committedMicroUsd" = "committedMicroUsd" + ${amount}
        WHERE "id" = ${scope.grantId}`;
    }
    if (scope.runId !== undefined) {
      await tx.$executeRaw`
        UPDATE "VisibilityRun" SET "costMicroUsd" = "costMicroUsd" + ${delta}
        WHERE "id" = ${scope.runId}`;
    }
  }

  /**
   * Blocks what the violating call drew on. True when this is the first block,
   * which is what makes the owner alert fire once.
   */
  private async blockAfterViolation(
    tx: Db,
    scope: SpendScope,
    day: string,
    now: Date,
  ): Promise<boolean> {
    if (scope.kind === 'snapshot') {
      // The day row has no block flag of its own: a cap of zero is it. No positive
      // reservation fits under it, whatever a later release frees, and the row that
      // was still open is the one that tells the owner. `ownerAlertedAt` stays free
      // for an alert-once of its own.
      const closed = await tx.$executeRaw`
        UPDATE "ServiceBudgetDay" SET "capMicroUsd" = 0, "updatedAt" = ${utcTimestamp(now)}
        WHERE "day" = ${day} AND "kind" = 'snapshot' AND "capMicroUsd" > 0`;
      return closed === 1;
    }
    const blocked = await tx.$executeRaw`
      UPDATE "MonitoringBudget" SET "boundViolationAt" = ${utcTimestamp(now)}, "updatedAt" = ${utcTimestamp(now)}
      WHERE "subscriptionId" = ${scope.subscriptionId!}
        AND "billingPeriodStart" = ${utcTimestamp(new Date(scope.billingPeriodStart!))}
        AND "kind" = ${scope.kind} AND "boundViolationAt" IS NULL`;
    return blocked === 1;
  }

  private async reportViolation(
    reservation: SpendReservation,
    actualMicroUsd: number,
    firstViolation: boolean,
  ): Promise<void> {
    if (!firstViolation) return;
    const { scope } = reservation;
    await this.options.alerter.alert({
      key: 'bound-violation',
      subject: `A ${scope.kind} request cost more than its bound`,
      detail: {
        kind: scope.kind,
        accountId: scope.accountId ?? null,
        subscriptionId: scope.subscriptionId ?? null,
        billingPeriodStart: scope.billingPeriodStart ?? null,
        reservedMicroUsd: reservation.amountMicroUsd,
        actualMicroUsd,
        effect: 'the budget accepts no further reservation until the owner reviews it',
      },
    });
  }

  private async alertServiceCapOnce(day: string, now: Date): Promise<void> {
    const flipped = await this.options.prisma.serviceBudgetDay.updateMany({
      where: { day, kind: 'all', ownerAlertedAt: null },
      data: { ownerAlertedAt: now },
    });
    if (flipped.count === 0) return;
    await this.options.alerter.alert({
      key: 'service-cap-reached',
      subject: 'The monitoring daily spend cap is reached',
      detail: {
        day,
        capMicroUsd: this.options.dailyCapMicroUsd,
        effect: `jobs wait until ${nextUtcDayStart(now).toISOString()}`,
      },
    });
  }
}
