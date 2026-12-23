// The Creem customer portal link (payment method, invoices).
//
// The Creem customer id is read from the account's OWN subscription row, never from
// the request, so no caller can open another customer's portal.

import type { SubscriptionPortalResult } from '@fluxradar/contracts';

import { notFound } from '../http/errors.ts';
import type { SubscriptionRuntime } from './runtime.ts';

export async function createPortalLink(
  runtime: SubscriptionRuntime,
  accountId: string,
): Promise<SubscriptionPortalResult> {
  const row = await runtime.prisma.subscription.findFirst({
    where: { accountId },
    orderBy: { createdAt: 'desc' },
    select: { providerCustomerId: true },
  });
  if (row === null) throw notFound('no subscription');
  const link = await runtime.client.createPortalLink(row.providerCustomerId);
  return { url: link.url, expiresAt: link.expiresAt?.toISOString() ?? null };
}
