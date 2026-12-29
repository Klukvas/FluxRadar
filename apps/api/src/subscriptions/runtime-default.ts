// The runtime a process builds from its own environment when nobody passes one:
// the webhook handler and the sweeps use it, so the HTTP layer needs no changes
// to know about subscriptions. Built once and cached per Prisma client.

import type { PrismaClient } from '@prisma/client';

import { createSubscriptionRuntime, type SubscriptionRuntime } from './runtime.ts';

const cache = new WeakMap<PrismaClient, SubscriptionRuntime | null>();

/** Null when Creem subscriptions are not configured. */
export function defaultSubscriptionRuntime(
  prisma: PrismaClient,
  now: () => Date,
): SubscriptionRuntime | null {
  if (cache.has(prisma)) return cache.get(prisma) ?? null;
  const runtime = createSubscriptionRuntime({ prisma, now });
  cache.set(prisma, runtime);
  return runtime;
}
