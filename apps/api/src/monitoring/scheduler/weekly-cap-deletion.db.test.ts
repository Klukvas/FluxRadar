// The weekly cap's transaction against the erasure of the account: the erasure takes
// the account row and then deletes the budget rows, so the cap's transaction must take
// the account row before it locks the budget row and writes its marker.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  seedTestAccount,
  type SubscriptionTestKit,
} from '../../subscriptions/test-support.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { monitoringTiers } from '../config.ts';
import { billingPeriodOf, budgetKeyOf, provisionPeriodBudgets } from './period-budgets.ts';
import { provisionWeeklyCap } from './weekly-cap.ts';

describe('weekly cap against account erasure', () => {
  let db: TestDb;
  let kit: SubscriptionTestKit;
  let accountId: string;

  beforeEach(async () => {
    db = await createTestDb();
    kit = createSubscriptionTestKit(db.prisma);
    accountId = await seedTestAccount(db.prisma);
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: 'sub_pro',
      transactionId: 'txn_pro',
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: 'sub_pro',
      transactionId: 'txn_pro',
    });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  it('a cap raise after an upgrade, racing the erasure, waits for it and neither side fails', async () => {
    const tiers = monitoringTiers();
    const now = kit.clock.now();
    let subscription = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: 'sub_pro' },
    });
    await provisionPeriodBudgets(db.prisma, subscription, tiers, now);
    subscription = await db.prisma.subscription.update({
      where: { id: subscription.id },
      data: { tier: 'Agency' },
    });
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    const erasure = db.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
        locked();
        await new Promise((resolve) => setTimeout(resolve, 500));
        await tx.monitoringBudget.deleteMany({ where: { accountId } });
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
    await lockTaken;
    const raise = provisionWeeklyCap(
      db.prisma,
      subscription,
      billingPeriodOf(subscription),
      budgetKeyOf(subscription),
      tiers,
      now,
    );

    const results = await Promise.allSettled([erasure, raise]);

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
  });
});
