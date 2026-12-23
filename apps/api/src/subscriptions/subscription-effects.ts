// Runs the work a committed state change left behind (see effect-types.ts).
//
// Each effect is attempted once, in order; a failure is logged and the next one
// still runs, because every effect is also repaired by a sweep (reconciliation
// re-reads Creem, the refund and cancel sweeps resend their durable requests, the
// hourly pass re-enforces limits). Nothing here throws.

import { fetchAndApply } from './apply-snapshot.ts';
import { settleCancelRequest } from './cancel-requests.ts';
import { describeError } from '../http/logger.ts';
import type { SubscriptionEffect } from './effect-types.ts';
import { enforceSubscriptionState } from './enforce-limits.ts';
import { runRefundRequests } from './refunds.ts';
import type { SubscriptionRuntime } from './runtime.ts';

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
      // The request was recorded with the state change (cancel-queue.ts); a failure here
      // leaves it pending for the hourly pass.
      await settleCancelRequest(runtime, effect.providerSubscriptionId, runSubscriptionEffects);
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
        ...(effect.surplusPauseReason === undefined
          ? {}
          : { surplusPauseReason: effect.surplusPauseReason }),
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
