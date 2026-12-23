import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { seedMonitoredSite } from '../test-utils/monitoring-seed.ts';
import { resumeSubscription, scheduleCancellation } from './cancel.ts';
import { buildSubscriptionView } from './subscription-view.ts';
import { runRenewalSweep } from './renewal-sweep.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  deliverSubscriptionEvent,
  seedOpenCheckout,
  seedTestAccount,
  type SubscriptionTestKit,
} from './test-support.ts';

const SUB = 'sub_life';

describe('subscription lifecycle', () => {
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

  async function startPaidSubscription() {
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, { subscriptionId: SUB, transactionId: 'txn_1' });
    const result = await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: SUB,
      transactionId: 'txn_1',
    });
    return { checkout, result };
  }

  it('turns a paid subscription checkout into an active subscription and never buys a one-time scan', async () => {
    const { checkout, result } = await startPaidSubscription();

    expect(result.results[0]?.outcome).toBe('processed');
    expect(result.createdScanIds).toEqual([]);
    const row = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: SUB },
    });
    expect(row).toMatchObject({
      accountId,
      tier: 'Pro',
      status: 'active',
      siteLimit: 3,
      questionLimit: 100,
      accountActiveKey: accountId,
    });
    expect(row.firstPaidAt).not.toBeNull();
    expect(await db.prisma.subscriptionPayment.count({ where: { subscriptionId: row.id } })).toBe(
      1,
    );
    expect(await db.prisma.purchase.count()).toBe(0);
    expect(await db.prisma.scan.count()).toBe(0);
    const stored = await db.prisma.subscriptionCheckout.findUniqueOrThrow({
      where: { id: checkout.id },
    });
    expect(stored).toMatchObject({ status: 'completed', subscriptionId: row.id });
    expect(await db.prisma.monitoringConsent.count({ where: { subscriptionId: row.id } })).toBe(1);
    const event = await db.prisma.webhookEvent.findFirstOrThrow({
      where: { eventType: 'checkout.completed' },
    });
    expect(event.accountId).toBe(accountId);
  });

  it('does not start access from a subscription event alone when nothing was paid', async () => {
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    kit.api.addSubscription({
      subscriptionId: SUB,
      productId: 'prod_pro_month',
      periodStart: kit.clock.now(),
      periodEnd: new Date(kit.clock.now().getTime() + 30 * 86_400_000),
      reference: checkout.reference,
    });
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.active', SUB);
    const row = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: SUB },
    });
    expect(row.status).toBe('incomplete');
    expect(row.firstPaidAt).toBeNull();
  });

  it('extends the period on a renewal and counts the payment once, however often it is redelivered', async () => {
    await startPaidSubscription();
    kit.clock.advanceDays(30);
    const start = kit.clock.now();
    kit.api.renew(SUB, 'txn_2', start, new Date(start.getTime() + 30 * 86_400_000));

    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', SUB, 'evt_paid_1');
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', SUB, 'evt_paid_1');
    await deliverSubscriptionEvent(
      kit,
      db.prisma,
      'subscription.paid',
      SUB,
      'evt_paid_manual_resend',
    );

    const row = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: SUB },
    });
    expect(row.currentPeriodStart.getTime()).toBe(start.getTime());
    const payments = await db.prisma.subscriptionPayment.findMany({
      where: { subscriptionId: row.id },
      orderBy: { paidAt: 'asc' },
    });
    expect(payments.map((payment) => [payment.providerTransactionId, payment.kind])).toEqual([
      ['txn_1', 'initial'],
      ['txn_2', 'renewal'],
    ]);
  });

  it('gives a grace window on a failed payment, recovers on payment, and pauses without deleting after it', async () => {
    await startPaidSubscription();
    const row = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: SUB },
    });
    const profile = await db.prisma.siteProfile.create({
      data: { accountId, name: 'Site', domain: 'https://site.example.com' },
    });
    const site = await seedMonitoredSite(db.prisma, {
      accountId,
      siteProfileId: profile.id,
      subscriptionId: row.id,
    });

    kit.clock.advanceDays(30);
    kit.api.setStatus(SUB, 'past_due');
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.past_due', SUB);
    const pastDue = await db.prisma.subscription.findUniqueOrThrow({ where: { id: row.id } });
    expect(pastDue.status).toBe('past_due');
    expect(pastDue.pastDueSince?.getTime()).toBe(kit.clock.now().getTime());

    kit.clock.advanceDays(3);
    kit.api.setStatus(SUB, 'active');
    kit.api.renew(
      SUB,
      'txn_2',
      kit.clock.now(),
      new Date(kit.clock.now().getTime() + 30 * 86_400_000),
    );
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', SUB);
    const recovered = await db.prisma.subscription.findUniqueOrThrow({ where: { id: row.id } });
    expect(recovered).toMatchObject({ status: 'active', pastDueSince: null });

    // Unpaid again, and this time the grace window runs out.
    kit.api.setStatus(SUB, 'past_due');
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.past_due', SUB);
    kit.clock.advanceDays(8);
    await runRenewalSweep(kit.runtime);
    const paused = await db.prisma.monitoredSite.findUniqueOrThrow({ where: { id: site.id } });
    expect(paused).toMatchObject({ status: 'paused', pausedReason: 'unpaid' });
    expect(await db.prisma.siteProfile.count({ where: { id: profile.id } })).toBe(1);
  });

  it('cancels at the end of the period, keeps access meanwhile, and can resume', async () => {
    await startPaidSubscription();
    await scheduleCancellation(kit.runtime, accountId);
    expect(kit.api.callsTo('/cancel').map((call) => call.body)).toEqual([
      { mode: 'scheduled', onExecute: 'cancel' },
    ]);
    const cancelling = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: SUB },
    });
    expect(cancelling).toMatchObject({ status: 'scheduled_cancel', cancelAtPeriodEnd: true });
    expect(cancelling.accountActiveKey).toBe(accountId);

    await resumeSubscription(kit.runtime, accountId);
    const resumed = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: SUB },
    });
    expect(resumed).toMatchObject({ status: 'active', cancelAtPeriodEnd: false });
  });

  describe('a paused subscription', () => {
    const readRow = () =>
      db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: SUB } });
    const viewOf = async () =>
      (await buildSubscriptionView(db.prisma, accountId, kit.clock.now(), 7)).subscription;

    it('can be resumed: it holds the live slot, access returns only once Creem reports it active', async () => {
      await startPaidSubscription();
      kit.api.setStatus(SUB, 'paused');
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.update', SUB);
      const paused = await readRow();
      expect(paused).toMatchObject({ status: 'paused', accountActiveKey: accountId });
      expect(await viewOf()).toMatchObject({ status: 'paused', canResume: true });
      expect((await viewOf())?.accessState).toBe('none');

      await resumeSubscription(kit.runtime, accountId);

      expect(kit.api.callsTo('/resume')).toHaveLength(1);
      expect(await readRow()).toMatchObject({ status: 'active', accountActiveKey: accountId });
      expect(await viewOf()).toMatchObject({ status: 'active', canResume: false });
    });

    it('stays paused when the resume call fails', async () => {
      await startPaidSubscription();
      kit.api.setStatus(SUB, 'paused');
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.update', SUB);
      kit.api.failNext('/v1/subscriptions/sub_life/resume', 503);

      await expect(resumeSubscription(kit.runtime, accountId)).rejects.toBeDefined();

      expect(await readRow()).toMatchObject({ status: 'paused' });
      expect((await viewOf())?.accessState).toBe('none');
    });

    it('is refused for a canceled subscription, and for an active one', async () => {
      await startPaidSubscription();
      await expect(resumeSubscription(kit.runtime, accountId)).rejects.toMatchObject({
        status: 409,
        code: 'SUBSCRIPTION_NOT_RESUMABLE',
      });
      expect((await viewOf())?.canResume).toBe(false);

      kit.api.setStatus(SUB, 'canceled');
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.canceled', SUB);
      await expect(resumeSubscription(kit.runtime, accountId)).rejects.toMatchObject({
        status: 404,
      });
      expect(kit.api.callsTo('/resume')).toHaveLength(0);
    });
  });

  it('ends the subscription for good when Creem reports it canceled, freeing the account for a new one', async () => {
    await startPaidSubscription();
    kit.api.setStatus(SUB, 'canceled');
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.canceled', SUB);
    const row = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: SUB },
    });
    expect(row.status).toBe('canceled');
    expect(row.accountActiveKey).toBeNull();
    // Terminal is monotonic: a later "active" snapshot cannot bring it back.
    kit.api.setStatus(SUB, 'active');
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.update', SUB);
    expect((await db.prisma.subscription.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'canceled',
    );
  });
});
