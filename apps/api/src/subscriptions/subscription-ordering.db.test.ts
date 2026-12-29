import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CreemApiError } from '../billing/creem/client.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { applySnapshot } from './apply-snapshot.ts';
import { parseCreemSubscription } from './creem-subscription-client.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  deliverSubscriptionEvent,
  seedOpenCheckout,
  seedTestAccount,
  type SubscriptionTestKit,
} from './test-support.ts';

const SUB = 'sub_order';

describe('subscription event ordering', () => {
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

  async function pay() {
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

  it('an old past_due event delivered after a payment changes nothing: the state applied is the current one', async () => {
    await pay();
    kit.clock.advanceDays(30);
    const start = kit.clock.now();
    kit.api.renew(SUB, 'txn_2', start, new Date(start.getTime() + 30 * 86_400_000));
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', SUB);
    const before = await readRow();

    // Creem retries an old past_due delivery much later; the subscription is paid up.
    const late = await deliverSubscriptionEvent(
      kit,
      db.prisma,
      'subscription.past_due',
      SUB,
      'evt_old_past_due',
    );

    expect(late.results[0]?.outcome).toBe('deduplicated');
    const after = await readRow();
    expect(after.status).toBe('active');
    expect(after.pastDueSince).toBeNull();
    expect(after.currentPeriodStart.getTime()).toBe(before.currentPeriodStart.getTime());
  });

  it('refuses to apply a snapshot that is older than the one already applied', async () => {
    await pay();
    const applied = await readRow();
    const stale = parseCreemSubscription({
      ...kit.api.snapshot(SUB),
      status: 'past_due',
      updated_at: new Date(applied.snapshotUpdatedAt!.getTime() - 60_000).toISOString(),
    });
    const outcome = await applySnapshot(kit.runtime, stale!, 'test');
    expect(outcome.resolution).toBe('unchanged');
    expect((await readRow()).status).toBe('active');
  });

  it('a subscription event that beats the checkout event still creates the subscription once', async () => {
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, { subscriptionId: SUB, transactionId: 'txn_1' });

    const early = await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', SUB);
    expect(early.results[0]?.outcome).toBe('processed');
    const afterCheckout = await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: SUB,
      transactionId: 'txn_1',
    });

    expect(afterCheckout.results[0]?.outcome).toBe('deduplicated');
    expect(await db.prisma.subscription.count()).toBe(1);
    expect(await db.prisma.subscriptionPayment.count()).toBe(1);
    expect((await readRow()).status).toBe('active');
  });

  it('records an event about a subscription that is not ours as unlinked, without creating anything', async () => {
    kit.api.addSubscription({
      subscriptionId: 'sub_stranger',
      productId: 'prod_pro_month',
      periodStart: kit.clock.now(),
      periodEnd: new Date(kit.clock.now().getTime() + 30 * 86_400_000),
    });
    const result = await deliverSubscriptionEvent(
      kit,
      db.prisma,
      'subscription.paid',
      'sub_stranger',
    );
    expect(result.results[0]?.outcome).toBe('unlinked');
    expect(await db.prisma.subscription.count()).toBe(0);
  });

  it('answers a delivery with an error, and burns no event id, while Creem cannot be read', async () => {
    await pay();
    kit.api.failNext('/v1/subscriptions?subscription_id', 503);
    await expect(
      deliverSubscriptionEvent(kit, db.prisma, 'subscription.past_due', SUB, 'evt_during_outage'),
    ).rejects.toBeInstanceOf(CreemApiError);
    expect(
      await db.prisma.webhookEvent.count({ where: { providerEventId: 'evt_during_outage' } }),
    ).toBe(0);

    // Creem's retry then succeeds.
    kit.api.setStatus(SUB, 'past_due');
    const retry = await deliverSubscriptionEvent(
      kit,
      db.prisma,
      'subscription.past_due',
      SUB,
      'evt_during_outage',
    );
    expect(retry.results[0]?.outcome).toBe('processed');
    expect((await readRow()).status).toBe('past_due');
  });

  it('two different events delivered at the same moment leave one subscription and one payment', async () => {
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, { subscriptionId: SUB, transactionId: 'txn_1' });
    await Promise.all([
      deliverSubscriptionEvent(kit, db.prisma, 'subscription.active', SUB),
      deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', SUB),
      deliverCheckoutCompleted(kit, db.prisma, {
        reference: checkout.reference,
        subscriptionId: SUB,
        transactionId: 'txn_1',
      }),
    ]);
    expect(await db.prisma.subscription.count()).toBe(1);
    expect(await db.prisma.subscriptionPayment.count()).toBe(1);
    expect((await readRow()).status).toBe('active');
  });
});
