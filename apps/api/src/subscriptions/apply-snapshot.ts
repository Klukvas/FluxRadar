// Fetch a subscription from Creem and apply it in its own transaction.
//
// The HTTP call happens BEFORE the transaction opens, so a slow Creem never holds
// a database lock. Effects are returned, not run: the caller decides when.

import type { Prisma } from '@prisma/client';

import { isUniqueViolation } from '../billing/prisma-errors.ts';
import type { CreemSubscriptionSnapshot } from './creem-subscription-client.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { applySubscriptionSnapshot } from './subscription-sync.ts';
import type { SyncOutcome } from './sync-types.ts';

export const SYNC_TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

/** Two first events racing to create the same row: the loser retries and finds it. */
export function isCreationRace(error: unknown): boolean {
  return (
    isUniqueViolation(error, 'providerSubscriptionId') ||
    isUniqueViolation(error, 'accountActiveKey')
  );
}

export async function applySnapshot(
  runtime: SubscriptionRuntime,
  snapshot: CreemSubscriptionSnapshot,
  trigger: string,
  referenceHint: string | null = null,
): Promise<SyncOutcome> {
  const run = () =>
    runtime.prisma.$transaction(
      (tx: Prisma.TransactionClient) =>
        applySubscriptionSnapshot(tx, snapshot, {
          config: runtime.config,
          now: runtime.now(),
          trigger,
          referenceHint,
        }),
      SYNC_TX_OPTIONS,
    );
  try {
    return await run();
  } catch (error) {
    if (!isCreationRace(error)) throw error;
    return run();
  }
}

/** Null when Creem does not know the subscription. */
export async function fetchAndApply(
  runtime: SubscriptionRuntime,
  providerSubscriptionId: string,
  trigger: string,
  referenceHint: string | null = null,
): Promise<SyncOutcome | null> {
  const snapshot = await runtime.client.getSubscription(providerSubscriptionId);
  return snapshot === null ? null : applySnapshot(runtime, snapshot, trigger, referenceHint);
}
