import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { createAccessRefresher } from './access-refresh.ts';
import { runRenewalSweep } from './renewal-sweep.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  seedTestAccount,
  type SubscriptionTestKit,
} from './test-support.ts';

const SUB = 'sub_renewal';
const DAY = 86_400_000;

describe('renewal sweep and on-demand refresh', () => {
  let db: TestDb;
  let kit: SubscriptionTestKit;
  let accountId: string;

  beforeEach(async () => {
    db = await createTestDb();
    kit = createSubscriptionTestKit(db.prisma);
    accountId = await seedTestAccount(db.prisma);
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

  const readRow = () =>
    db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: SUB } });

  it('leaves a subscription alone until its period nears its end', async () => {
    const before = kit.api.callsTo('/v1/subscriptions?subscription_id').length;
    kit.clock.advanceDays(10);
    await runRenewalSweep(kit.runtime);
    expect(kit.api.callsTo('/v1/subscriptions?subscription_id')).toHaveLength(before);
  });

  it('fetches a subscription at period end and applies a renewal it never heard of', async () => {
    kit.clock.advanceDays(30);
    const start = kit.clock.now();
    kit.api.renew(SUB, 'txn_2', start, new Date(start.getTime() + 30 * DAY));

    const result = await runRenewalSweep(kit.runtime);

    expect(result.refreshed).toBe(1);
    expect((await readRow()).currentPeriodStart.getTime()).toBe(start.getTime());
  });

  it('ends access when the period is over and Creem reports no renewal', async () => {
    kit.clock.advanceDays(31);
    kit.api.setStatus(SUB, 'canceled');
    await runRenewalSweep(kit.runtime);
    expect(await readRow()).toMatchObject({ status: 'canceled', accountActiveKey: null });
  });

  it('refreshes on demand for the scheduler by our id or the provider id', async () => {
    kit.clock.advanceDays(30);
    const start = kit.clock.now();
    kit.api.renew(SUB, 'txn_2', start, new Date(start.getTime() + 30 * DAY));
    const refresher = createAccessRefresher(kit.runtime);
    expect(await refresher.refreshSubscription((await readRow()).id)).toBe(true);
    expect(await refresher.refreshSubscription('unknown')).toBe(false);
  });
});
