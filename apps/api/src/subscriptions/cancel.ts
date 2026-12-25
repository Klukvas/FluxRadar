// Cancel and resume, from the customer's side. Resume also takes a paused subscription.
//
// Cancelling always names the mode to Creem explicitly (its default is a store setting).
// `scheduled`: access stays until the end of the paid period and the customer may resume
// until then. `immediate` (D-C33): only for a past-due subscription whose paid period has
// already ended, so an overdue invoice is not collected after the customer cancelled.
// A cancellation also clears any pending downgrade, and the extra-site add-on follows the
// base plan out.

import type { Subscription } from '@prisma/client';

import { CreemApiError } from '../billing/creem/client.ts';
import { conflict, notFound } from '../http/errors.ts';
import { describeError } from '../http/logger.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import { isAccessibleStatus, isEndedAtCreem } from './subscription-state.ts';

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

/**
 * A `past_due` subscription whose paid period has already ended has no access left to
 * keep (D-C28: its period stays the last paid one). A scheduled cancel would leave Creem
 * free to collect the overdue invoice after the customer said stop, so it ends at once.
 * Inside the paid period, and for every other state, access runs to the period end.
 */
export function cancelModeFor(
  row: Pick<Subscription, 'status' | 'currentPeriodEnd'>,
  now: Date,
): 'immediate' | 'scheduled' {
  const paidPeriodEnded = now.getTime() >= row.currentPeriodEnd.getTime();
  return row.status === 'past_due' && paidPeriodEnded ? 'immediate' : 'scheduled';
}

/** Creem refuses a cancel it has already carried out: the caller then reads the subscription as it is. */
export async function cancelAtCreem(
  runtime: SubscriptionRuntime,
  providerSubscriptionId: string,
  mode: 'immediate' | 'scheduled',
): Promise<void> {
  try {
    await runtime.client.cancel(providerSubscriptionId, mode);
  } catch (error) {
    if (mode !== 'immediate' || !(error instanceof CreemApiError) || error.status >= 500) {
      throw error;
    }
    // A retry after a call whose answer was lost: fine when Creem already shows it ended.
    const snapshot = await runtime.client.getSubscription(providerSubscriptionId);
    if (snapshot === null || !isEndedAtCreem(snapshot.status)) throw error;
  }
}

/**
 * The row as Creem has it now. The mode of a cancel depends on the status and the paid
 * period, and a stale local row (a renewal Creem already collected whose webhook is not
 * applied yet) would end a period the customer just paid for with no refund, so the
 * snapshot is applied first and the row is read again under the usual lock order.
 */
async function liveSubscriptionFreshFromCreem(
  runtime: SubscriptionRuntime,
  accountId: string,
): Promise<Subscription | null> {
  const stale = await liveSubscriptionOf(runtime, accountId);
  await applyAndRun(runtime, stale.providerSubscriptionId, 'api-cancel-refresh');
  // Null when Creem shows it ended already (a retry after a lost answer): nothing is left to cancel.
  return runtime.prisma.subscription.findFirst({
    where: { accountId, accountActiveKey: accountId },
  });
}

export async function scheduleCancellation(
  runtime: SubscriptionRuntime,
  accountId: string,
): Promise<void> {
  const row = await liveSubscriptionFreshFromCreem(runtime, accountId);
  if (row === null || row.status === 'scheduled_cancel') return;
  if (row.status !== 'active' && row.status !== 'past_due') {
    throw conflict('SUBSCRIPTION_NOT_CANCELLABLE', 'this subscription cannot be cancelled now');
  }
  const mode = cancelModeFor(row, runtime.now());
  await cancelAtCreem(runtime, row.providerSubscriptionId, mode);
  if (mode === 'immediate') {
    // The snapshot below ends the row, and ending the base plan queues the add-on's own
    // immediate cancel in the same transaction, so nothing is sent for it here.
    await applyAndRun(runtime, row.providerSubscriptionId, 'api-cancel');
    return;
  }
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

export interface ResumeOutcome {
  /**
   * The base plan came back but the add-on's own resume failed: the customer is told,
   * the add-on stays paused and `canResume` stays true so they can ask again.
   */
  readonly addonResumeFailed: boolean;
}

export async function resumeSubscription(
  runtime: SubscriptionRuntime,
  accountId: string,
): Promise<ResumeOutcome> {
  const row = await liveSubscriptionOf(runtime, accountId);
  const now = runtime.now();
  if (!isResumable(row, now)) {
    throw conflict('SUBSCRIPTION_NOT_RESUMABLE', 'this subscription cannot be resumed');
  }
  const baseResumed = isBaseResumable(row, now);
  if (baseResumed) await runtime.client.resume(row.providerSubscriptionId);
  // The add-on is a second Creem call that can fail on its own. The base plan is applied
  // anyway (it was resumed), the add-on stays paused and `canResume` stays true, so the
  // customer asks again.
  const addonFailure = await resumeAddon(runtime, row);
  // Access comes back only through the snapshot below: it is applied when Creem reports the
  // subscription active with a payment on record, not because the call returned.
  await applyAndRun(runtime, row.providerSubscriptionId, 'api-resume');
  if (row.addonProviderSubscriptionId !== null && addonFailure === null) {
    await applyAndRun(runtime, row.addonProviderSubscriptionId, 'api-resume-addon');
  }
  if (addonFailure === null) return { addonResumeFailed: false };
  // Nothing came back in this call (only the add-on was asked for): that is a failure
  // of the call, not a partial success.
  if (!baseResumed) throw addonFailure.error;
  return { addonResumeFailed: true };
}

async function resumeAddon(
  runtime: SubscriptionRuntime,
  row: Subscription,
): Promise<{ readonly error: unknown } | null> {
  const addonId = row.addonProviderSubscriptionId;
  if (!isAddonResumable(row) || addonId === null) return null;
  try {
    await runtime.client.resume(addonId);
  } catch (error) {
    runtime.logger.warn('add-on resume failed', { error: describeError(error) });
    await alertAddonResumeOnce(runtime, row, addonId);
    return { error };
  }
  await runtime.prisma.monitoringJob.deleteMany({ where: { dedupKey: addonAlertKey(addonId) } });
  return null;
}

const ADDON_RESUME_ALERT_KIND = 'addon-resume-alert';

function addonAlertKey(addonProviderSubscriptionId: string): string {
  return `${ADDON_RESUME_ALERT_KIND}:${addonProviderSubscriptionId}`;
}

/**
 * Once per add-on until it resumes: the customer can press resume again and again, and
 * the owner needs to hear about the add-on, not about every press. The marker row is a
 * finished job with no finish time (the sweep of finished jobs never matches it); a
 * successful resume removes it.
 */
async function alertAddonResumeOnce(
  runtime: SubscriptionRuntime,
  row: Subscription,
  addonProviderSubscriptionId: string,
): Promise<void> {
  const { count } = await runtime.prisma.monitoringJob.createMany({
    data: [
      {
        kind: ADDON_RESUME_ALERT_KIND,
        dedupKey: addonAlertKey(addonProviderSubscriptionId),
        accountId: row.accountId,
        status: 'done',
        statusReason: 'marker',
        notBefore: runtime.now(),
      },
    ],
    skipDuplicates: true,
  });
  if (count === 0) return;
  await runtime.ownerAlert.notify({
    subject: 'Extra-site add-on could not be resumed',
    detail: `Account ${row.accountId}: the customer resumed subscription ${row.providerSubscriptionId}, but resuming add-on ${addonProviderSubscriptionId} at Creem failed. The add-on stays paused and the customer can ask again.`,
  });
}
