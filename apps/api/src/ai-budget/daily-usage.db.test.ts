import { afterEach, beforeEach, expect, it } from 'vitest';

import { createTestDb, describeDb, type TestDb } from '../test-utils/test-db.ts';
import { purgeOldAiDailyUsage, reserveAiCall, type DailyLimits } from './daily-usage.ts';

const FEATURE = 'profile-suggestions';
const NOW = new Date('2026-12-30T23:59:00.000Z');
const NEXT_DAY = new Date('2026-12-31T00:00:00.000Z');
const PARALLEL_CALLS = 25;

describeDb('daily AI call ceilings', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function reserve(accountId: string | null, limits: DailyLimits, now = NOW) {
    return reserveAiCall(db.prisma, { feature: FEATURE, accountId, now, limits });
  }

  async function countsBySubject(day = '2026-12-30'): Promise<Record<string, number>> {
    const rows = await db.prisma.aiDailyUsage.findMany({ where: { feature: FEATURE, day } });
    return Object.fromEntries(rows.map((row) => [row.subject, row.count]));
  }

  it('never passes the account ceiling under parallel requests', async () => {
    const results = await Promise.all(
      Array.from({ length: PARALLEL_CALLS }, () => reserve('owner', { account: 5, product: 200 })),
    );

    expect(results.filter((result) => result.kind === 'reserved')).toHaveLength(5);
    expect(results.filter((result) => result.kind === 'limited')).toEqual(
      Array.from({ length: 20 }, () => ({ kind: 'limited', scope: 'account' })),
    );
    expect(await countsBySubject()).toEqual({ 'account:owner': 5, product: 5 });
  });

  it('never passes the product ceiling, and hands the refused account slot back', async () => {
    const accounts = ['first', 'second', 'third'];
    const results = await Promise.all(
      accounts.flatMap((accountId) =>
        Array.from({ length: 5 }, () => reserve(accountId, { account: 20, product: 4 })),
      ),
    );

    expect(results.filter((result) => result.kind === 'reserved')).toHaveLength(4);
    expect(
      results.filter((result) => result.kind === 'limited' && result.scope === 'product'),
    ).toHaveLength(11);
    const { product, ...perAccount } = await countsBySubject();
    expect(product).toBe(4);
    expect(Object.values(perAccount).reduce((sum, count) => sum + count, 0)).toBe(4);
  });

  it('counts a product-only feature without an account row', async () => {
    const limits = { account: null, product: 1 };

    await expect(reserve(null, limits)).resolves.toEqual({ kind: 'reserved' });
    await expect(reserve(null, limits)).resolves.toEqual({ kind: 'limited', scope: 'product' });
    expect(await countsBySubject()).toEqual({ product: 1 });
  });

  it('starts a new count at midnight UTC', async () => {
    const limits = { account: 1, product: 10 };

    await expect(reserve('owner', limits)).resolves.toEqual({ kind: 'reserved' });
    await expect(reserve('owner', limits)).resolves.toEqual({ kind: 'limited', scope: 'account' });
    await expect(reserve('owner', limits, NEXT_DAY)).resolves.toEqual({ kind: 'reserved' });

    expect(await countsBySubject('2026-12-31')).toEqual({ 'account:owner': 1, product: 1 });
  });

  it('records when a counter last moved, as the clock said it', async () => {
    await reserve('owner', { account: 5, product: 5 });
    const later = new Date('2026-12-30T23:59:30.000Z');
    await reserve('owner', { account: 5, product: 5 }, later);

    const rows = await db.prisma.aiDailyUsage.findMany();
    expect(rows.map((row) => row.updatedAt.toISOString())).toEqual([
      later.toISOString(),
      later.toISOString(),
    ]);
  });

  it('writes no row for a ceiling of zero', async () => {
    await expect(reserve('owner', { account: 0, product: 5 })).resolves.toMatchObject({
      kind: 'limited',
    });
    await expect(reserve('owner', { account: 5, product: 0 })).resolves.toMatchObject({
      kind: 'limited',
    });
    expect(await db.prisma.aiDailyUsage.count()).toBe(0);
  });

  it('purges counters older than seven days and keeps the recent ones', async () => {
    const days = ['2026-12-01', '2026-12-22', '2026-12-23', '2026-12-29', '2026-12-30'];
    await db.prisma.aiDailyUsage.createMany({
      data: days.map((day) => ({ feature: FEATURE, subject: 'product', day, count: 1 })),
    });

    await expect(purgeOldAiDailyUsage(db.prisma, NOW)).resolves.toBe(2);

    const kept = await db.prisma.aiDailyUsage.findMany({ orderBy: { day: 'asc' } });
    expect(kept.map((row) => row.day)).toEqual(['2026-12-23', '2026-12-29', '2026-12-30']);
  });
});
