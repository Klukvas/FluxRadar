// Sends the downgrades and add-on decreases that are due.
//
// A pending downgrade is sent to Creem `MONITORING_DOWNGRADE_LEAD_HOURS` before the
// period ends, with `proration-none` so nothing is refunded. It is skipped for a
// subscription that is scheduled to cancel, past due or cancelled: those lose the
// pending change anyway. The row is claimed (`pendingChangeSentAt`) before the call
// so two sweeps cannot send it twice, and released again if Creem could not be reached.

import { CreemApiError } from '../billing/creem/client.ts';
import { describeError } from '../http/logger.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import { subscriptionProductId } from './creem-subscription-config.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import { HOUR_MS } from './subscription-state.ts';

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
      currentPeriodEnd: { gt: now },
      status: 'active',
    },
    take: 100,
  });
  let downgradesSent = 0;
  for (const row of due) {
    try {
      if (await sendDowngrade(runtime, row.id)) downgradesSent += 1;
    } catch (error) {
      runtime.logger.warn('scheduled downgrade could not be sent', {
        subscriptionId: row.id,
        error: describeError(error),
      });
    }
  }
  return { downgradesSent, addonDecreasesSent: await sendAddonDecreases(runtime) };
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

/** A decrease (not an end) of the add-on units, due a lead before the add-on's own period ends. */
async function sendAddonDecreases(runtime: SubscriptionRuntime): Promise<number> {
  const now = runtime.now();
  const leadMs = runtime.config.downgradeLeadHours * HOUR_MS;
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
        await runtime.client.updateUnits({
          subscriptionId: addonId,
          itemId: item.id,
          units: pending,
          updateBehavior: 'proration-none',
        });
        sent += 1;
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
