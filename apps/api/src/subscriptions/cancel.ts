// Cancel and resume, from the customer's side.
//
// Cancelling always asks Creem for `mode: scheduled` explicitly (its default is a
// store setting): access stays until the end of the paid period and the customer
// may resume until then. A cancellation also clears any pending downgrade, and the
// extra-site add-on follows the base plan out.

import type { Subscription } from '@prisma/client';

import { conflict, notFound } from '../http/errors.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';

export async function liveSubscriptionOf(
  runtime: SubscriptionRuntime,
  accountId: string,
): Promise<Subscription> {
  const row = await runtime.prisma.subscription.findFirst({
    where: { accountId, accountActiveKey: accountId },
  });
  if (row === null) throw notFound('no subscription');
  return row;
}

async function applyAndRun(
  runtime: SubscriptionRuntime,
  providerSubscriptionId: string,
  trigger: string,
) {
  const outcome = await fetchAndApply(runtime, providerSubscriptionId, trigger);
  if (outcome !== null) await runSubscriptionEffects(runtime, outcome.effects);
}

export async function scheduleCancellation(
  runtime: SubscriptionRuntime,
  accountId: string,
): Promise<void> {
  const row = await liveSubscriptionOf(runtime, accountId);
  if (row.status === 'scheduled_cancel') return;
  if (row.status !== 'active' && row.status !== 'past_due') {
    throw conflict('SUBSCRIPTION_NOT_CANCELLABLE', 'this subscription cannot be cancelled now');
  }
  await runtime.client.cancel(row.providerSubscriptionId, 'scheduled');
  if (row.addonProviderSubscriptionId !== null && row.addonStatus === 'active') {
    await runtime.client.cancel(row.addonProviderSubscriptionId, 'scheduled');
  }
  await applyAndRun(runtime, row.providerSubscriptionId, 'api-cancel');
  if (row.addonProviderSubscriptionId !== null) {
    await applyAndRun(runtime, row.addonProviderSubscriptionId, 'api-cancel-addon');
  }
}

export async function resumeSubscription(
  runtime: SubscriptionRuntime,
  accountId: string,
): Promise<void> {
  const row = await liveSubscriptionOf(runtime, accountId);
  if (
    row.status !== 'scheduled_cancel' ||
    runtime.now().getTime() >= row.currentPeriodEnd.getTime()
  ) {
    throw conflict('SUBSCRIPTION_NOT_RESUMABLE', 'this subscription cannot be resumed');
  }
  await runtime.client.resume(row.providerSubscriptionId);
  if (row.addonProviderSubscriptionId !== null && row.addonStatus === 'scheduled_cancel') {
    await runtime.client.resume(row.addonProviderSubscriptionId);
  }
  await applyAndRun(runtime, row.providerSubscriptionId, 'api-resume');
  if (row.addonProviderSubscriptionId !== null) {
    await applyAndRun(runtime, row.addonProviderSubscriptionId, 'api-resume-addon');
  }
}
