// What a monthly grant scan may spend while it runs: one search per request, the smaller
// of the plan's and the grant's request limit, and a stop that is worded by its cause.

import { SpendLimitReachedError, type SpendLedger } from '@fluxradar/ai';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  grantRunDeps,
  queueGrantScan,
  RecordingProvider,
} from '../monitoring/monthly/grant-run-support.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { processScan } from './worker.ts';

let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.cleanup();
});

async function geoRow(scanId: string) {
  return db.prisma.scanModule.findUniqueOrThrow({
    where: { scanId_module: { scanId, module: 'AI SEO / GEO' } },
  });
}

describe('a grant scan that runs to the end', () => {
  it('sends every request clamped to one search and no reasoning, and never to Gemini', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();

    await processScan(grantRunDeps(db.prisma, provider), scanId);

    expect(provider.requests.length).toBeGreaterThan(0);
    for (const request of provider.requests) {
      expect(request.caps?.maxSearchUnits).toBeLessThanOrEqual(1);
      expect(request.caps?.maxReasoningUnits).toBe(0);
      expect(request.provider === 'anthropic' || request.provider === 'openai').toBe(true);
    }
    expect(provider.requests.some((request) => request.webSearch === true)).toBe(true);
  });

  it('books what it spends on the grant and on the account row, and ends the grant', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);

    const result = await processScan(grantRunDeps(db.prisma, new RecordingProvider()), scanId);

    expect(['Completed', 'Partial']).toContain(result.outcome);
    const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });
    expect(grant.committedMicroUsd).toBeGreaterThan(0n);
    expect(grant.committedMicroUsd).toBeLessThan(grant.budgetMicroUsd);
    const account = await db.prisma.monitoringBudget.findFirstOrThrow({
      where: { subscriptionId: month.subscriptionId, kind: 'grant-scans' },
    });
    expect(account.committedMicroUsd).toBe(grant.committedMicroUsd);
    // The scan finished, so the grant moves on from `scan-created`.
    expect(grant.status).toBe('completed');
  });
});

describe('the request limit', () => {
  it('is the smaller of the plan limit and the grant limit', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);
    await db.prisma.monthlyScanGrant.update({
      where: { id: month.grant.id },
      data: { aiRequestLimit: 3 },
    });
    const provider = new RecordingProvider();

    await processScan(grantRunDeps(db.prisma, provider), scanId);

    expect(provider.requests.length).toBeGreaterThan(0);
    expect(provider.requests.length).toBeLessThanOrEqual(3);
  });

  it('does not let a grant limit above the plan limit raise it', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma, { tier: 'Monitor' });
    await db.prisma.monthlyScanGrant.update({
      where: { id: month.grant.id },
      data: { aiRequestLimit: 1000 },
    });
    const provider = new RecordingProvider();

    await processScan(grantRunDeps(db.prisma, provider), scanId);

    // Basic allows 50 requests however many the grant would.
    expect(provider.requests.length).toBeLessThanOrEqual(50);
  });
});

describe('why a grant scan stopped', () => {
  it('says "monthly cost limit reached" when the grant ran out of money', async () => {
    // Less than one search request can be reserved against: every search call is refused.
    const { month, scanId } = await queueGrantScan(db.prisma, { budgetMicroUsd: 50_000n });
    const provider = new RecordingProvider();

    const result = await processScan(grantRunDeps(db.prisma, provider), scanId);

    expect(result.outcome).toBe('Partial');
    expect((await geoRow(scanId)).statusReason).toMatch(/^monthly cost limit reached(;|$)/);
    // The one-search Claude requests need 98,000 and the grant holds less: none reached Claude.
    expect(
      provider.requests.filter(
        (request) => request.provider === 'anthropic' && request.webSearch === true,
      ),
    ).toHaveLength(0);
    const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });
    expect(grant.committedMicroUsd).toBeLessThanOrEqual(50_000n);
  });

  it('says "paused, retry later" when the service-wide daily cap refuses', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();

    await processScan(grantRunDeps(db.prisma, provider, { dailyCapMicroUsd: 1_000 }), scanId);

    expect((await geoRow(scanId)).statusReason).toMatch(/^paused, retry later(;|$)/);
    expect(provider.requests).toHaveLength(0);
  });

  it('says "paused, retry later" when the ledger cannot be reached', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();
    const unreachable: SpendLedger = {
      reserve: async () => {
        throw new SpendLimitReachedError('ledger-unavailable', 'the database did not answer');
      },
      settle: async () => ({ boundViolation: false }),
      release: async () => {},
    };
    const deps = grantRunDeps(db.prisma, provider);

    await processScan(
      { ...deps, grantSpend: { ...deps.grantSpend!, ledger: unreachable } },
      scanId,
    );

    expect((await geoRow(scanId)).statusReason).toMatch(/^paused, retry later(;|$)/);
    expect(provider.requests).toHaveLength(0);
  });

  it('never words a failure that is not about money as a cost limit', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();
    provider.onSend = async () => {
      throw new Error('upstream exploded');
    };

    await processScan(grantRunDeps(db.prisma, provider), scanId);

    const reason = (await geoRow(scanId)).statusReason;
    expect(reason).not.toMatch(/monthly cost limit reached/);
    expect(reason).not.toMatch(/paused, retry later/);
  });

  it('spends nothing on a grant that has none left, and still ends the scan', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma, {
      budgetMicroUsd: 1_300_000n,
      committedMicroUsd: 1_300_000n,
    });
    const provider = new RecordingProvider();

    const result = await processScan(grantRunDeps(db.prisma, provider), scanId);

    expect(['Partial', 'Failed', 'Completed']).toContain(result.outcome);
    expect(provider.requests).toHaveLength(0);
    const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });
    expect(grant.committedMicroUsd).toBe(1_300_000n);
  });
});
