// Sends the downgrades and add-on decreases that are due.
//
// A pending downgrade is sent to Creem from 72 hours before the period ends (or the
// configured lead, if longer), with `proration-none` so nothing is refunded, and is
// retried every pass. It is skipped for a subscription that is scheduled to cancel,
// past due or cancelled: those lose the pending change anyway. The row is claimed
// (`pendingChangeSentAt`) before the call so two sweeps cannot send it twice, and
// released again if Creem could not be reached.
//
// Two alerts guard the window: the owner hears if the downgrade is still unsent 6 hours
// before the period ends, and if the period turned over before it was sent (the renewal
// may have charged the old plan's price; the downgrade is sent at once and refunding the
// difference is the owner's call).

import type { Subscription } from '@prisma/client';

import { CreemApiError } from '../billing/creem/client.ts';
import { describeError } from '../http/logger.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import { subscriptionProductId } from './creem-subscription-config.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import { DOWNGRADE_UNSENT_ALERT_HOURS, HOUR_MS, downgradeLeadMs } from './subscription-state.ts';

export interface DowngradeSweepResult {
  readonly downgradesSent: number;
  readonly addonDecreasesSent: number;
}

export async function runDowngradeSweep(
  runtime: SubscriptionRuntime,
): Promise<DowngradeSweepResult> {
  const now = runtime.now();
  const due = await runtime.prisma.subscription.findMany({
    where: {
      pendingTier: { not: null },
      pendingChangeSentAt: null,
      pendingChangeAt: { lte: now },
      status: 'active',
    },
    orderBy: { currentPeriodEnd: 'asc' },
    take: 100,
  });
  let downgradesSent = 0;
  for (const row of due) {
    try {
      await alertIfMissed(runtime, row, now);
      if (await sendDowngrade(runtime, row.id)) downgradesSent += 1;
    } catch (error) {
      runtime.logger.warn('scheduled downgrade could not be sent', {
        subscriptionId: row.id,
        error: describeError(error),
      });
    }
  }
  await alertIfUnsentSoon(runtime, now);
  return { downgradesSent, addonDecreasesSent: await sendAddonDecreases(runtime) };
}

/** The period ended (or turned over) before the downgrade was sent. */
function missedItsWindow(row: Subscription, now: Date): boolean {
  const turnedOver = row.pendingChangeAt !== null && row.pendingChangeAt < row.currentPeriodStart;
  return turnedOver || now.getTime() >= row.currentPeriodEnd.getTime();
}

async function claimAlert(runtime: SubscriptionRuntime, row: Subscription): Promise<boolean> {
  const claimed = await runtime.prisma.subscription.updateMany({
    where: {
      id: row.id,
      pendingChangeAlertedAt: row.pendingChangeAlertedAt,
      pendingChangeSentAt: null,
    },
    data: { pendingChangeAlertedAt: runtime.now() },
  });
  return claimed.count === 1;
}

async function alertIfMissed(
  runtime: SubscriptionRuntime,
  row: Subscription,
  now: Date,
): Promise<void> {
  if (!missedItsWindow(row, now)) return;
  // Once per missed window: the warning that came before the period end does not count.
  const alreadyToldAfterEnd =
    row.pendingChangeAlertedAt !== null &&
    (now.getTime() < row.currentPeriodEnd.getTime() ||
      row.pendingChangeAlertedAt.getTime() >= row.currentPeriodEnd.getTime());
  if (alreadyToldAfterEnd || !(await claimAlert(runtime, row))) return;
  const charged = await hasRecordedRenewal(runtime, row);
  const consequence = charged
    ? "so the renewal was charged at the old plan's price"
    : "so the renewal may have been charged at the old plan's price (no renewal payment is recorded yet)";
  await runtime.ownerAlert.notify({
    subject: 'Scheduled downgrade missed its window',
    detail: `Subscription ${row.providerSubscriptionId} (account ${row.accountId}): the downgrade to ${row.pendingTier ?? '?'} was not sent before the period turned over, ${consequence}. It is being sent now. Refunding the difference is your call.`,
  });
}

/** Whether a renewal payment of the current period is on record. */
async function hasRecordedRenewal(
  runtime: SubscriptionRuntime,
  row: Subscription,
): Promise<boolean> {
  const count = await runtime.prisma.subscriptionPayment.count({
    where: {
      subscriptionId: row.id,
      kind: 'renewal',
      paidAt: { gte: new Date(row.currentPeriodStart.getTime() - HOUR_MS) },
    },
  });
  return count > 0;
}

/** Still unsent shortly before the period ends: the owner can act before the renewal is charged. */
async function alertIfUnsentSoon(runtime: SubscriptionRuntime, now: Date): Promise<void> {
  const soon = new Date(now.getTime() + DOWNGRADE_UNSENT_ALERT_HOURS * HOUR_MS);
  const rows = await runtime.prisma.subscription.findMany({
    where: {
      pendingTier: { not: null },
      pendingChangeSentAt: null,
      pendingChangeAlertedAt: null,
      status: 'active',
      currentPeriodEnd: { gt: now, lte: soon },
    },
    take: 100,
  });
  for (const row of rows) {
    if (!(await claimAlert(runtime, row))) continue;
    await runtime.ownerAlert.notify({
      subject: 'Scheduled downgrade still unsent',
      detail: `Subscription ${row.providerSubscriptionId} (account ${row.accountId}): the downgrade to ${row.pendingTier ?? '?'} is still not sent to Creem and the period ends within ${DOWNGRADE_UNSENT_ALERT_HOURS} hours. It keeps being retried every hour.`,
    });
  }
}

async function sendDowngrade(
  runtime: SubscriptionRuntime,
  subscriptionId: string,
): Promise<boolean> {
  const claimed = await runtime.prisma.subscription.updateMany({
    where: {
      id: subscriptionId,
      pendingChangeSentAt: null,
      pendingTier: { not: null },
      status: 'active',
    },
    data: { pendingChangeSentAt: runtime.now() },
  });
  if (claimed.count !== 1) return false;
  const row = await runtime.prisma.subscription.findUniqueOrThrow({
    where: { id: subscriptionId },
  });
  const release = () =>
    runtime.prisma.subscription.updateMany({
      where: { id: subscriptionId },
      data: { pendingChangeSentAt: null },
    });
  const productId =
    row.pendingTier === null
      ? null
      : subscriptionProductId(runtime.config, {
          kind: 'base',
          tier: row.pendingTier as 'Monitor' | 'Pro' | 'Agency',
          billingPeriod: row.billingPeriod as 'month' | 'year',
        });
  if (productId === null) {
    await release();
    await runtime.ownerAlert.notify({
      subject: 'Scheduled downgrade has no Creem product',
      detail: `Subscription ${row.providerSubscriptionId}: no product is configured for ${row.pendingTier ?? '?'} (${row.billingPeriod}).`,
    });
    return false;
  }
  try {
    await runtime.client.upgrade({
      subscriptionId: row.providerSubscriptionId,
      productId,
      updateBehavior: 'proration-none',
    });
  } catch (error) {
    // Nothing was sent: the next sweep tries again. (A timeout may have been sent;
    // the snapshot the retry fetches shows the product already changed.)
    await release();
    if (
      error instanceof CreemApiError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 429
    ) {
      await runtime.ownerAlert.notify({
        subject: 'Creem refused a scheduled downgrade',
        detail: `Subscription ${row.providerSubscriptionId}: ${error.detail ?? error.message}`,
      });
    }
    throw error;
  }
  const outcome = await fetchAndApply(runtime, row.providerSubscriptionId, 'downgrade-sweep');
  if (outcome !== null) await runSubscriptionEffects(runtime, outcome.effects);
  return true;
}

/** True while the row still holds the decrease that was loaded, so it is still the customer's wish. */
async function claimAddonDecrease(
  runtime: SubscriptionRuntime,
  row: Subscription,
  pending: number,
): Promise<boolean> {
  const claimed = await runtime.prisma.subscription.updateMany({
    where: {
      id: row.id,
      pendingExtraSiteUnits: pending,
      extraSiteUnits: row.extraSiteUnits,
      addonStatus: 'active',
    },
    data: { pendingExtraSiteUnits: pending },
  });
  return claimed.count === 1;
}

/** The one call that is left unguarded: a customer change that landed during it needs a person to reconcile. */
async function alertIfDecreaseRaced(
  runtime: SubscriptionRuntime,
  row: Subscription,
  pending: number,
): Promise<void> {
  const after = await runtime.prisma.subscription.findUnique({ where: { id: row.id } });
  if (after !== null && after.pendingExtraSiteUnits === pending) return;
  await runtime.ownerAlert.notify({
    subject: 'Extra-site decrease raced with a customer change',
    detail: `Subscription ${row.providerSubscriptionId} (account ${row.accountId}): a decrease to ${pending} extra sites was sent to Creem while the customer changed them. Check the add-on units at Creem against what the customer asked for.`,
  });
}

/** A decrease (not an end) of the add-on units, due the base's lead (72 h floor) before the add-on's own period ends. */
async function sendAddonDecreases(runtime: SubscriptionRuntime): Promise<number> {
  const now = runtime.now();
  const leadMs = downgradeLeadMs(runtime.config.downgradeLeadHours);
  const rows = await runtime.prisma.subscription.findMany({
    where: {
      pendingExtraSiteUnits: { gt: 0 },
      addonProviderSubscriptionId: { not: null },
      addonStatus: 'active',
      addonCurrentPeriodEnd: { gt: now, lte: new Date(now.getTime() + leadMs) },
    },
    take: 100,
  });
  let sent = 0;
  for (const row of rows) {
    try {
      const addonId = row.addonProviderSubscriptionId;
      const pending = row.pendingExtraSiteUnits;
      if (addonId === null || pending === null) continue;
      const snapshot = await runtime.client.getSubscription(addonId);
      const item = snapshot?.items[0];
      if (item?.id == null || snapshot === null) continue;
      if (item.units !== pending) {
        // The row is checked again right before the call: a raise made since it was loaded
        // cleared the stored decrease, and a stale decrease would take the paid units away.
        if (!(await claimAddonDecrease(runtime, row, pending))) continue;
        await runtime.client.updateUnits({
          subscriptionId: addonId,
          itemId: item.id,
          units: pending,
          updateBehavior: 'proration-none',
        });
        sent += 1;
        await alertIfDecreaseRaced(runtime, row, pending);
      }
      const outcome = await fetchAndApply(runtime, addonId, 'addon-decrease-sweep');
      if (outcome !== null) await runSubscriptionEffects(runtime, outcome.effects);
    } catch (error) {
      runtime.logger.warn('add-on decrease could not be sent', {
        subscriptionId: row.id,
        error: describeError(error),
      });
    }
  }
  return sent;
}
