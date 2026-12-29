import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CreemApiError } from '../billing/creem/client.ts';
import { deleteAccountData } from '../data-retention.ts';
import { buildMonitoringApp, signInWithProfile } from '../test-utils/monitoring-app.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { cancelSubscriptionsBeforeDeletion } from './account-deletion-guard.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  type SubscriptionTestKit,
} from './test-support.ts';

const SUB = 'sub_delete';

describe('account deletion with a live subscription', () => {
  let db: TestDb;
  let kit: SubscriptionTestKit;
  let accountId: string;
  let cookie: string;

  beforeEach(async () => {
    db = await createTestDb();
    kit = createSubscriptionTestKit(db.prisma);
    const app = buildMonitoringApp(db.prisma);
    const user = await signInWithProfile(app, 'leaving@example.com');
    accountId = user.accountId;
    cookie = user.cookie;
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, { subscriptionId: SUB, transactionId: 'txn_1' });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: SUB,
      transactionId: 'txn_1',
    });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  it('cancels the subscription at Creem immediately before the data is erased, with its webhook rows', async () => {
    await cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId);

    expect(kit.api.callsTo('/cancel').map((call) => call.body)).toEqual([{ mode: 'immediate' }]);
    expect(kit.api.statusOf(SUB)).toBe('canceled');
    expect(await db.prisma.webhookEvent.count({ where: { accountId } })).toBeGreaterThan(0);

    const result = await deleteAccountData(db.prisma, accountId, null);

    expect(result.deleted).toBe(true);
    expect(await db.prisma.account.count({ where: { id: accountId } })).toBe(0);
    expect(await db.prisma.subscription.count()).toBe(0);
    expect(await db.prisma.subscriptionPayment.count()).toBe(0);
    expect(await db.prisma.webhookEvent.count({ where: { accountId } })).toBe(0);
  });

  it('aborts the deletion, leaving everything in place, when Creem cannot cancel', async () => {
    kit.api.failNext(`/v1/subscriptions/${SUB}/cancel`, 503);
    await expect(
      cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId),
    ).rejects.toBeInstanceOf(CreemApiError);
    expect(kit.api.statusOf(SUB)).toBe('active');
    expect(await db.prisma.account.count({ where: { id: accountId } })).toBe(1);
  });

  it('refuses when subscriptions are not configured at all, and the delete route does the same', async () => {
    await expect(
      cancelSubscriptionsBeforeDeletion(null, db.prisma, accountId),
    ).rejects.toMatchObject({
      code: 'ACCOUNT_HAS_ACTIVE_SUBSCRIPTION',
    });
    const response = await request(buildMonitoringApp(db.prisma))
      .delete('/account')
      .set('Cookie', cookie);
    expect(response.status).toBe(409);
    expect(await db.prisma.account.count({ where: { id: accountId } })).toBe(1);
  });

  it('does nothing for an account with no live subscription', async () => {
    await db.prisma.subscription.updateMany({
      data: { status: 'canceled', accountActiveKey: null },
    });
    await cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId);
    expect(kit.api.callsTo('/cancel')).toHaveLength(0);
  });
});
