// Placeholder for the subscription sweeps (renewal, scheduled downgrade, refresh).
// The Creem lifecycle package replaces this file; until then no sweep runs.

import type { PrismaClient } from '@prisma/client';

export interface SubscriptionSweepsDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
}

export interface SubscriptionSweeps {
  stop(): void;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- placeholder signature the owning package fills in
export function startSubscriptionSweeps(_deps: SubscriptionSweepsDeps): SubscriptionSweeps {
  return { stop: () => undefined };
}
