// Regression tests for the money paths fix round 2 closed: what an erased account leaves
// behind (tombstones), a deletion that cannot read its subscription, and refunds that
// must survive the account.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CreemApiError } from '../billing/creem/client.ts';
import { deleteAccountData } from '../data-retention.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { cancelSubscriptionsBeforeDeletion } from './account-deletion-guard.ts';
import { runCancelRequests } from './cancel-requests.ts';
import { hashCheckoutReference } from './deletion-tombstones.ts';
import { requestRefund } from './refunds.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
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

const DAY = 86_400_000;
const SUB = 'sub_pro';

describe('subscription fix round 2: deletion and orphans', () => {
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

  async function startPro(subscriptionId = SUB, transactionId = 'txn_pro') {
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, { subscriptionId, transactionId });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId,
      transactionId,
    });
    return checkout;
  }

  const refundedOf = (transactionId: string) =>
    kit.api.transactions.find((entry) => entry.id === transactionId)?.refundedCents ?? 0;

  async function deleteAccount() {
    await cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId, kit.clock.now());
    await deleteAccountData(db.prisma, accountId, null);
  }

  async function sweepCancelRequests() {
    await runCancelRequests(kit.runtime, runSubscriptionEffects);
  }

  describe('A: the deletion leaves tombstones, and only they allow a refund', () => {
    it('P9: the cancellation we asked for at deletion is never refunded when its event arrives', async () => {
      await startPro();
      kit.clock.advanceDays(20);
      await deleteAccount();
      kit.alerts.messages.length = 0;

      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.canceled', SUB);
      await sweepCancelRequests();

      expect(refundedOf('txn_pro')).toBe(0);
      expect(kit.alerts.messages).toHaveLength(0);
      expect(await db.prisma.subscriptionCancelRequest.findMany()).toMatchObject([
        { providerSubscriptionId: SUB, reason: 'account-deleted', status: 'done' },
      ]);
    });

    it('writes one cancel tombstone per subscription and add-on id, and a hash per checkout reference', async () => {
      const checkout = await startPro();
      await db.prisma.subscription.update({
        where: { providerSubscriptionId: SUB },
        data: { addonProviderSubscriptionId: 'sub_addon', addonStatus: 'active' },
      });
      kit.clock.advanceDays(1);
      await deleteAccount();

      const requests = await db.prisma.subscriptionCancelRequest.findMany({
        orderBy: { providerSubscriptionId: 'asc' },
      });
      expect(
        requests.map((request) => [request.providerSubscriptionId, request.reason, request.status]),
      ).toEqual([
        ['sub_addon', 'account-deleted', 'done'],
        [SUB, 'account-deleted', 'done'],
      ]);
      const hashes = await db.prisma.deletedCheckoutReference.findMany();
      expect(hashes.map((row) => row.referenceHash)).toEqual([
        hashCheckoutReference(checkout.reference),
      ]);
      expect(hashes[0]?.referenceHash).not.toContain(checkout.reference);
    });

    it('a late event of an old subscription of the deleted account is not a payment to refund', async () => {
      await startPro();
      kit.clock.advanceDays(2);
      await deleteAccount();
      kit.alerts.messages.length = 0;
      // Creem resends an old payment event, long after the account is gone.
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', SUB);
      expect(refundedOf('txn_pro')).toBe(0);
      expect(kit.alerts.messages).toHaveLength(0);
    });

    it('a checkout paid after the deletion is cancelled and refunded in full, with an alert', async () => {
      const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      kit.clock.advanceDays(2);
      await deleteAccount();
      creemPaidSubscription(kit, checkout.reference, {
        subscriptionId: 'sub_late',
        transactionId: 'txn_late',
      });
      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: checkout.reference,
        subscriptionId: 'sub_late',
        transactionId: 'txn_late',
      });

      expect(kit.api.statusOf('sub_late')).toBe('canceled');
      expect(refundedOf('txn_late')).toBe(7900);
      expect(kit.alerts.messages.map((message) => message.subject)).toEqual([
        'Payment for a deleted account',
      ]);
      // Its own follow-up event is the cancel we asked for: no second alert.
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.canceled', 'sub_late');
      expect(kit.alerts.messages).toHaveLength(1);
    });

    it('a payment made before the deletion, arriving after it, was never linked to us: cancelled and refunded', async () => {
      const early = createSubscriptionTestKit(db.prisma, {
        start: new Date('2026-01-05T10:00:00Z'),
      });
      const checkout = await seedOpenCheckout(db.prisma, { accountId, now: early.clock.now() });
      early.clock.advanceDays(2);
      await deleteAccountWith(early);
      creemPaidSubscription(early, checkout.reference, {
        subscriptionId: 'sub_before',
        transactionId: 'txn_before',
      });
      // The payment is dated 2026-01-05, before the deletion happened (D-C30, round 3).
      await deliverCheckoutCompleted(early, db.prisma, {
        reference: checkout.reference,
        subscriptionId: 'sub_before',
        transactionId: 'txn_before',
      });

      expect(early.api.statusOf('sub_before')).toBe('canceled');
      expect(early.api.transactions[0]?.refundedCents ?? 0).toBe(7900);
      expect(early.alerts.messages.map((message) => message.subject)).toEqual([
        'Payment for a deleted account',
      ]);
    });

    async function deleteAccountWith(other: SubscriptionTestKit) {
      await cancelSubscriptionsBeforeDeletion(
        other.runtime,
        db.prisma,
        accountId,
        other.clock.now(),
      );
      await deleteAccountData(db.prisma, accountId, null);
    }

    it('a reference this deployment never issued is reported to the owner and nothing else', async () => {
      creemPaidSubscription(kit, 'never-issued-reference', {
        subscriptionId: 'sub_stranger',
        transactionId: 'txn_stranger',
      });
      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: 'never-issued-reference',
        subscriptionId: 'sub_stranger',
        transactionId: 'txn_stranger',
      });
      await sweepCancelRequests();

      expect(kit.api.statusOf('sub_stranger')).toBe('active');
      expect(kit.api.callsTo('/cancel')).toHaveLength(0);
      expect(refundedOf('txn_stranger')).toBe(0);
      // Only the memory that the owner was told (no money action, never worked off).
      expect(await db.prisma.subscriptionCancelRequest.findMany()).toMatchObject([
        { providerSubscriptionId: 'sub_stranger', status: 'ignored' },
      ]);
      expect(kit.alerts.messages.map((message) => message.subject)).toEqual([
        'Subscription with an unknown checkout reference',
      ]);
    });

    it('a restored backup that lacks the checkout row is reported, never refunded', async () => {
      const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      creemPaidSubscription(kit, checkout.reference, {
        subscriptionId: 'sub_restored',
        transactionId: 'txn_restored',
      });
      // The database was restored from a copy taken before this checkout existed.
      await db.prisma.subscriptionCheckout.deleteMany({ where: { reference: checkout.reference } });
      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: checkout.reference,
        subscriptionId: 'sub_restored',
        transactionId: 'txn_restored',
      });
      await sweepCancelRequests();

      expect(kit.api.statusOf('sub_restored')).toBe('active');
      expect(refundedOf('txn_restored')).toBe(0);
      expect(kit.alerts.messages).toHaveLength(1);
    });

    it('the reconciliation product search follows the same rule for a stranger on our product', async () => {
      await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      const start = kit.clock.now();
      kit.api.addSubscription(
        {
          subscriptionId: 'sub_foreign',
          customerId: 'cust_foreign',
          productId: testProductId('Pro', 'month'),
          periodStart: start,
          periodEnd: new Date(start.getTime() + 30 * DAY),
          priceCents: 7900,
          reference: 'foreign-deployment-reference',
          updatedAt: start,
        },
        { transactionId: 'txn_foreign', amountCents: 7900 },
      );
      const { runReconciliation } = await import('./reconciliation.ts');
      await runReconciliation(kit.runtime);

      expect(kit.api.statusOf('sub_foreign')).toBe('active');
      expect(refundedOf('txn_foreign')).toBe(0);
      expect(kit.alerts.messages.map((message) => message.subject)).toContain(
        'Subscription with an unknown checkout reference',
      );
    });
  });

  describe('C: a subscription Creem will not return is cancelled first', () => {
    it('continues only when the cancel is refused for good too', async () => {
      await startPro();
      kit.api.failNext(`/v1/subscriptions?subscription_id=${SUB}`, 404);
      kit.api.failNext(`/v1/subscriptions/${SUB}/cancel`, 404);

      await expect(
        cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId),
      ).resolves.toBeUndefined();

      expect(kit.api.callsTo(`/v1/subscriptions/${SUB}/cancel`)).toHaveLength(1);
      expect(
        await db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: SUB } }),
      ).toMatchObject({ status: 'canceled', endReason: 'creem-unknown' });
      expect(kit.alerts.messages).toHaveLength(1);
    });

    it('aborts, and queues a durable cancel, when the read said 404 but the cancel hit an outage', async () => {
      await startPro();
      kit.api.failNext(`/v1/subscriptions?subscription_id=${SUB}`, 404);
      kit.api.failNext(`/v1/subscriptions/${SUB}/cancel`, 503);

      await expect(
        cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId),
      ).rejects.toBeInstanceOf(CreemApiError);

      expect(await db.prisma.account.count({ where: { id: accountId } })).toBe(1);
      expect(
        (await db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: SUB } }))
          .status,
      ).toBe('active');
      expect(await db.prisma.subscriptionCancelRequest.findMany()).toMatchObject([
        { providerSubscriptionId: SUB, status: 'pending' },
      ]);
      // The hourly pass keeps trying, and Creem is told even though the read keeps failing.
      kit.api.failNext(`/v1/subscriptions?subscription_id=${SUB}`, 404);
      await sweepCancelRequests();
      expect(kit.api.statusOf(SUB)).toBe('canceled');
    });

    it('treats a cancel Creem accepts as done even though the read failed', async () => {
      await startPro();
      kit.api.failNext(`/v1/subscriptions?subscription_id=${SUB}`, 404);

      await cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId);

      expect(kit.api.statusOf(SUB)).toBe('canceled');
    });

    it('does the same for a subscription of the other Creem mode', async () => {
      await startPro();
      await db.prisma.subscription.update({
        where: { providerSubscriptionId: SUB },
        data: { providerSubscriptionId: 'sub_live_mode' },
      });
      const start = kit.clock.now();
      kit.api.addSubscription({
        subscriptionId: 'sub_live_mode',
        customerId: 'cust_fake',
        productId: testProductId('Pro', 'month'),
        periodStart: start,
        periodEnd: new Date(start.getTime() + 30 * DAY),
        mode: 'prod',
      });
      kit.api.failNext('/v1/subscriptions/sub_live_mode/cancel', 503);

      await expect(
        cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId),
      ).rejects.toBeInstanceOf(CreemApiError);
      expect(kit.api.callsTo('/v1/subscriptions/sub_live_mode/cancel')).toHaveLength(1);

      kit.api.failNext('/v1/subscriptions/sub_live_mode/cancel', 404);
      await cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId);
      expect(
        await db.prisma.subscription.findUniqueOrThrow({
          where: { providerSubscriptionId: 'sub_live_mode' },
        }),
      ).toMatchObject({ status: 'canceled', endReason: 'creem-other-mode' });
    });
  });

  describe('E: a refund asked for before the deletion is still sent after it', () => {
    it('carries the unsent 14-day refund into the cancel request the sweep works off', async () => {
      await startPro();
      kit.clock.advanceDays(3);
      kit.api.failNext('/v1/refunds', 503);
      await requestRefund(kit.runtime, accountId);
      expect(refundedOf('txn_pro')).toBe(0);
      expect(await db.prisma.subscriptionRefundRequest.findMany()).toMatchObject([
        { status: 'requested' },
      ]);

      await deleteAccount();
      expect(await db.prisma.subscriptionRefundRequest.count()).toBe(0);
      expect(await db.prisma.subscriptionCancelRequest.findMany()).toMatchObject([
        {
          providerSubscriptionId: SUB,
          reason: 'account-deleted',
          status: 'pending',
          refundTransactionIdsJson: JSON.stringify(['txn_pro']),
        },
      ]);

      await sweepCancelRequests();

      expect(refundedOf('txn_pro')).toBe(7900);
      expect(await db.prisma.subscriptionCancelRequest.findMany()).toMatchObject([
        { status: 'done', refundTransactionIdsJson: '[]' },
      ]);
    });
  });
});
