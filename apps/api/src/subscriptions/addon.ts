// The extra-site add-on, from the customer's side: more sites now, fewer at the
// end of the add-on's period, none by cancelling it.

import type { Subscription } from '@prisma/client';

import { conflict } from '../http/errors.ts';
import { isAddonLapsed } from './addon-lapse.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import { cancelAtCreem, liveSubscriptionOf } from './cancel.ts';
import type { CreemSubscriptionSnapshot } from './creem-subscription-client.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import { EXTRA_SITE_TIER } from './subscription-state.ts';

export type ExtraSitesResult = 'added' | 'decrease-scheduled' | 'ending' | 'unchanged';

function isAddonEnding(row: Pick<Subscription, 'addonStatus' | 'pendingExtraSiteUnits'>): boolean {
  return row.addonStatus === 'scheduled_cancel' || row.pendingExtraSiteUnits === 0;
}

function unitsAtCreem(snapshot: CreemSubscriptionSnapshot | null): number {
  return (snapshot?.items ?? []).reduce((sum, item) => sum + Math.max(0, item.units), 0);
}

/**
 * The add-on row as Creem has it now when it is past due: a renewal Creem already
 * collected whose webhook is not applied yet must not be read as a lapsed add-on.
 */
async function liveSubscriptionFresh(
  runtime: SubscriptionRuntime,
  accountId: string,
  run: (addonId: string, trigger: string) => Promise<void>,
): Promise<Subscription> {
  const row = await liveSubscriptionOf(runtime, accountId);
  if (row.addonProviderSubscriptionId === null || row.addonStatus !== 'past_due') return row;
  await run(row.addonProviderSubscriptionId, 'api-addon-refresh');
  return liveSubscriptionOf(runtime, accountId);
}

export async function changeExtraSites(
  runtime: SubscriptionRuntime,
  accountId: string,
  units: number,
): Promise<ExtraSitesResult> {
  const run = async (addonId: string, trigger: string): Promise<void> => {
    const outcome = await fetchAndApply(runtime, addonId, trigger);
    if (outcome !== null) await runSubscriptionEffects(runtime, outcome.effects);
  };
  const row = await liveSubscriptionFresh(runtime, accountId, run);
  const addonId = row.addonProviderSubscriptionId;
  if (row.tier !== EXTRA_SITE_TIER || row.status !== 'active') {
    throw conflict('BASE_PLAN_REQUIRED', 'extra sites need an active Agency plan');
  }
  if (addonId === null || row.addonStatus === 'canceled' || row.addonStatus === 'held') {
    throw conflict('ADDON_MISSING', 'there are no extra sites to change; add them first');
  }
  // An add-on that is ending keeps its units to the period end: raising it would charge for
  // sites that still end, and a set-back to the current number would be silently lost (D-C33).
  if (isAddonEnding(row)) {
    if (units !== 0) {
      throw conflict('ADDON_ENDING', 'the extra sites are ending; they cannot be changed now');
    }
    if (row.addonStatus === 'scheduled_cancel') return 'ending';
  }
  if (units === row.extraSiteUnits && row.pendingExtraSiteUnits === null) return 'unchanged';

  if (units !== 0 && (units > row.extraSiteUnits || row.pendingExtraSiteUnits !== null)) {
    const snapshot = await runtime.client.getSubscription(addonId);
    const itemId = snapshot?.items[0]?.id ?? null;
    if (itemId === null)
      throw conflict('ADDON_UNREADABLE', 'the extra sites could not be read; try again shortly');
    // Creem already holds a smaller count (a decrease sent for the period end): a charge
    // would be computed from it, not from the count the customer was shown, and a change
    // of the stored decrease can no longer reach Creem (D-C33).
    if (unitsAtCreem(snapshot) < row.extraSiteUnits) {
      throw conflict(
        'ADDON_CHANGE_PENDING',
        'a decrease of the extra sites is waiting for the end of their period; change them after it',
      );
    }
    if (units > row.extraSiteUnits) {
      await runtime.client.updateUnits({
        subscriptionId: addonId,
        itemId,
        units,
        updateBehavior: 'proration-charge-immediately',
      });
      await runtime.prisma.subscription.update({
        where: { id: row.id },
        data: { pendingExtraSiteUnits: null },
      });
      await run(addonId, 'api-addon-increase');
      return 'added';
    }
  }
  if (units === 0) return endExtraSites(runtime, row, addonId, run);
  if (units === row.extraSiteUnits) {
    // A set-back to the current number while a decrease is only stored: Creem holds the full
    // count, so the stored decrease is simply dropped; "changes to N" would name no change.
    await runtime.prisma.subscription.update({
      where: { id: row.id },
      data: { pendingExtraSiteUnits: null },
    });
    return 'unchanged';
  }
  // Fewer, not none: stored here, sent to Creem 72 hours (D-C32) before the add-on's period ends.
  await runtime.prisma.subscription.update({
    where: { id: row.id },
    data: { pendingExtraSiteUnits: units },
  });
  return 'decrease-scheduled';
}

async function endExtraSites(
  runtime: SubscriptionRuntime,
  row: Subscription,
  addonId: string,
  run: (addonId: string, trigger: string) => Promise<void>,
): Promise<ExtraSitesResult> {
  if (await isAddonLapsed(runtime.prisma, runtime.now(), row)) {
    // The unpaid add-on has no paid time left: an overdue invoice must not be collected
    // after the customer said stop. The snapshot ends the row and its sites.
    await cancelAtCreem(runtime, addonId, 'immediate');
    await run(addonId, 'api-addon-end');
    return 'ending';
  }
  await runtime.client.cancel(addonId, 'scheduled');
  await runtime.prisma.subscription.update({
    where: { id: row.id },
    data: { pendingExtraSiteUnits: 0 },
  });
  await run(addonId, 'api-addon-end');
  return 'ending';
}
