// The extra-site add-on, from the customer's side: more sites now, fewer at the
// end of the add-on's period, none by cancelling it.

import { conflict } from '../http/errors.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import { liveSubscriptionOf } from './cancel.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import { EXTRA_SITE_TIER } from './subscription-state.ts';

export type ExtraSitesResult = 'added' | 'decrease-scheduled' | 'ending' | 'unchanged';

export async function changeExtraSites(
  runtime: SubscriptionRuntime,
  accountId: string,
  units: number,
): Promise<ExtraSitesResult> {
  const row = await liveSubscriptionOf(runtime, accountId);
  const addonId = row.addonProviderSubscriptionId;
  if (row.tier !== EXTRA_SITE_TIER || row.status !== 'active') {
    throw conflict('BASE_PLAN_REQUIRED', 'extra sites need an active Agency plan');
  }
  if (addonId === null || row.addonStatus === 'canceled' || row.addonStatus === 'held') {
    throw conflict('ADDON_MISSING', 'there are no extra sites to change; add them first');
  }
  if (units === row.extraSiteUnits && row.pendingExtraSiteUnits === null) return 'unchanged';

  const run = async (trigger: string): Promise<void> => {
    const outcome = await fetchAndApply(runtime, addonId, trigger);
    if (outcome !== null) await runSubscriptionEffects(runtime, outcome.effects);
  };

  if (units > row.extraSiteUnits) {
    const snapshot = await runtime.client.getSubscription(addonId);
    const itemId = snapshot?.items[0]?.id ?? null;
    if (itemId === null)
      throw conflict('ADDON_UNREADABLE', 'the extra sites could not be read; try again shortly');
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
    await run('api-addon-increase');
    return 'added';
  }
  if (units === 0) {
    await runtime.client.cancel(addonId, 'scheduled');
    await runtime.prisma.subscription.update({
      where: { id: row.id },
      data: { pendingExtraSiteUnits: 0 },
    });
    await run('api-addon-end');
    return 'ending';
  }
  // Fewer, not none: stored here, sent to Creem a day before the add-on's period ends.
  await runtime.prisma.subscription.update({
    where: { id: row.id },
    data: { pendingExtraSiteUnits: units },
  });
  return 'decrease-scheduled';
}
