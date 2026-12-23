// Runs the work a committed state change left behind (see effect-types.ts).
//
// Each effect is attempted once, in order; a failure is logged and the next one
// still runs, because every effect is also repaired by a sweep (reconciliation
// re-reads Creem, the refund sweep resends requests, the hourly pass re-enforces
// limits). Nothing here throws.

import { fetchAndApply } from './apply-snapshot.ts';
import { describeError } from '../http/logger.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import { enforceSubscriptionState } from './enforce-limits.ts';
import { runRefundRequests } from './refunds.ts';
import type { SubscriptionRuntime } from './runtime.ts';

/** Cancels at Creem right away and records what Creem then reports. */
export async function cancelAtCreemNow(
  runtime: SubscriptionRuntime,
  providerSubscriptionId: string,
): Promise<void> {
  await runtime.client.cancel(providerSubscriptionId, 'immediate');
  await fetchAndApply(runtime, providerSubscriptionId, 'cancel-immediately');
}

export async function runSubscriptionEffects(
  runtime: SubscriptionRuntime,
  effects: readonly SubscriptionEffect[],
): Promise<void> {
  for (const effect of effects) {
    try {
      await runEffect(runtime, effect);
    } catch (error) {
      runtime.logger.warn('subscription effect failed; a sweep will repair it', {
        effect: effect.kind,
        error: describeError(error),
      });
    }
  }
}

async function runEffect(runtime: SubscriptionRuntime, effect: SubscriptionEffect): Promise<void> {
  switch (effect.kind) {
    case 'cancel-immediately':
      await cancelAtCreemNow(runtime, effect.providerSubscriptionId);
      return;
    case 'refund-requests':
      await runRefundRequests(runtime, effect.subscriptionId);
      return;
    case 'refund-transaction':
      await runtime.client.refundTransaction(effect.transactionId);
      return;
    case 'enforce':
      await enforceSubscriptionState(runtime.prisma, {
        subscriptionId: effect.subscriptionId,
        now: runtime.now(),
        graceDays: runtime.config.graceDays,
        keep: effect.keep,
        ...(effect.endedReason === undefined ? {} : { endedReason: effect.endedReason }),
      });
      return;
    case 'refresh-addon': {
      const row = await runtime.prisma.subscription.findUnique({
        where: { id: effect.subscriptionId },
        select: { addonProviderSubscriptionId: true },
      });
      if (row?.addonProviderSubscriptionId) {
        await fetchAndApply(runtime, row.addonProviderSubscriptionId, 'refresh-addon');
      }
      return;
    }
    case 'owner-alert':
      await runtime.ownerAlert.notify({ subject: effect.subject, detail: effect.detail });
      return;
  }
}
