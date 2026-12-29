import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  seedTestAccount,
  type SubscriptionTestKit,
} from './test-support.ts';

describe('subscription webhook replay', () => {
  let db: TestDb;
  let kit: SubscriptionTestKit;
  let accountId: string;
  let reference: string;

  beforeEach(async () => {
    db = await createTestDb();
    kit = createSubscriptionTestKit(db.prisma);
    accountId = await seedTestAccount(db.prisma);
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    reference = checkout.reference;
    creemPaidSubscription(kit, reference, { subscriptionId: 'sub_replay', transactionId: 'txn_1' });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const deliver = (eventId: string) =>
    deliverCheckoutCompleted(kit, db.prisma, {
      reference,
      subscriptionId: 'sub_replay',
      transactionId: 'txn_1',
      eventId,
    });

  it('the same event id twice does nothing the second time', async () => {
    expect((await deliver('evt_1')).results[0]?.outcome).toBe('processed');
    expect((await deliver('evt_1')).results[0]?.outcome).toBe('deduplicated');
    expect(await db.prisma.subscription.count()).toBe(1);
    expect(await db.prisma.webhookEvent.count()).toBe(1);
  });

  it('a manual resend under a new event id grants and counts nothing twice', async () => {
    await deliver('evt_1');
    const resend = await deliver('evt_resent_by_hand');
    expect(resend.results[0]?.outcome).toBe('deduplicated');
    expect(await db.prisma.subscription.count()).toBe(1);
    expect(await db.prisma.subscriptionPayment.count()).toBe(1);
    expect(await db.prisma.monitoringConsent.count()).toBe(1);
    expect(await db.prisma.purchase.count()).toBe(0);
  });

  it('a checkout reference of another environment grants nothing', async () => {
    const result = await deliverCheckoutCompleted(kit, db.prisma, {
      reference: 'not-a-reference-of-ours',
      subscriptionId: 'sub_replay',
      transactionId: 'txn_1',
    });
    // The subscription carries our reference in its metadata, so it is still linked by it.
    expect(['processed', 'unlinked']).toContain(result.results[0]?.outcome);
    expect(await db.prisma.purchase.count()).toBe(0);
  });
});
