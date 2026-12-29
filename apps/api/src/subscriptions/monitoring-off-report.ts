// Live subscriptions while the master monitoring flag is off.
//
// With MONITORING_ENABLED unset the monitoring routes are not mounted and nothing is
// scheduled, yet customers may still be paying: their money-moving state (renewals,
// cancellations, refunds) keeps being handled by the subscription sweeps, and the owner
// has to know that what they bought is switched off. The boot log says it once
// (integrations/diagnostics.ts); this tells the owner by email, once per process.

import { ACCESSIBLE_STATUSES } from './subscription-state.ts';
import type { SubscriptionRuntime } from './runtime.ts';

export async function countPayingSubscriptions(
  runtime: Pick<SubscriptionRuntime, 'prisma'>,
): Promise<number> {
  return runtime.prisma.subscription.count({ where: { status: { in: [...ACCESSIBLE_STATUSES] } } });
}

/** A check that alerts the owner the first time it finds paying subscriptions, and never again. */
export function createMonitoringOffReporter(runtime: SubscriptionRuntime): () => Promise<boolean> {
  let alerted = false;
  return async () => {
    if (alerted) return false;
    const live = await countPayingSubscriptions(runtime);
    if (live === 0) return false;
    alerted = true;
    await runtime.ownerAlert.notify({
      subject: 'Monitoring is switched off while customers are subscribed',
      detail: `${live} paying monitoring subscription(s) exist, but MONITORING_ENABLED is not on: those customers get no monitoring and cannot open the subscription screen. Billing keeps running (renewals, cancellations and refunds are still handled). Switch monitoring on, or cancel and refund them.`,
    });
    return true;
  };
}
