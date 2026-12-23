// Applies a subscription snapshot fetched from Creem to our row.
//
// Webhooks are only triggers (decision D-C3): whatever event woke us, the state
// we apply is the subscription as Creem reports it NOW, and it is applied only
// when it is not older than the one already applied (`updated_at` is the
// ordering key). An old `past_due` redelivered after `paid` therefore fetches the
// current state and changes nothing. Payments are recorded by transaction id,
// independent of that ordering, so no resend can lose or double one.
//
// All writes happen on the caller's transaction; everything that must talk to
// Creem or the owner afterwards is returned as effects (see effect-types.ts).

import type { Prisma, Subscription } from '@prisma/client';
import {
  subscriptionKeepChoiceSchema,
  type SubscriptionKeepChoice,
  type SubscriptionBillingPeriod,
  type SubscriptionTier,
} from '@fluxradar/contracts';

import { CREEM_PROVIDER } from '../billing/creem/config.ts';
import { nextServiceMonthStart } from '../monitoring/service-month.ts';
import {
  lockAccountRow,
  lockSubscription,
  type SyncContext,
  type SyncOutcome,
  type SyncResolution,
} from './sync-types.ts';
import { applyAddonSnapshot, attachAddonFromCheckout } from './addon-sync.ts';
import { queueImmediateCancel } from './cancel-queue.ts';
import { describeSubscriptionProduct } from './creem-subscription-config.ts';
import type {
  CreemSubscriptionSnapshot,
  CreemSubscriptionStatus,
} from './creem-subscription-client.ts';
import { hashCustomerEmail } from './customer-hash.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import { resolveUnknownCheckout } from './orphan-subscription.ts';
import { enforceInTransaction } from './enforce-limits.ts';
import { requestRefundOfPayment } from './payment-refund.ts';
import { applyRecordedRefund, recordSubscriptionPayment } from './subscription-payments.ts';
import {
  SUBSCRIPTION_REFERENCE_KEY,
  EXTRA_SITE_TIER,
  isAccessibleStatus,
  isEndedAtCreem,
  isUpgrade,
  HOUR_MS,
  limitsFor,
} from './subscription-state.ts';

type OurStatus = 'incomplete' | 'active' | 'past_due' | 'scheduled_cancel' | 'canceled' | 'paused';

function outcome(
  resolution: SyncResolution,
  row: Pick<Subscription, 'id' | 'accountId'> | null,
  reason: string | null,
  effects: readonly SubscriptionEffect[] = [],
): SyncOutcome {
  return {
    resolution,
    reason,
    accountId: row?.accountId ?? null,
    subscriptionId: row?.id ?? null,
    effects,
  };
}

export function parseKeepChoice(json: string | null): SubscriptionKeepChoice | null {
  if (json === null) return null;
  try {
    const parsed = subscriptionKeepChoiceSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Our status for what Creem reports, given whether any payment was ever received. */
export function mapCreemStatus(status: CreemSubscriptionStatus, hasPaid: boolean): OurStatus {
  switch (status) {
    case 'canceled':
    case 'expired':
      return 'canceled';
    case 'paused':
      return 'paused';
    case 'incomplete':
      return 'incomplete';
    case 'past_due':
    case 'unpaid':
      return hasPaid ? 'past_due' : 'incomplete';
    case 'scheduled_cancel':
      return hasPaid ? 'scheduled_cancel' : 'incomplete';
    default:
      // `active` only synchronises: access starts with a recorded payment (FACTS A.2).
      return hasPaid ? 'active' : 'incomplete';
  }
}

/** The entry point: finds (or, for a first payment, creates) the row the snapshot belongs to. */
export async function applySubscriptionSnapshot(
  tx: Prisma.TransactionClient,
  snapshot: CreemSubscriptionSnapshot,
  context: SyncContext,
): Promise<SyncOutcome> {
  if (snapshot.isLive !== null && snapshot.isLive !== context.config.creem.liveMode) {
    return outcome('rejected', null, 'subscription belongs to the other Creem mode');
  }
  // The account lock comes before the subscription's row lock, the order every other
  // limit-changing write uses: what a snapshot shrinks is paused in this same transaction.
  const own = await tx.subscription.findUnique({ where: { providerSubscriptionId: snapshot.id } });
  if (own !== null) {
    await lockAccountRow(tx, own.accountId);
    return applyBase(tx, await lockSubscription(tx, own.id), snapshot, context);
  }

  const addonOwner = await tx.subscription.findUnique({
    where: { addonProviderSubscriptionId: snapshot.id },
  });
  if (addonOwner !== null) {
    await lockAccountRow(tx, addonOwner.accountId);
    return applyAddonSnapshot(tx, await lockSubscription(tx, addonOwner.id), snapshot, context);
  }
  return createFromCheckout(tx, snapshot, context);
}

async function createFromCheckout(
  tx: Prisma.TransactionClient,
  snapshot: CreemSubscriptionSnapshot,
  context: SyncContext,
): Promise<SyncOutcome> {
  const reference =
    snapshot.metadata[SUBSCRIPTION_REFERENCE_KEY] ?? snapshot.requestId ?? context.referenceHint;
  if (reference === null) {
    return outcome('unlinked', null, 'subscription carries no FluxRadar checkout reference');
  }
  const checkout = await tx.subscriptionCheckout.findUnique({ where: { reference } });
  if (checkout === null) {
    // Our own reference key on one of our products, but no checkout row: either the account
    // was deleted after it opened this checkout, or this deployment never issued it (D-C30).
    if (
      snapshot.metadata[SUBSCRIPTION_REFERENCE_KEY] !== undefined &&
      snapshot.productId !== null &&
      describeSubscriptionProduct(context.config, snapshot.productId) !== null
    ) {
      return resolveUnknownCheckout(tx, snapshot, reference, context.now);
    }
    return outcome('unlinked', null, 'checkout reference does not belong to this environment');
  }
  await lockAccountRow(tx, checkout.accountId);
  if (checkout.liveMode !== context.config.creem.liveMode) {
    return rejectCheckout(
      tx,
      checkout.id,
      checkout.accountId,
      'checkout was opened in the other Creem mode',
    );
  }
  if (snapshot.productId !== checkout.productId) {
    return rejectCheckout(
      tx,
      checkout.id,
      checkout.accountId,
      `subscription is for product ${snapshot.productId ?? 'none'}, not ${checkout.productId}`,
    );
  }
  if (checkout.kind === 'extra-sites') {
    return attachAddonFromCheckout(tx, checkout, snapshot, context);
  }
  return createBaseSubscription(tx, checkout, snapshot, context);
}

async function rejectCheckout(
  tx: Prisma.TransactionClient,
  checkoutId: string,
  accountId: string,
  reason: string,
): Promise<SyncOutcome> {
  await tx.subscriptionCheckout.updateMany({
    where: { id: checkoutId, status: { in: ['created', 'expired'] } },
    data: { status: 'rejected', statusReason: reason },
  });
  return { resolution: 'rejected', reason, accountId, subscriptionId: null, effects: [] };
}

async function createBaseSubscription(
  tx: Prisma.TransactionClient,
  checkout: Prisma.SubscriptionCheckoutGetPayload<object>,
  snapshot: CreemSubscriptionSnapshot,
  context: SyncContext,
): Promise<SyncOutcome> {
  const product = describeSubscriptionProduct(context.config, checkout.productId);
  if (product?.kind !== 'base' || snapshot.customerId === null) {
    return rejectCheckout(
      tx,
      checkout.id,
      checkout.accountId,
      'subscription has no readable customer or product',
    );
  }
  const account = await tx.account.findUnique({
    where: { id: checkout.accountId },
    select: { email: true },
  });
  if (account === null)
    return resolveUnknownCheckout(tx, snapshot, checkout.reference, context.now);

  // The same account paying twice: the second subscription is cancelled and refunded.
  const live = await tx.subscription.findFirst({
    where: { accountId: checkout.accountId, accountActiveKey: checkout.accountId },
    select: { id: true },
  });
  const now = context.now;
  const limits = limitsFor(product.tier, 0);
  const row = await tx.subscription.create({
    data: {
      accountId: checkout.accountId,
      provider: CREEM_PROVIDER,
      providerSubscriptionId: snapshot.id,
      providerCustomerId: snapshot.customerId,
      customerEmailHash: hashCustomerEmail(snapshot.customerEmail ?? account.email),
      tier: product.tier,
      billingPeriod: product.billingPeriod,
      status: live === null ? 'incomplete' : 'canceled',
      canceledAt: live === null ? null : now,
      currentPeriodStart: snapshot.periodStart ?? now,
      currentPeriodEnd: snapshot.periodEnd ?? now,
      siteLimit: limits.siteLimit,
      questionLimit: limits.questionLimit,
      liveMode: checkout.liveMode,
      accountActiveKey: live === null ? checkout.accountId : null,
      endReason: live === null ? null : 'duplicate',
    },
  });
  await tx.monitoringConsent.create({
    data: {
      accountId: checkout.accountId,
      subscriptionId: row.id,
      providersJson: checkout.consentProvidersJson,
      noticeVersion: checkout.consentNoticeVersion,
      acceptedAt: checkout.createdAt,
    },
  });
  await tx.subscriptionCheckout.update({
    where: { id: checkout.id },
    data: {
      status: live === null ? 'completed' : 'rejected',
      statusReason: live === null ? null : 'duplicate-subscription',
      subscriptionId: row.id,
    },
  });
  if (live !== null) return handleDuplicate(tx, row, snapshot, context);
  return applyBase(tx, row, snapshot, context);
}

/**
 * Records the duplicate's payment, queues its full refund, and cancels it right away.
 * Both the cancellation and the refund are durable: the payment may only arrive in a
 * later event, which finds this row ended and queues its refund then (applyBase).
 */
async function handleDuplicate(
  tx: Prisma.TransactionClient,
  row: Subscription,
  snapshot: CreemSubscriptionSnapshot,
  context: SyncContext,
): Promise<SyncOutcome> {
  const effects: SubscriptionEffect[] = [
    await queueImmediateCancel(tx, {
      providerSubscriptionId: snapshot.id,
      reason: 'duplicate',
    }),
    {
      kind: 'owner-alert',
      subject: 'Duplicate subscription cancelled',
      detail: `Account ${row.accountId} paid for a second subscription (${snapshot.id}). Its cancellation and a full refund have been requested.`,
    },
  ];
  const recorded = await recordSubscriptionPayment(tx, snapshot.lastTransaction, {
    subscriptionId: row.id,
    now: context.now,
    periodStart: snapshot.periodStart,
    periodEnd: snapshot.periodEnd,
    isAddon: false,
  });
  if (recorded !== null) {
    effects.push(
      ...(await applyRecordedRefund(tx, recorded, row, context.now, context.config.graceDays)),
    );
    if (await requestRefundOfPayment(tx, row.id, 'full-14-day', recorded.payment)) {
      effects.push({ kind: 'refund-requests', subscriptionId: row.id });
    }
  }
  return outcome(
    'applied',
    row,
    'second subscription for the account: cancellation and refund requested',
    effects,
  );
}

function isOlderThan(applied: Date | null, incoming: Date | null): boolean {
  return applied !== null && incoming !== null && incoming.getTime() < applied.getTime();
}

async function applyBase(
  tx: Prisma.TransactionClient,
  row: Subscription,
  snapshot: CreemSubscriptionSnapshot,
  context: SyncContext,
): Promise<SyncOutcome> {
  const now = context.now;
  const recorded = await recordSubscriptionPayment(tx, snapshot.lastTransaction, {
    subscriptionId: row.id,
    now,
    periodStart: snapshot.periodStart,
    periodEnd: snapshot.periodEnd,
    isAddon: false,
  });
  const refundEffects =
    recorded === null
      ? []
      : await applyRecordedRefund(tx, recorded, row, now, context.config.graceDays);
  if (refundEffects.length > 0) {
    // First seen already refunded: access ended with that payment, there is nothing to grant.
    return outcome('applied', row, 'payment already refunded: subscription ended', refundEffects);
  }
  const paidNow = recorded?.countsAsPaid ?? false;
  const hasPaid = row.firstPaidAt !== null || paidNow;
  const firstPaidAt = row.firstPaidAt ?? (paidNow ? (recorded?.payment.paidAt ?? null) : null);

  // A canceled subscription never comes back; a snapshot older than the applied one is history.
  if (row.status === 'canceled' || isOlderThan(row.snapshotUpdatedAt, snapshot.updatedAt)) {
    return applyHistory(tx, row, snapshot, recorded, firstPaidAt);
  }

  const effects: SubscriptionEffect[] = [];
  const product = snapshot.productId
    ? describeSubscriptionProduct(context.config, snapshot.productId)
    : null;
  const status = mapCreemStatus(snapshot.status, hasPaid);
  const period = await paidPeriod(tx, row, snapshot);
  const periodAdvanced = period.advanced;

  const plan = resolvePlan(row, product, periodAdvanced, hasPaid, now, snapshot);

  let extraSiteUnits = row.extraSiteUnits;
  let addonStatus = row.addonStatus;
  let pendingExtraSiteUnits = row.pendingExtraSiteUnits;
  let addonEndForDowngrade = row.addonEndForDowngrade;
  const endsAddon = plan.tier !== EXTRA_SITE_TIER || status === 'canceled';
  if (endsAddon && row.addonProviderSubscriptionId !== null && row.addonStatus !== 'canceled') {
    effects.push(
      await queueImmediateCancel(tx, {
        providerSubscriptionId: row.addonProviderSubscriptionId,
        reason: 'addon-ended',
      }),
    );
    extraSiteUnits = 0;
    addonStatus = 'canceled';
    pendingExtraSiteUnits = null;
    addonEndForDowngrade = false;
  }

  const ended = status === 'canceled' || status === 'scheduled_cancel';
  // A cancellation while a downgrade is in flight keeps the downgrade and the customer's
  // keep choice: the product at Creem is already the smaller one, and it must still be
  // held (and, if the customer resumes, enforced with that choice) at the period end.
  const downgradeInFlight =
    row.pendingChangeSentAt !== null &&
    !periodAdvanced &&
    now.getTime() < row.currentPeriodEnd.getTime();
  const clearsPending = (ended && !downgradeInFlight) || plan.pendingApplied;
  const canceledAt = status === 'canceled' ? (snapshot.canceledAt ?? now) : null;
  const periodEnd = shortenedPeriodEnd(period.end, canceledAt);
  const limits = limitsFor(plan.tier, extraSiteUnits);
  const monthly = nextMonthlyItems(row, plan, periodAdvanced, snapshot, periodEnd, now);

  const updated = await tx.subscription.update({
    where: { id: row.id },
    data: {
      tier: plan.tier,
      billingPeriod: plan.billingPeriod,
      status,
      currentPeriodStart: period.start,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: status === 'scheduled_cancel',
      canceledAt: status === 'canceled' ? canceledAt : null,
      pastDueSince:
        status === 'past_due' ? (row.pastDueSince ?? earlier(now, row.currentPeriodEnd)) : null,
      pendingTier: clearsPending ? null : row.pendingTier,
      pendingKeepJson: clearsPending ? null : row.pendingKeepJson,
      pendingChangeAt: clearsPending ? null : row.pendingChangeAt,
      pendingChangeSentAt: clearsPending || periodAdvanced ? null : row.pendingChangeSentAt,
      pendingChangeAlertedAt: clearsPending || periodAdvanced ? null : row.pendingChangeAlertedAt,
      pendingExtraSiteUnits: ended && !downgradeInFlight ? null : pendingExtraSiteUnits,
      addonEndForDowngrade: clearsPending ? false : addonEndForDowngrade,
      extraSiteUnits,
      addonStatus,
      siteLimit: limits.siteLimit,
      questionLimit: limits.questionLimit,
      monthlyItemsTier: monthly.tier,
      monthlyItemsExtraSiteUnits: monthly.extraSiteUnits,
      monthlyItemsFrom: monthly.from,
      snapshotUpdatedAt: snapshot.updatedAt ?? row.snapshotUpdatedAt,
      firstPaidAt,
      accountActiveKey: status === 'canceled' ? null : row.accountId,
    },
  });

  // The new limits are written above; the sites and questions they no longer cover are
  // paused here, in the same transaction and under the account lock taken at the entry.
  const changed = status !== row.status || plan.tier !== row.tier || periodAdvanced;
  if (plan.downgradeLanded || changed) {
    await enforceInTransaction(tx, {
      subscriptionId: row.id,
      now,
      graceDays: context.config.graceDays,
      keep: plan.downgradeLanded ? parseKeepChoice(row.pendingKeepJson) : null,
    });
  }
  if (isAccessibleStatus(status) && row.addonStatus === 'held') {
    effects.push({ kind: 'refresh-addon', subscriptionId: row.id });
  }
  // A redelivery of what is already applied is reported as such.
  const resolution =
    (recorded?.isNew ?? false) || changesStoredState(row, updated) ? 'applied' : 'unchanged';
  return outcome(resolution, row, plan.note, effects);
}

function earlier(a: Date, b: Date): Date {
  return a.getTime() <= b.getTime() ? a : b;
}

/**
 * A snapshot that changes nothing about the row: it is older than the applied one, or the
 * row ended. An ended row still learns its payment, its refund request when it is a
 * duplicate, and a new cancellation request when Creem still reports it live.
 */
async function applyHistory(
  tx: Prisma.TransactionClient,
  row: Subscription,
  snapshot: CreemSubscriptionSnapshot,
  recorded: Awaited<ReturnType<typeof recordSubscriptionPayment>>,
  firstPaidAt: Date | null,
): Promise<SyncOutcome> {
  const effects: SubscriptionEffect[] = [];
  const ended = row.status === 'canceled';
  const isDuplicate = ended && row.endReason === 'duplicate';
  if (isDuplicate && recorded !== null) {
    // Whenever a payment is recorded on a duplicate, it is refunded: it may arrive after the row.
    if (await requestRefundOfPayment(tx, row.id, 'full-14-day', recorded.payment)) {
      effects.push({ kind: 'refund-requests', subscriptionId: row.id });
    }
  } else if (firstPaidAt !== null && row.firstPaidAt === null) {
    await tx.subscription.update({ where: { id: row.id }, data: { firstPaidAt } });
  }
  if (ended && !isEndedAtCreem(snapshot.status)) {
    effects.push(
      await queueImmediateCancel(tx, {
        providerSubscriptionId: snapshot.id,
        reason: row.endReason ?? 'ended-locally',
        reopen: true,
      }),
    );
  }
  const reason = ended
    ? 'subscription already ended'
    : 'snapshot is not newer than the applied one';
  const changed = effects.length > 0 || (recorded?.isNew ?? false);
  return outcome(changed ? 'applied' : 'unchanged', row, reason, effects);
}

interface PaidPeriod {
  readonly start: Date;
  readonly end: Date;
  /** The billing period turned over and a payment covers the new one. */
  readonly advanced: boolean;
}

/**
 * D-C28: the period dates move only when a recorded payment covers the new period. A
 * past-due snapshot whose dates Creem already moved keeps the last paid period, so the
 * grace runs from its end and no budget ever opens for unpaid time.
 */
async function paidPeriod(
  tx: Prisma.TransactionClient,
  row: Subscription,
  snapshot: CreemSubscriptionSnapshot,
): Promise<PaidPeriod> {
  const start = snapshot.periodStart ?? row.currentPeriodStart;
  const end = snapshot.periodEnd ?? row.currentPeriodEnd;
  const movesForward =
    start.getTime() > row.currentPeriodStart.getTime() ||
    end.getTime() > row.currentPeriodEnd.getTime();
  if (!movesForward) return { start, end, advanced: false };
  // A payment covers the new period when it states one that reaches its end, or when it is a
  // renewal paid at (or an hour before) the end of the period that is closing: a transaction
  // that did not state its dates (recorded by the reconciliation) still counts.
  const renewalPaidFrom = new Date(row.currentPeriodEnd.getTime() - HOUR_MS);
  const covering = await tx.subscriptionPayment.count({
    where: {
      subscriptionId: row.id,
      kind: { in: ['initial', 'renewal', 'proration'] },
      refundedCents: 0,
      OR: [{ periodEnd: { gte: end } }, { kind: 'renewal', paidAt: { gte: renewalPaidFrom } }],
    },
  });
  if (covering === 0) {
    return { start: row.currentPeriodStart, end: row.currentPeriodEnd, advanced: false };
  }
  return {
    start,
    end,
    advanced: start.getTime() > row.currentPeriodStart.getTime(),
  };
}

/** Whether the update altered anything a customer or a sweep can see. */
function changesStoredState(before: Subscription, after: Subscription): boolean {
  return (
    before.status !== after.status ||
    before.tier !== after.tier ||
    before.billingPeriod !== after.billingPeriod ||
    before.currentPeriodStart.getTime() !== after.currentPeriodStart.getTime() ||
    before.currentPeriodEnd.getTime() !== after.currentPeriodEnd.getTime() ||
    before.cancelAtPeriodEnd !== after.cancelAtPeriodEnd ||
    before.extraSiteUnits !== after.extraSiteUnits ||
    before.addonStatus !== after.addonStatus ||
    before.pendingTier !== after.pendingTier ||
    before.firstPaidAt?.getTime() !== after.firstPaidAt?.getTime()
  );
}

/** An immediate cancel or a refund ends the paid time then, not at the original period end. */
function shortenedPeriodEnd(periodEnd: Date, canceledAt: Date | null): Date {
  return canceledAt !== null && canceledAt.getTime() < periodEnd.getTime() ? canceledAt : periodEnd;
}

interface ResolvedPlan {
  readonly tier: SubscriptionTier;
  readonly billingPeriod: SubscriptionBillingPeriod;
  /** A smaller plan took effect: its surplus is paused with the customer's keep choice. */
  readonly downgradeLanded: boolean;
  readonly upgradedMidPeriod: boolean;
  /** The stored pending change is now in effect (or moot). */
  readonly pendingApplied: boolean;
  readonly note: string | null;
}

/**
 * Which plan the row has after this snapshot.
 *
 * Creem changes the product the moment we send a scheduled downgrade (a day
 * before the period ends), but the customer paid for the bigger plan until then:
 * while that downgrade is in flight the local tier is HELD, and it is adopted
 * only once the period has actually turned over.
 */
function resolvePlan(
  row: Subscription,
  product: ReturnType<typeof describeSubscriptionProduct>,
  periodAdvanced: boolean,
  hasPaid: boolean,
  now: Date,
  snapshot: CreemSubscriptionSnapshot,
): ResolvedPlan {
  const current = row.tier as SubscriptionTier;
  const keep: ResolvedPlan = {
    tier: current,
    billingPeriod: row.billingPeriod as SubscriptionBillingPeriod,
    downgradeLanded: false,
    upgradedMidPeriod: false,
    pendingApplied: false,
    note:
      snapshot.productId !== null && product === null
        ? 'subscription product is not one of ours; plan kept'
        : null,
  };
  if (product?.kind !== 'base') return keep;
  const billingPeriod = product.billingPeriod;
  if (product.tier === current) return { ...keep, billingPeriod };
  const holding =
    row.pendingTier === product.tier &&
    row.pendingChangeSentAt !== null &&
    !periodAdvanced &&
    now.getTime() < row.currentPeriodEnd.getTime();
  if (holding) return { ...keep, billingPeriod };
  if (isUpgrade(current, product.tier)) {
    const midPeriod = row.status !== 'incomplete' && hasPaid && !periodAdvanced;
    return {
      tier: product.tier,
      billingPeriod,
      downgradeLanded: false,
      upgradedMidPeriod: midPeriod,
      pendingApplied: row.pendingTier !== null,
      note: null,
    };
  }
  return {
    tier: product.tier,
    billingPeriod,
    downgradeLanded: row.status !== 'incomplete',
    upgradedMidPeriod: false,
    pendingApplied: true,
    note: null,
  };
}

/**
 * D-C17: what the per-service-month items follow after this snapshot.
 * A mid-period upgrade keeps them on the old tier until the next service month;
 * a new billing period (or no change) clears the wait.
 */
function nextMonthlyItems(
  row: Subscription,
  plan: ResolvedPlan,
  periodAdvanced: boolean,
  snapshot: CreemSubscriptionSnapshot,
  periodEnd: Date,
  now: Date,
): { tier: string | null; extraSiteUnits: number | null; from: Date | null } {
  const waiting = row.monthlyItemsFrom !== null && now.getTime() < row.monthlyItemsFrom.getTime();
  if (periodAdvanced) return { tier: null, extraSiteUnits: null, from: null };
  if (plan.upgradedMidPeriod) {
    if (waiting) {
      return {
        tier: row.monthlyItemsTier,
        extraSiteUnits: row.monthlyItemsExtraSiteUnits,
        from: row.monthlyItemsFrom,
      };
    }
    return {
      tier: row.tier,
      extraSiteUnits: row.extraSiteUnits,
      from: nextServiceMonthStart(
        plan.billingPeriod,
        snapshot.periodStart ?? row.currentPeriodStart,
        periodEnd,
        now,
      ),
    };
  }
  return waiting
    ? {
        tier: row.monthlyItemsTier,
        extraSiteUnits: row.monthlyItemsExtraSiteUnits,
        from: row.monthlyItemsFrom,
      }
    : { tier: null, extraSiteUnits: null, from: null };
}
