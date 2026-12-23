import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { createPortalLink, isAllowedPortalUrl } from './portal.ts';
import { silentLogger } from '../http/logger.ts';
import type { SubscriptionRuntime } from './runtime.ts';

function runtimeWith(
  rows: Record<string, { providerCustomerId: string }>,
  urlFor: (customerId: string) => string = (customerId) => `https://billing.creem.io/${customerId}`,
) {
  const portalCalls: string[] = [];
  const runtime = {
    prisma: {
      subscription: {
        findFirst: async ({ where }: { where: { accountId: string } }) =>
          rows[where.accountId] ?? null,
      },
    } as unknown as PrismaClient,
    client: {
      createPortalLink: async (customerId: string) => {
        portalCalls.push(customerId);
        return {
          url: urlFor(customerId),
          expiresAt: new Date('2027-01-10T13:00:00Z'),
        };
      },
    },
    logger: silentLogger,
  } as unknown as SubscriptionRuntime;
  return { runtime, portalCalls };
}

describe('billing portal link', () => {
  it('is opened for the customer of the signed-in account only', async () => {
    const { runtime, portalCalls } = runtimeWith({
      'acct-a': { providerCustomerId: 'cust_a' },
      'acct-b': { providerCustomerId: 'cust_b' },
    });
    const link = await createPortalLink(runtime, 'acct-a');
    expect(link).toEqual({
      url: 'https://billing.creem.io/cust_a',
      expiresAt: '2027-01-10T13:00:00.000Z',
    });
    expect(portalCalls).toEqual(['cust_a']);
  });

  it('is refused for an account that never subscribed', async () => {
    const { runtime, portalCalls } = runtimeWith({ 'acct-a': { providerCustomerId: 'cust_a' } });
    await expect(createPortalLink(runtime, 'acct-c')).rejects.toMatchObject({ status: 404 });
    expect(portalCalls).toEqual([]);
  });
});

describe('billing portal link destination', () => {
  it.each([
    ['https://billing.creem.io/p/abc', true, true],
    ['https://creem.io/p/abc', true, true],
    ['http://billing.creem.io/p/abc', true, false],
    ['https://creem.io.evil.example/p/abc', true, false],
    ['https://evil-creem.io/p/abc', true, false],
    ['javascript:alert(1)', true, false],
    ['http://127.0.0.1:4010/portal', true, false],
    ['http://127.0.0.1:4010/portal', false, true],
    ['https://example.test/portal', false, false],
  ])('%s (production: %s) -> allowed: %s', (url, production, allowed) => {
    expect(isAllowedPortalUrl(url, production)).toBe(allowed);
  });

  it('refuses to hand out a link to another host', async () => {
    const { runtime } = runtimeWith(
      { 'acct-a': { providerCustomerId: 'cust_a' } },
      () => 'https://phishing.example.test/pay',
    );
    await expect(createPortalLink(runtime, 'acct-a', true)).rejects.toMatchObject({
      status: 502,
      code: 'PORTAL_UNAVAILABLE',
    });
  });
});
