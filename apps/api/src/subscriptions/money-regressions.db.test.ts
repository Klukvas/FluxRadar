// Regression tests for the money paths a review found broken (fix round 1): every case
// here lost or double-charged a customer's money before. Each drives the production
// webhook handler and sweeps against the stateful fake Creem.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  subscriptionDisputeCreatedObject,
  subscriptionRefundCreatedObject,
} from '../billing/creem/test-payloads.ts';
import { deleteAccountData } from '../data-retention.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { monitoringAccess } from './access.ts';
import { refreshSubscriptionNow } from './access-refresh.ts';
import { changeExtraSites } from './addon.ts';
import { cancelSubscriptionsBeforeDeletion } from './account-deletion-guard.ts';
import { runCancelRequests } from './cancel-requests.ts';
import { runDowngradeSweep } from './downgrade-sweep.ts';
import { changePlan } from './plan-change.ts';
import { runReconciliation } from './reconciliation.ts';
import { requestRefund, runRefundRequests } from './refunds.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import {
  SUBSCRIPTION_TEST_START,
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  deliverRawEvent,
  deliverSubscriptionEvent,
  seedOpenCheckout,
  seedTestAccount,
  testProductId,
  type SubscriptionTestKit,
} from './test-support.ts';

const DAY = 86_400_000;
const ACCESS_OPTIONS = { graceDays: 7 };

describe('subscription money regressions', () => {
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

  async function startBase(tier: 'Pro' | 'Agency' | 'Monitor', sub: string, txn: string) {
    const priceCents = { Monitor: 2900, Pro: 7900, Agency: 24900 }[tier];
    const checkout = await seedOpenCheckout(db.prisma, { accountId, tier, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: sub,
      transactionId: txn,
      tier,
      priceCents,
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: sub,
      transactionId: txn,
      tier,
      amountCents: priceCents,
    });
  }

  async function startAddon(units: number) {
    const checkout = await seedOpenCheckout(db.prisma, {
      accountId,
      kind: 'extra-sites',
      units,
      now: kit.clock.now(),
    });
    const start = kit.clock.now();
    kit.api.addSubscription(
      {
        subscriptionId: 'sub_addon',
        customerId: 'cust_fake',
        productId: testProductId('extra-sites', 'month'),
        periodStart: start,
        periodEnd: new Date(start.getTime() + 30 * DAY),
        priceCents: 1500 * units,
        units,
        reference: checkout.reference,
        updatedAt: start,
      },
      { transactionId: 'txn_addon', amountCents: 1500 * units },
    );
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: 'sub_addon',
      transactionId: 'txn_addon',
      tier: 'extra-sites',
    });
  }

  const rowOf = (providerSubscriptionId: string) =>
    db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId } });

  const accessOf = async (providerSubscriptionId: string) =>
    monitoringAccess(await rowOf(providerSubscriptionId), kit.clock.now(), ACCESS_OPTIONS).state;

  function renewAt(subscriptionId: string, transactionId: string, startedAt: Date) {
    kit.api.renew(
      subscriptionId,
      transactionId,
      startedAt,
      new Date(startedAt.getTime() + 30 * DAY),
    );
  }

  const secondPeriodStart = new Date(SUBSCRIPTION_TEST_START.getTime() + 30 * DAY);

  describe('M1: an add-on decrease lands when the add-on renews', () => {
    it('keeps the lower unit count after the add-on turns over at the lower count', async () => {
      await startBase('Agency', 'sub_agency', 'txn_base');
      await startAddon(3);
      expect(await changeExtraSites(kit.runtime, accountId, 1)).toBe('decrease-scheduled');
      kit.clock.advanceDays(29.5);
      expect((await runDowngradeSweep(kit.runtime)).addonDecreasesSent).toBe(1);

      kit.clock.advanceDays(1);
      renewAt('sub_addon', 'txn_addon_2', secondPeriodStart);
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');

      const row = await rowOf('sub_agency');
      expect(row.extraSiteUnits).toBe(1);
      expect(row.pendingExtraSiteUnits).toBeNull();
    });

    it('still holds the old units while the paid period is running', async () => {
      await startBase('Agency', 'sub_agency', 'txn_base');
      await startAddon(3);
      await changeExtraSites(kit.runtime, accountId, 1);
      kit.clock.advanceDays(29.5);
      await runDowngradeSweep(kit.runtime);
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      expect((await rowOf('sub_agency')).extraSiteUnits).toBe(3);
    });
  });

  describe('M4: a downgrade whose window was missed', () => {
    it('is sent 72 hours before the period ends, not 24', async () => {
      await startBase('Pro', 'sub_pro', 'txn_pro');
      await changePlan(kit.runtime, accountId, { tier: 'Monitor' });
      kit.clock.advanceDays(26.9);
      expect((await runDowngradeSweep(kit.runtime)).downgradesSent).toBe(0);
      kit.clock.advanceDays(0.2);
      expect((await runDowngradeSweep(kit.runtime)).downgradesSent).toBe(1);
      expect(kit.api.productOf('sub_pro')).toBe(testProductId('Monitor', 'month'));
    });

    it('retries after a Creem outage and alerts the owner when still unsent 6 hours before the end', async () => {
      await startBase('Pro', 'sub_pro', 'txn_pro');
      await changePlan(kit.runtime, accountId, { tier: 'Monitor' });
      kit.clock.advanceDays(27.5);
      kit.api.failNext('/v1/subscriptions/sub_pro/upgrade', 503);
      expect((await runDowngradeSweep(kit.runtime)).downgradesSent).toBe(0);
      expect(kit.alerts.messages).toHaveLength(0);
      kit.clock.advanceDays(2.4);
      kit.api.failNext('/v1/subscriptions/sub_pro/upgrade', 503);
      await runDowngradeSweep(kit.runtime);
      expect(kit.alerts.messages.map((message) => message.subject).join(' ')).toMatch(/downgrade/i);
      kit.alerts.messages.length = 0;
      await runDowngradeSweep(kit.runtime);
      expect(kit.api.productOf('sub_pro')).toBe(testProductId('Monitor', 'month'));
    });

    it('sends at once and tells the owner when the period already turned over at the old price', async () => {
      await startBase('Pro', 'sub_pro', 'txn_pro');
      await changePlan(kit.runtime, accountId, { tier: 'Monitor' });
      kit.clock.advanceDays(30.1);
      renewAt('sub_pro', 'txn_pro_2', secondPeriodStart);
      await refreshSubscriptionNow(kit.runtime, 'sub_pro', 'test');
      expect(kit.alerts.messages).toHaveLength(0);

      const sweep = await runDowngradeSweep(kit.runtime);
      expect(sweep.downgradesSent).toBe(1);
      expect(kit.api.productOf('sub_pro')).toBe(testProductId('Monitor', 'month'));
      expect(kit.alerts.messages).toHaveLength(1);
      expect(kit.alerts.messages[0]?.detail).toMatch(/old plan|higher|refund/i);
      // One alert per missed window, however many passes run.
      await runDowngradeSweep(kit.runtime);
      expect(kit.alerts.messages).toHaveLength(1);
    });
  });

  describe('M2: a duplicate base subscription is cancelled and refunded durably', () => {
    async function openDuplicate(reference: string, withTransaction: boolean) {
      const start = kit.clock.now();
      kit.api.addSubscription(
        {
          subscriptionId: 'sub_second',
          customerId: 'cust_fake',
          productId: testProductId('Pro', 'month'),
          periodStart: start,
          periodEnd: new Date(start.getTime() + 30 * DAY),
          priceCents: 7900,
          reference,
          updatedAt: start,
        },
        withTransaction ? { transactionId: 'txn_b', amountCents: 7900 } : undefined,
      );
    }

    it('refunds a duplicate whose payment arrives after its row exists, even if the first cancel failed', async () => {
      await startBase('Pro', 'sub_first', 'txn_a');
      const second = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      await openDuplicate(second.reference, false);
      kit.api.failNext('/v1/subscriptions/sub_second/cancel', 503);
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.active', 'sub_second');
      kit.api.addTransaction({
        id: 'txn_b',
        subscriptionId: 'sub_second',
        customerId: 'cust_fake',
        amountCents: 7900,
        createdAt: kit.clock.now(),
        periodStart: kit.clock.now(),
        periodEnd: new Date(kit.clock.now().getTime() + 30 * DAY),
      });
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', 'sub_second');
      await runReconciliation(kit.runtime);

      expect(kit.api.statusOf('sub_second')).toBe('canceled');
      expect(kit.api.transactions.find((entry) => entry.id === 'txn_b')?.refundedCents).toBe(7900);
      // The first subscription is untouched.
      expect(kit.api.statusOf('sub_first')).toBe('active');
    });

    it('keeps a must-cancel marker that the sweep retries when Creem was down', async () => {
      await startBase('Pro', 'sub_first', 'txn_a');
      const second = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      await openDuplicate(second.reference, true);
      // Creem is down for every cancel attempt of this delivery (distinct prefixes arm several failures).
      kit.api.failNext('/v1/subscriptions/sub_second/cancel', 503);
      kit.api.failNext('/v1/subscriptions/sub_second/canc', 503);
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.active', 'sub_second');
      expect(kit.api.statusOf('sub_second')).toBe('active');
      const pending = await db.prisma.subscriptionCancelRequest.findMany({
        where: { status: 'pending' },
      });
      expect(pending.map((entry) => entry.providerSubscriptionId)).toEqual(['sub_second']);

      await runCancelRequests(kit.runtime, runSubscriptionEffects);
      await runRefundRequests(kit.runtime);
      expect(kit.api.statusOf('sub_second')).toBe('canceled');
      expect(kit.api.transactions.find((entry) => entry.id === 'txn_b')?.refundedCents).toBe(7900);
      expect(
        await db.prisma.subscriptionCancelRequest.count({ where: { status: 'pending' } }),
      ).toBe(0);
    });

    it('says "requested" in the owner alert and never lets a duplicate count as an earlier subscription', async () => {
      await startBase('Pro', 'sub_first', 'txn_a');
      const second = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      await openDuplicate(second.reference, true);
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.active', 'sub_second');
      expect(kit.alerts.messages.some((message) => /requested/i.test(message.detail))).toBe(true);

      // The first subscription is still eligible for the automatic 14-day refund.
      kit.api.setStatus('sub_second', 'canceled');
      expect((await requestRefund(kit.runtime, accountId)).outcome).toBe('refund-requested');
    });
  });

  describe('M3: a dashboard refund or dispute ends access in the same transaction', () => {
    it('ends access locally and retries the cancel when Creem was down', async () => {
      await startBase('Pro', 'sub_pro', 'txn_pro');
      const transaction = kit.api.transactions.find((entry) => entry.id === 'txn_pro')!;
      transaction.refundedCents = 7900;
      transaction.status = 'refunded';
      kit.api.failNext('/v1/subscriptions/sub_pro/cancel', 503);
      await deliverRawEvent(
        kit,
        db.prisma,
        'refund.created',
        subscriptionRefundCreatedObject('txn_pro', 7900),
      );
      expect(await accessOf('sub_pro')).toBe('none');
      expect(kit.api.statusOf('sub_pro')).toBe('active');

      kit.clock.advanceDays(1);
      await runReconciliation(kit.runtime);
      expect(kit.api.statusOf('sub_pro')).toBe('canceled');
      expect(await accessOf('sub_pro')).toBe('none');
    });

    it('treats a dispute the same way', async () => {
      await startBase('Pro', 'sub_pro', 'txn_pro');
      kit.api.failNext('/v1/subscriptions/sub_pro/cancel', 503);
      await deliverRawEvent(
        kit,
        db.prisma,
        'dispute.created',
        subscriptionDisputeCreatedObject('txn_pro', 7900),
      );
      expect(await accessOf('sub_pro')).toBe('none');
      await runCancelRequests(kit.runtime, runSubscriptionEffects);
      expect(kit.api.statusOf('sub_pro')).toBe('canceled');
    });
  });

  describe('M5 and D-C30: deletion and checkouts', () => {
    it('refuses to delete the account while an unexpired checkout is open', async () => {
      await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      await expect(
        cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId),
      ).rejects.toMatchObject({ status: 409, code: 'ACCOUNT_HAS_OPEN_CHECKOUT' });
    });

    it('allows deletion once the checkout expired', async () => {
      await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      kit.clock.advanceDays(2);
      await expect(
        cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId),
      ).resolves.toBeUndefined();
    });

    it('cancels and refunds a checkout that was paid after the account was deleted', async () => {
      const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      kit.clock.advanceDays(2);
      await cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId);
      await deleteAccountData(db.prisma, accountId, null);
      creemPaidSubscription(kit, checkout.reference, {
        subscriptionId: 'sub_orphan',
        transactionId: 'txn_o',
      });
      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: checkout.reference,
        subscriptionId: 'sub_orphan',
        transactionId: 'txn_o',
      });
      expect(kit.api.statusOf('sub_orphan')).toBe('canceled');
      expect(kit.api.transactions.find((entry) => entry.id === 'txn_o')?.refundedCents).toBe(7900);
      expect(kit.alerts.messages.length).toBeGreaterThan(0);
    });

    it('keeps the orphan cancel durable when Creem is down at that moment', async () => {
      const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      kit.clock.advanceDays(2);
      await deleteAccountData(db.prisma, accountId, null);
      creemPaidSubscription(kit, checkout.reference, {
        subscriptionId: 'sub_orphan',
        transactionId: 'txn_o',
      });
      kit.api.failNext('/v1/subscriptions/sub_orphan/cancel', 503);
      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: checkout.reference,
        subscriptionId: 'sub_orphan',
        transactionId: 'txn_o',
      });
      expect(kit.api.statusOf('sub_orphan')).toBe('active');
      await runCancelRequests(kit.runtime, runSubscriptionEffects);
      expect(kit.api.statusOf('sub_orphan')).toBe('canceled');
      expect(kit.api.transactions.find((entry) => entry.id === 'txn_o')?.refundedCents).toBe(7900);
    });
  });

  describe('M6: a payment first seen already refunded', () => {
    it('grants no access and is not counted as paid', async () => {
      const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      creemPaidSubscription(kit, checkout.reference, {
        subscriptionId: 'sub_r',
        transactionId: 'txn_r',
      });
      const transaction = kit.api.transactions.find((entry) => entry.id === 'txn_r')!;
      transaction.refundedCents = 7900;
      transaction.status = 'refunded';
      await deliverRawEvent(
        kit,
        db.prisma,
        'refund.created',
        subscriptionRefundCreatedObject('txn_r', 7900),
      );
      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: checkout.reference,
        subscriptionId: 'sub_r',
        transactionId: 'txn_r',
      });
      await runReconciliation(kit.runtime);

      expect(await accessOf('sub_r')).toBe('none');
      const row = await rowOf('sub_r');
      expect(row.firstPaidAt).toBeNull();
      expect(await db.prisma.subscriptionPayment.findFirstOrThrow({})).toMatchObject({
        refundedCents: 7900,
      });
    });
  });

  describe('M9, M10, M11: refunds', () => {
    it('refunds every payment since the first one inside the 14-day window, not just the first', async () => {
      await startBase('Pro', 'sub_pro', 'txn_pro');
      kit.clock.advanceDays(5);
      kit.api.addTransaction({
        id: 'txn_extra',
        subscriptionId: 'sub_pro',
        customerId: 'cust_fake',
        amountCents: 1000,
        createdAt: kit.clock.now(),
        periodStart: SUBSCRIPTION_TEST_START,
        periodEnd: new Date(SUBSCRIPTION_TEST_START.getTime() + 30 * DAY),
      });
      await refreshSubscriptionNow(kit.runtime, 'sub_pro', 'test');
      await requestRefund(kit.runtime, accountId);
      await runRefundRequests(kit.runtime);
      const refunded = kit.api.transactions.map((entry) => [entry.id, entry.refundedCents ?? 0]);
      expect(refunded).toEqual([
        ['txn_pro', 7900],
        ['txn_extra', 1000],
      ]);
    });

    it('never compares the refund event amount (buyer currency) with USD payments', async () => {
      await startBase('Pro', 'sub_pro', 'txn_pro');
      const transaction = kit.api.transactions.find((entry) => entry.id === 'txn_pro')!;
      transaction.refundedCents = 7900;
      transaction.status = 'refunded';
      // 99999 buyer-currency units: far above the USD payment, yet the transaction says fully refunded.
      await deliverRawEvent(
        kit,
        db.prisma,
        'refund.created',
        subscriptionRefundCreatedObject('txn_pro', 99_999, 7900),
      );
      expect(await db.prisma.subscriptionPayment.findFirstOrThrow({})).toMatchObject({
        refundedCents: 7900,
      });
    });
  });

  describe('M15: past-due start', () => {
    it('begins the grace window no later than the end of the paid period', async () => {
      await startBase('Pro', 'sub_pro', 'txn_pro');
      kit.clock.advanceDays(33);
      kit.api.setStatus('sub_pro', 'past_due');
      await refreshSubscriptionNow(kit.runtime, 'sub_pro', 'test');
      const row = await rowOf('sub_pro');
      expect(row.pastDueSince?.toISOString()).toBe(row.currentPeriodEnd.toISOString());
    });
  });
});
