// The first spend of a billing period (D-C79): the generation row is created with cap 0 and
// the service month's opening raises it in a later transaction, so a spend that arrives
// between the two must still find the month's allowance, not a refusal as "spent".

import { describe, expect, it } from 'vitest';

import { type TestDb } from '../../test-utils/test-db.ts';
import { monitoringTiers } from '../config.ts';
import { monthlyAllowance, provisionPeriodBudgets } from '../scheduler/period-budgets.ts';
import { NOW, committed, fixture, ledgerOf, useBudgetDb } from './budget-test-support.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useBudgetDb();

const SPENDS = 12;
const SPEND_MICRO_USD = 1_000;

type Seeded = Awaited<ReturnType<typeof fixture>>;

async function twelveConcurrentSpends(f: Seeded) {
  const ledger = ledgerOf();
  return Promise.allSettled(
    Array.from({ length: SPENDS }, () =>
      ledger.reserve({
        amountMicroUsd: SPEND_MICRO_USD,
        scope: { kind: 'generation', subscriptionId: f.subscriptionId, monitoredSiteId: f.siteId },
        label: 'generation',
      }),
    ),
  );
}

async function generationCap(f: Seeded): Promise<bigint> {
  const row = await db.prisma.monitoringBudget.findFirstOrThrow({
    where: { subscriptionId: f.subscriptionId, kind: 'generation' },
  });
  return row.capMicroUsd;
}

describe('generation money on the first spend of a period', () => {
  it('lets 12 concurrent first spends of a fresh period all succeed within the cap', async () => {
    const f = await fixture({});
    const results = await twelveConcurrentSpends(f);
    expect(results.map((result) => result.status)).toEqual(Array(SPENDS).fill('fulfilled'));
    expect(await committed(f)).toBe(SPENDS * SPEND_MICRO_USD);
    const subscription = await db.prisma.subscription.findUniqueOrThrow({
      where: { id: f.subscriptionId },
    });
    // Opened exactly once: the month's allowance, not one allowance per racing caller.
    expect(await generationCap(f)).toBe(
      monthlyAllowance(monitoringTiers(), {
        tier: subscription.tier as 'Pro',
        siteLimit: subscription.siteLimit,
      }).generation,
    );
  });

  it('lets 12 concurrent spends succeed when the scheduler made the row but has not opened the month', async () => {
    const f = await fixture({});
    const subscription = await db.prisma.subscription.findUniqueOrThrow({
      where: { id: f.subscriptionId },
    });
    await provisionPeriodBudgets(db.prisma, subscription, monitoringTiers(), new Date(NOW));
    expect(await generationCap(f)).toBe(0n);
    const results = await twelveConcurrentSpends(f);
    expect(results.map((result) => result.status)).toEqual(Array(SPENDS).fill('fulfilled'));
    expect(await committed(f)).toBe(SPENDS * SPEND_MICRO_USD);
  });
});
