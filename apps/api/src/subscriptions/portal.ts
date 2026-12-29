// The Creem customer portal link (payment method, invoices).
//
// The Creem customer id is read from the account's OWN subscription row, never from
// the request, so no caller can open another customer's portal. The link Creem returns
// is what the browser is sent to, so it is checked before it leaves the server: https,
// on a creem.io host (loopback is accepted outside production, for the local fake Creem).

import type { SubscriptionPortalResult } from '@fluxradar/contracts';

import { ApiError, notFound } from '../http/errors.ts';
import type { SubscriptionRuntime } from './runtime.ts';

const CREEM_HOST = 'creem.io';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function isAllowedPortalUrl(value: string, isProduction: boolean): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'https:' && (host === CREEM_HOST || host.endsWith(`.${CREEM_HOST}`))) {
    return true;
  }
  const isLoopback = LOOPBACK_HOSTS.has(host) || LOOPBACK_HOSTS.has(`[${host}]`);
  return !isProduction && isLoopback && (url.protocol === 'https:' || url.protocol === 'http:');
}

export async function createPortalLink(
  runtime: SubscriptionRuntime,
  accountId: string,
  isProduction: boolean = process.env['NODE_ENV'] === 'production',
): Promise<SubscriptionPortalResult> {
  const row = await runtime.prisma.subscription.findFirst({
    where: { accountId },
    orderBy: { createdAt: 'desc' },
    select: { providerCustomerId: true },
  });
  if (row === null) throw notFound('no subscription');
  const link = await runtime.client.createPortalLink(row.providerCustomerId);
  if (!isAllowedPortalUrl(link.url, isProduction)) {
    runtime.logger.warn('creem returned a billing portal link that is not allowed', {});
    throw new ApiError(502, 'PORTAL_UNAVAILABLE', 'the billing portal is not available right now');
  }
  return { url: link.url, expiresAt: link.expiresAt?.toISOString() ?? null };
}
