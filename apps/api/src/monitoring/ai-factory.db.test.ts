// Which scans get a spend guard, and that nothing monitoring-related is built
// for the ones that do not.

import type { AiProvider, AiRequest, SpendLedger } from '@fluxradar/ai';
import { SpendLimitReachedError } from '@fluxradar/ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { seedGrant, seedMonitoredSite, seedSubscription } from '../test-utils/monitoring-seed.ts';
import {
  createTestDb,
  seedAccountWithProfile,
  seedScan,
  type TestDb,
} from '../test-utils/test-db.ts';

// Reading the price file is the cost this test watches for: a one-time scan must
// never trigger it, and a broken file must not be able to break such a scan.
const createSpendEstimator = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('monitoring price file is unreadable');
  }),
);
vi.mock('./costs/request-bound.ts', () => ({ createSpendEstimator }));

const { guardGrantScanProvider } = await import('./ai-factory.ts');

const REQUEST = { scanId: 'scan', provider: 'openai' } as unknown as AiRequest;

function countingProvider(): AiProvider & { sent: number } {
  return {
    sent: 0,
    config: {
      provider: 'openai',
      apiVersion: 'v1',
      modelId: 'gpt-5.6-luna',
      timeoutMs: 1000,
      maxRetries: 1,
    },
    async send() {
      this.sent += 1;
      throw new Error('the inner provider must not be reached in these tests');
    },
  } as AiProvider & { sent: number };
}

describe('guardGrantScanProvider', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
    createSpendEstimator.mockClear();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function scanOf(options: { plan?: 'Basic' | 'Complete' } = {}) {
    const account = await seedAccountWithProfile(db.prisma);
    const { scan } = await seedScan(db.prisma, {
      account,
      status: 'Running',
      plan: options.plan ?? 'Basic',
      withPurchase: false,
    });
    return { account, scan };
  }

  it('hands a paid one-time scan its provider back without reading any monitoring price', async () => {
    const { scan } = await scanOf();
    const inner = countingProvider();
    const provider = await guardGrantScanProvider(db.prisma, inner, scan.id);
    expect(provider).toBe(inner);
    expect(createSpendEstimator).not.toHaveBeenCalled();
  });

  it('hands an unknown scan its provider back too', async () => {
    const inner = countingProvider();
    expect(await guardGrantScanProvider(db.prisma, inner, 'no-such-scan')).toBe(inner);
  });

  it('refuses every call of a marked scan whose grant is gone, and sends nothing', async () => {
    const { scan } = await scanOf();
    await db.prisma.scan.update({
      where: { id: scan.id },
      data: { monitoringGrantKey: 'grant-that-is-gone' },
    });
    const inner = countingProvider();
    const provider = await guardGrantScanProvider(db.prisma, inner, scan.id);
    expect(provider).not.toBe(inner);
    await expect(provider.send(REQUEST, 'prompt')).rejects.toBeInstanceOf(SpendLimitReachedError);
    expect(inner.sent).toBe(0);
  });

  it('guards a scan that has its grant with the grant scope', async () => {
    const { account, scan } = await scanOf({ plan: 'Complete' });
    const subscription = await seedSubscription(db.prisma, { accountId: account.accountId });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
    });
    const grant = await seedGrant(db.prisma, {
      accountId: account.accountId,
      monitoredSiteId: site.id,
      subscriptionId: subscription.id,
      scanId: scan.id,
    });
    const scopes: unknown[] = [];
    const ledger: SpendLedger = {
      async reserve(request) {
        scopes.push(request.scope);
        throw new SpendLimitReachedError('budget', 'test ledger refuses');
      },
      async settle() {
        return { boundViolation: false };
      },
      async release() {},
    };
    const inner = countingProvider();
    const provider = await guardGrantScanProvider(db.prisma, inner, scan.id, {
      ledger,
      estimator: { boundMicroUsd: () => 10, actualMicroUsd: () => 10 },
    });
    await expect(provider.send(REQUEST, 'prompt')).rejects.toBeInstanceOf(SpendLimitReachedError);
    expect(scopes).toEqual([
      expect.objectContaining({
        kind: 'grant-scans',
        grantId: grant.id,
        accountId: account.accountId,
      }),
    ]);
    expect(inner.sent).toBe(0);
  });
});
