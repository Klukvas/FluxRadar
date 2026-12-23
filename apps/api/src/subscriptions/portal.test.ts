import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { createPortalLink } from './portal.ts';
import type { SubscriptionRuntime } from './runtime.ts';

function runtimeWith(rows: Record<string, { providerCustomerId: string }>) {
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
          url: `https://billing.example.test/${customerId}`,
          expiresAt: new Date('2027-01-10T13:00:00Z'),
        };
      },
    },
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
      url: 'https://billing.example.test/cust_a',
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
