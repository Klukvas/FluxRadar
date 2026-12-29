// "Is this subscription really over?" - asked before access is denied near the
// end of a period, because Creem's renewal event can arrive late or never.

import type { AccessRefresher } from '../monitoring/access-port.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';

/** Fetches the subscription, applies it and runs what it led to. Returns whether anything changed. */
export async function refreshSubscriptionNow(
  runtime: SubscriptionRuntime,
  providerSubscriptionId: string,
  trigger: string,
): Promise<boolean> {
  const outcome = await fetchAndApply(runtime, providerSubscriptionId, trigger);
  if (outcome === null) return false;
  await runSubscriptionEffects(runtime, outcome.effects);
  return outcome.resolution === 'applied';
}

/** The scheduler's refresher: it knows our subscription id, Creem knows its own. */
export function createAccessRefresher(runtime: SubscriptionRuntime): AccessRefresher {
  return {
    async refreshSubscription(subscriptionId: string): Promise<boolean> {
      const row = await runtime.prisma.subscription.findFirst({
        where: { OR: [{ id: subscriptionId }, { providerSubscriptionId: subscriptionId }] },
        select: { providerSubscriptionId: true },
      });
      if (row === null) return false;
      return refreshSubscriptionNow(runtime, row.providerSubscriptionId, 'access-refresh');
    },
  };
}
