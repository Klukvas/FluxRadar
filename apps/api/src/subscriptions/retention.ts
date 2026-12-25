// How long the billing bookkeeping that outlives an account is kept (plan section 15).
//
//  * A cancel request that never settled is purged after 180 days, with ONE owner alert
//    naming them: by then Creem has refused it for good or forgotten it, and a request that
//    can never end must not sit in the table for ever. (Settled ones are cleared 90 days
//    after settling, see cancel-requests.ts.)
//  * A deleted account's checkout-reference tombstones are kept 30 days (deletion-tombstones.ts),
//    and so are the `ignored` cancel requests that remember an unknown subscription was
//    already reported to the owner (orphan-subscription.ts).

import { referenceTombstoneExpiry } from './deletion-tombstones.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { DAY_MS } from './subscription-state.ts';

export const UNSETTLED_REQUEST_DAYS = 180;
const LISTED_IN_ALERT = 20;

export interface RetentionResult {
  readonly purgedRequests: number;
  readonly purgedTombstones: number;
}

export async function runSubscriptionRetention(
  runtime: SubscriptionRuntime,
): Promise<RetentionResult> {
  const now = runtime.now();
  const purgedRequests = await purgeUnsettledRequests(runtime, now);
  const tombstones = await runtime.prisma.deletedCheckoutReference.deleteMany({
    where: { createdAt: { lt: referenceTombstoneExpiry(now) } },
  });
  await runtime.prisma.subscriptionCancelRequest.deleteMany({
    where: { status: 'ignored', createdAt: { lt: referenceTombstoneExpiry(now) } },
  });
  return { purgedRequests, purgedTombstones: tombstones.count };
}

async function purgeUnsettledRequests(runtime: SubscriptionRuntime, now: Date): Promise<number> {
  const stale = await runtime.prisma.subscriptionCancelRequest.findMany({
    where: {
      status: 'pending',
      createdAt: { lt: new Date(now.getTime() - UNSETTLED_REQUEST_DAYS * DAY_MS) },
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, providerSubscriptionId: true, reason: true },
  });
  if (stale.length === 0) return 0;
  const listed = stale
    .slice(0, LISTED_IN_ALERT)
    .map((request) => `${request.providerSubscriptionId} (${request.reason})`)
    .join(', ');
  // Told first: a purge whose alert failed is tried again on the next pass.
  await runtime.ownerAlert.notify({
    subject: 'Cancellation requests purged after 180 days',
    detail: `${stale.length} cancellation request(s) never settled at Creem and were removed: ${listed}${stale.length > LISTED_IN_ALERT ? ', and more' : ''}. Check these subscriptions in the Creem dashboard.`,
  });
  const purged = await runtime.prisma.subscriptionCancelRequest.deleteMany({
    where: { id: { in: stale.map((request) => request.id) }, status: 'pending' },
  });
  return purged.count;
}
