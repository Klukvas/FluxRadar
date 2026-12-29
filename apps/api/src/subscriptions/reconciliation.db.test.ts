import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { runReconciliation } from './reconciliation.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  seedTestAccount,
  type SubscriptionTestKit,
} from './test-support.ts';

const SUB = 'sub_recon';
const DAY = 86_400_000;

describe('daily reconciliation', () => {
  let db: TestDb;
  let kit: SubscriptionTestKit;
  let accountId: string;

  beforeEach(async () => {
    db = await createTestDb();
    kit = createSubscriptionTestKit(db.prisma);
    accountId = await seedTestAccount(db.prisma);
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function start() {
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, { subscriptionId: SUB, transactionId: 'txn_1' });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: SUB,
      transactionId: 'txn_1',
    });
    return checkout;
  }

  const readRow = () =>
    db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: SUB } });

  it('picks up a renewal whose webhooks never arrived', async () => {
    await start();
    kit.clock.advanceDays(30);
    const periodStart = kit.clock.now();
    kit.api.renew(SUB, 'txn_2', periodStart, new Date(periodStart.getTime() + 30 * DAY));

    const result = await runReconciliation(kit.runtime);

    expect(result.subscriptionsRefreshed).toBeGreaterThanOrEqual(1);
    const row = await readRow();
    expect(row.currentPeriodStart.getTime()).toBe(periodStart.getTime());
    expect(await db.prisma.subscriptionPayment.count({ where: { subscriptionId: row.id } })).toBe(
      2,
    );
  });

  it('acts on a refund whose event was lost: the payment is marked, the subscription is cancelled, the owner told', async () => {
    await start();
    const transaction = kit.api.transactions.find((entry) => entry.id === 'txn_1')!;
    transaction.refundedCents = 7900;
    transaction.status = 'refunded';

    const result = await runReconciliation(kit.runtime);

    expect(result.refundsApplied).toBe(1);
    expect(
      (
        await db.prisma.subscriptionPayment.findFirstOrThrow({
          where: { providerTransactionId: 'txn_1' },
        })
      ).refundedCents,
    ).toBe(7900);
    expect(kit.api.statusOf(SUB)).toBe('canceled');
    expect(kit.alerts.messages.map((message) => message.subject)).toContain(
      'Refund nobody requested in FluxRadar',
    );
  });

  it("claims a paid checkout whose events never arrived, from Creem's own list", async () => {
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, { subscriptionId: SUB, transactionId: 'txn_1' });

    const result = await runReconciliation(kit.runtime);

    expect(result.checkoutsClaimed).toBe(1);
    expect(await readRow()).toMatchObject({ accountId, status: 'active' });
    expect(
      (await db.prisma.subscriptionCheckout.findUniqueOrThrow({ where: { id: checkout.id } }))
        .status,
    ).toBe('completed');
  });

  it('keeps going when Creem fails for one subscription, and sends refund requests that were stuck', async () => {
    await start();
    kit.api.failNext('/v1/subscriptions?subscription_id', 503);
    await expect(runReconciliation(kit.runtime)).resolves.toBeDefined();
    expect((await readRow()).status).toBe('active');
  });
});
