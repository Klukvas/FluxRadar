// Shared types of the snapshot sync, kept apart so the base and add-on halves can both use them.

import type { Prisma, Subscription } from '@prisma/client';

import type { CreemSubscriptionConfig } from './creem-subscription-config.ts';
import type { SubscriptionEffect } from './effect-types.ts';

export interface SyncContext {
  readonly config: CreemSubscriptionConfig;
  readonly now: Date;
  /** The event type or the sweep that asked; for the stored reason only. */
  readonly trigger: string;
  /** The checkout reference a checkout.completed event carried, if the snapshot has none. */
  readonly referenceHint: string | null;
}

export type SyncResolution = 'applied' | 'unchanged' | 'unlinked' | 'rejected';

export interface SyncOutcome {
  readonly resolution: SyncResolution;
  readonly reason: string | null;
  readonly accountId: string | null;
  readonly subscriptionId: string | null;
  readonly effects: readonly SubscriptionEffect[];
}

export async function lockSubscription(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<Subscription> {
  await tx.$queryRaw`SELECT id FROM "Subscription" WHERE id = ${id} FOR UPDATE`;
  return tx.subscription.findUniqueOrThrow({ where: { id } });
}

/**
 * The account row lock every limit-changing write takes before it touches the
 * subscription row: site activation and question writes lock the account first, so
 * taking the two in the same order keeps them from waiting on each other.
 */
export async function lockAccountRow(
  tx: Prisma.TransactionClient,
  accountId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
}
