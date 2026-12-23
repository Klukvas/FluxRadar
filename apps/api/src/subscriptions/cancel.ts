// Cancel and resume, from the customer's side. Resume also takes a paused subscription.
//
// Cancelling always asks Creem for `mode: scheduled` explicitly (its default is a
// store setting): access stays until the end of the paid period and the customer
// may resume until then. A cancellation also clears any pending downgrade, and the
// extra-site add-on follows the base plan out.

import type { Subscription } from '@prisma/client';

import { conflict, notFound } from '../http/errors.ts';
import { describeError } from '../http/logger.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import { isAccessibleStatus } from './subscription-state.ts';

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

/** The base plan itself can be resumed: paused, or cancelled for the period end that has not come. */
function isBaseResumable(
  row: Pick<Subscription, 'status' | 'currentPeriodEnd'>,
  now: Date,
): boolean {
  if (row.status === 'paused') return true;
  return row.status === 'scheduled_cancel' && now.getTime() < row.currentPeriodEnd.getTime();
}

/** A paused or cancelling add-on that the customer can bring back (it is its own Creem subscription). */
function isAddonResumable(
  row: Pick<Subscription, 'addonProviderSubscriptionId' | 'addonStatus'>,
): boolean {
  return (
    row.addonProviderSubscriptionId !== null &&
    (row.addonStatus === 'scheduled_cancel' || row.addonStatus === 'paused')
  );
}

/**
 * A scheduled cancellation can be taken back until the paid period ends. A paused
 * subscription holds the account's one live slot, so it can always be resumed: there is
 * no other way out of it (a new checkout is refused while the slot is taken). A paused
 * add-on under a live base plan can be resumed on its own, so a resume of the base that
 * left the add-on paused can be asked for again.
 */
export function isResumable(
  row: Pick<
    Subscription,
    'status' | 'currentPeriodEnd' | 'addonProviderSubscriptionId' | 'addonStatus'
  >,
  now: Date,
): boolean {
  if (isBaseResumable(row, now)) return true;
  return (
    isAccessibleStatus(row.status) &&
    row.addonProviderSubscriptionId !== null &&
    row.addonStatus === 'paused'
  );
}

export async function resumeSubscription(
  runtime: SubscriptionRuntime,
  accountId: string,
): Promise<void> {
  const row = await liveSubscriptionOf(runtime, accountId);
  const now = runtime.now();
  if (!isResumable(row, now)) {
    throw conflict('SUBSCRIPTION_NOT_RESUMABLE', 'this subscription cannot be resumed');
  }
  if (isBaseResumable(row, now)) await runtime.client.resume(row.providerSubscriptionId);
  // The add-on is a second Creem call that can fail on its own. The base plan is applied
  // anyway (it was resumed), the add-on stays paused and `canResume` stays true, so the
  // customer asks again; the call that failed is reported after the base is settled.
  const addonFailure = await resumeAddon(runtime, row);
  // Access comes back only through the snapshot below: it is applied when Creem reports the
  // subscription active with a payment on record, not because the call returned.
  await applyAndRun(runtime, row.providerSubscriptionId, 'api-resume');
  if (row.addonProviderSubscriptionId !== null && addonFailure === null) {
    await applyAndRun(runtime, row.addonProviderSubscriptionId, 'api-resume-addon');
  }
  if (addonFailure !== null) throw addonFailure.error;
}

async function resumeAddon(
  runtime: SubscriptionRuntime,
  row: Subscription,
): Promise<{ readonly error: unknown } | null> {
  if (!isAddonResumable(row) || row.addonProviderSubscriptionId === null) return null;
  try {
    await runtime.client.resume(row.addonProviderSubscriptionId);
    return null;
  } catch (error) {
    runtime.logger.warn('add-on resume failed', { error: describeError(error) });
    await runtime.ownerAlert.notify({
      subject: 'Extra-site add-on could not be resumed',
      detail: `Account ${row.accountId}: the customer resumed subscription ${row.providerSubscriptionId}, but resuming add-on ${row.addonProviderSubscriptionId} at Creem failed. The add-on stays paused and the customer can ask again.`,
    });
    return { error };
  }
}
