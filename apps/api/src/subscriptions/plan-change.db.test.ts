import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { seedMonitoredSite } from '../test-utils/monitoring-seed.ts';
import { scheduleCancellation } from './cancel.ts';
import { runDowngradeSweep } from './downgrade-sweep.ts';
import { changePlan } from './plan-change.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  deliverSubscriptionEvent,
  seedOpenCheckout,
  seedTestAccount,
  testProductId,
  type SubscriptionTestKit,
} from './test-support.ts';

const SUB = 'sub_plan';
const DAY = 86_400_000;

describe('plan changes', () => {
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

  async function startPro(tier: 'Pro' | 'Agency' = 'Pro') {
    const checkout = await seedOpenCheckout(db.prisma, { accountId, tier, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: SUB,
      transactionId: 'txn_1',
      tier,
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: SUB,
      transactionId: 'txn_1',
      tier,
    });
  }

  const readRow = () =>
    db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: SUB } });

  async function seedSites(count: number) {
    const ids: string[] = [];
    const row = await readRow();
    for (let index = 0; index < count; index += 1) {
      const profile = await db.prisma.siteProfile.create({
        data: { accountId, name: `Site ${index}`, domain: `https://site${index}.example.com` },
      });
      const site = await seedMonitoredSite(db.prisma, {
        accountId,
        siteProfileId: profile.id,
        subscriptionId: row.id,
        domain: `https://site${index}.example.com`,
      });
      ids.push(site.id);
    }
    return ids;
  }

  it('an upgrade is immediate and prorated; limits switch now, the monthly items wait for the next service month', async () => {
    await startPro();
    kit.clock.advanceDays(29); // day 30 of a 30-day period

    expect(await changePlan(kit.runtime, accountId, { tier: 'Agency' })).toBe('upgraded');

    expect(kit.api.callsTo('/upgrade')[0]?.body).toEqual({
      product_id: testProductId('Agency', 'month'),
      update_behavior: 'proration-charge-immediately',
    });
    const row = await readRow();
    expect(row).toMatchObject({
      tier: 'Agency',
      siteLimit: 10,
      questionLimit: 300,
      status: 'active',
    });
    expect(row.monthlyItemsTier).toBe('Pro');
    expect(row.monthlyItemsFrom?.getTime()).toBe(row.currentPeriodEnd.getTime());
    const payments = await db.prisma.subscriptionPayment.findMany({
      where: { subscriptionId: row.id },
    });
    expect(payments.map((payment) => payment.kind).sort()).toEqual(['initial', 'proration']);
  });

  it('a downgrade is only stored: Creem hears of it 72 hours before the period ends, with no refund of the unused time', async () => {
    await startPro();
    expect(await changePlan(kit.runtime, accountId, { tier: 'Monitor' })).toBe(
      'downgrade-scheduled',
    );
    expect(kit.api.callsTo('/upgrade')).toHaveLength(0);
    const stored = await readRow();
    expect(stored).toMatchObject({
      tier: 'Pro',
      pendingTier: 'Monitor',
      pendingChangeSentAt: null,
    });

    // Too early: nothing is sent.
    kit.clock.advanceDays(10);
    expect((await runDowngradeSweep(kit.runtime)).downgradesSent).toBe(0);

    kit.clock.advanceDays(19.5); // within 72 hours of the period end
    expect((await runDowngradeSweep(kit.runtime)).downgradesSent).toBe(1);
    expect(kit.api.callsTo('/upgrade')[0]?.body).toEqual({
      product_id: testProductId('Monitor', 'month'),
      update_behavior: 'proration-none',
    });
    // Creem already changed the product, but the customer paid for Pro until the period ends.
    const held = await readRow();
    expect(held).toMatchObject({ tier: 'Pro', pendingTier: 'Monitor', siteLimit: 3 });
    expect(held.pendingChangeSentAt).not.toBeNull();
    // Sent once only.
    expect((await runDowngradeSweep(kit.runtime)).downgradesSent).toBe(0);
  });

  it('locks plan changes from the moment the downgrade is sent until the period ends', async () => {
    await startPro();
    await changePlan(kit.runtime, accountId, { tier: 'Monitor' });
    kit.clock.advanceDays(29.5);
    await runDowngradeSweep(kit.runtime);
    await expect(changePlan(kit.runtime, accountId, { tier: 'Agency' })).rejects.toMatchObject({
      code: 'PLAN_CHANGE_LOCKED',
    });
  });

  it('applies the downgrade when the period turns over, pausing the sites the customer did not keep', async () => {
    await startPro();
    const [first, second, third] = await seedSites(3);
    await expect(changePlan(kit.runtime, accountId, { tier: 'Monitor' })).rejects.toMatchObject({
      status: 400,
    });
    await changePlan(kit.runtime, accountId, {
      tier: 'Monitor',
      keep: { siteIds: [second!], questionIds: [] },
    });

    kit.clock.advanceDays(29.5);
    await runDowngradeSweep(kit.runtime);
    kit.clock.advanceDays(1);
    const start = kit.clock.now();
    kit.api.renew(SUB, 'txn_2', start, new Date(start.getTime() + 30 * DAY));
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', SUB);

    const row = await readRow();
    expect(row).toMatchObject({
      tier: 'Monitor',
      siteLimit: 1,
      questionLimit: 25,
      pendingTier: null,
    });
    expect(row.pendingChangeSentAt).toBeNull();
    const sites = await db.prisma.monitoredSite.findMany({
      where: { id: { in: [first!, second!, third!] } },
    });
    const byId = Object.fromEntries(sites.map((site) => [site.id, site]));
    expect(byId[second!]?.status).toBe('active');
    expect(byId[first!]).toMatchObject({ status: 'paused', pausedReason: 'downgrade' });
    expect(byId[third!]).toMatchObject({ status: 'paused', pausedReason: 'downgrade' });
  });

  it('a cancellation clears the pending downgrade and the sweep skips subscriptions that are ending or unpaid', async () => {
    await startPro();
    await changePlan(kit.runtime, accountId, { tier: 'Monitor' });
    await scheduleCancellation(kit.runtime, accountId);
    const cancelled = await readRow();
    expect(cancelled).toMatchObject({ status: 'scheduled_cancel', pendingTier: null });
    kit.clock.advanceDays(29.5);
    expect((await runDowngradeSweep(kit.runtime)).downgradesSent).toBe(0);
    expect(kit.api.callsTo('/upgrade')).toHaveLength(0);
  });

  it('withdraws a pending downgrade by choosing the current plan again', async () => {
    await startPro();
    await changePlan(kit.runtime, accountId, { tier: 'Monitor' });
    expect(await changePlan(kit.runtime, accountId, { tier: 'Pro' })).toBe('downgrade-withdrawn');
    expect((await readRow()).pendingTier).toBeNull();
  });

  it('refuses a plan change while the subscription is past due', async () => {
    await startPro();
    kit.api.setStatus(SUB, 'past_due');
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.past_due', SUB);
    await expect(changePlan(kit.runtime, accountId, { tier: 'Agency' })).rejects.toMatchObject({
      code: 'PLAN_CHANGE_UNAVAILABLE',
    });
  });
});
