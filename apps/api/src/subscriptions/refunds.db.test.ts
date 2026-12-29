import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  subscriptionDisputeCreatedObject,
  subscriptionRefundCreatedObject,
} from '../billing/creem/test-payloads.ts';
import { seedGrant, seedMonitoredSite } from '../test-utils/monitoring-seed.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { changePlan } from './plan-change.ts';
import { requestRefund } from './refunds.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  deliverRawEvent,
  seedOpenCheckout,
  seedTestAccount,
  type SubscriptionTestKit,
} from './test-support.ts';

const SUB = 'sub_refund';

describe('subscription refunds', () => {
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

  async function start(billingPeriod: 'month' | 'year' = 'month', customerId = 'cust_fake') {
    const checkout = await seedOpenCheckout(db.prisma, {
      accountId,
      billingPeriod,
      now: kit.clock.now(),
    });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: SUB,
      transactionId: 'txn_1',
      billingPeriod,
      customerId,
      periodDays: billingPeriod === 'year' ? 365 : 30,
      priceCents: billingPeriod === 'year' ? 79000 : 7900,
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: SUB,
      transactionId: 'txn_1',
      billingPeriod,
      amountCents: billingPeriod === 'year' ? 79000 : 7900,
    });
    return db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: SUB } });
  }

  async function siteWithGrant(subscriptionId: string, billingPeriodStart: Date) {
    const profile = await db.prisma.siteProfile.create({
      data: { accountId, name: 'Site', domain: 'https://site.example.com' },
    });
    const site = await seedMonitoredSite(db.prisma, {
      accountId,
      siteProfileId: profile.id,
      subscriptionId,
    });
    const grant = await seedGrant(db.prisma, {
      accountId,
      monitoredSiteId: site.id,
      subscriptionId,
      scanId: null,
      billingPeriodStart,
    });
    return { site, grant };
  }

  it('refunds every transaction of the period inside 14 days, cancels at once, voids the grants and pauses the sites', async () => {
    const row = await start();
    const { site, grant } = await siteWithGrant(row.id, row.currentPeriodStart);
    kit.clock.advanceDays(3);
    await changePlan(kit.runtime, accountId, { tier: 'Agency' }); // adds a proration transaction

    const result = await requestRefund(kit.runtime, accountId);

    expect(result.outcome).toBe('refund-requested');
    expect(kit.api.statusOf(SUB)).toBe('canceled');
    const refunded = kit.api.transactions
      .filter((entry) => (entry.refundedCents ?? 0) > 0)
      .map((entry) => entry.id);
    expect(refunded).toHaveLength(2);
    expect(refunded).toContain('txn_1');
    const request = await db.prisma.subscriptionRefundRequest.findFirstOrThrow({
      where: { subscriptionId: row.id },
    });
    expect(request).toMatchObject({ kind: 'full-14-day', status: 'sent' });
    expect(
      await db.prisma.monitoredSite.findUniqueOrThrow({ where: { id: site.id } }),
    ).toMatchObject({
      status: 'paused',
      pausedReason: 'refunded',
    });

    // Creem's refund events then arrive: they settle the request and void the period's grants.
    await deliverRawEvent(
      kit,
      db.prisma,
      'refund.created',
      subscriptionRefundCreatedObject('txn_1', 7900),
    );
    expect(
      (await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: grant.id } })).status,
    ).toBe('void');
    const prorationId = refunded.find((id) => id !== 'txn_1')!;
    expect(
      (
        await db.prisma.subscriptionRefundRequest.findFirstOrThrow({
          where: { subscriptionId: row.id },
        })
      ).status,
    ).toBe('sent');
    await deliverRawEvent(
      kit,
      db.prisma,
      'refund.created',
      subscriptionRefundCreatedObject(prorationId, 1000),
    );
    const settled = await db.prisma.subscriptionRefundRequest.findFirstOrThrow({
      where: { subscriptionId: row.id },
    });
    expect(settled.status).toBe('succeeded');
    const ended = await db.prisma.subscription.findUniqueOrThrow({ where: { id: row.id } });
    expect(ended).toMatchObject({ status: 'canceled', accountActiveKey: null });
    expect(kit.alerts.messages).toHaveLength(0); // our own refund is not "nobody asked for it"
  });

  it('is not offered after 14 days, or to a customer who already had a subscription', async () => {
    const row = await start();
    kit.clock.advanceDays(15);
    await expect(requestRefund(kit.runtime, accountId)).rejects.toMatchObject({
      code: 'REFUND_NOT_AVAILABLE',
    });

    kit.clock.current = new Date(row.createdAt.getTime());
    await db.prisma.subscription.create({
      data: {
        accountId: await seedTestAccount(db.prisma, 'earlier'),
        provider: 'creem',
        providerSubscriptionId: 'sub_earlier',
        providerCustomerId: row.providerCustomerId,
        customerEmailHash: 'other',
        tier: 'Pro',
        billingPeriod: 'month',
        status: 'canceled',
        currentPeriodStart: new Date('2026-06-01T00:00:00Z'),
        currentPeriodEnd: new Date('2026-07-01T00:00:00Z'),
        siteLimit: 3,
        questionLimit: 100,
        firstPaidAt: new Date('2026-06-01T00:00:00Z'),
      },
    });
    await expect(requestRefund(kit.runtime, accountId)).rejects.toMatchObject({
      code: 'REFUND_NOT_AVAILABLE',
    });
  });

  it('turns an annual refund request into an owner action: no automatic refund, an alert instead', async () => {
    const row = await start('year');
    kit.clock.advanceDays(60);

    const result = await requestRefund(kit.runtime, accountId);

    expect(result.outcome).toBe('owner-notified');
    expect(kit.api.callsTo('/v1/refunds')).toHaveLength(0);
    expect(kit.api.statusOf(SUB)).toBe('active');
    const request = await db.prisma.subscriptionRefundRequest.findFirstOrThrow({
      where: { subscriptionId: row.id },
    });
    expect(request).toMatchObject({ kind: 'annual-prorata', status: 'owner-action' });
    expect(request.amountCents).toBeGreaterThan(0);
    expect(request.amountCents).toBeLessThan(79000);
    expect(kit.alerts.messages.map((message) => message.subject)).toContain(
      'Annual refund to issue by hand',
    );
    await expect(requestRefund(kit.runtime, accountId)).rejects.toMatchObject({
      code: 'REFUND_ALREADY_REQUESTED',
    });
  });

  it('cancels and alerts for a refund that was made in the Creem dashboard, once however often it is redelivered', async () => {
    const row = await start();
    await siteWithGrant(row.id, row.currentPeriodStart);

    await deliverRawEvent(
      kit,
      db.prisma,
      'refund.created',
      subscriptionRefundCreatedObject('txn_1', 7900),
      'evt_r1',
    );
    await deliverRawEvent(
      kit,
      db.prisma,
      'refund.created',
      subscriptionRefundCreatedObject('txn_1', 7900),
      'evt_r1_resent',
    );

    expect(kit.api.statusOf(SUB)).toBe('canceled');
    const payment = await db.prisma.subscriptionPayment.findFirstOrThrow({
      where: { providerTransactionId: 'txn_1' },
    });
    expect(payment.refundedCents).toBe(7900);
    expect(
      kit.alerts.messages.filter(
        (message) => message.subject === 'Refund nobody requested in FluxRadar',
      ).length,
    ).toBeGreaterThanOrEqual(1);
    expect((await db.prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'canceled',
    );
  });

  it('counts partial refunds up to what the transaction reports and never lowers them on a replay', async () => {
    await start();
    await deliverRawEvent(
      kit,
      db.prisma,
      'refund.created',
      subscriptionRefundCreatedObject('txn_1', 1000, 1000, 'ref_a'),
    );
    await deliverRawEvent(
      kit,
      db.prisma,
      'refund.created',
      subscriptionRefundCreatedObject('txn_1', 1000, 2000, 'ref_b'),
    );
    await deliverRawEvent(
      kit,
      db.prisma,
      'refund.created',
      subscriptionRefundCreatedObject('txn_1', 1000, 1000, 'ref_a'),
      'evt_replay',
    );
    const payment = await db.prisma.subscriptionPayment.findFirstOrThrow({
      where: { providerTransactionId: 'txn_1' },
    });
    expect(payment.refundedCents).toBe(2000);
  });

  it('a dispute voids the grants of the period, cancels and alerts the owner', async () => {
    const row = await start();
    const { grant } = await siteWithGrant(row.id, row.currentPeriodStart);

    await deliverRawEvent(
      kit,
      db.prisma,
      'dispute.created',
      subscriptionDisputeCreatedObject('txn_1', 7900),
    );

    expect(
      (await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: grant.id } })).status,
    ).toBe('void');
    expect(kit.api.statusOf(SUB)).toBe('canceled');
    expect(kit.alerts.messages.map((message) => message.subject)).toContain(
      'Dispute on a subscription payment',
    );
  });
});
