// Regression tests for fix round 3: a delayed payment of a deleted account's checkout,
// an unknown subscription reported once, refusals that are not final, and payments that
// state no period.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CreemApiError } from '../billing/creem/client.ts';
import { deleteAccountData } from '../data-retention.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { cancelSubscriptionsBeforeDeletion } from './account-deletion-guard.ts';
import { refreshSubscriptionNow } from './access-refresh.ts';
import { fetchAndApply } from './apply-snapshot.ts';
import { isFinalRefusal, runCancelRequests } from './cancel-requests.ts';
import { hashCheckoutReference } from './deletion-tombstones.ts';
import { runReconciliation } from './reconciliation.ts';
import { runSubscriptionRetention } from './retention.ts';
import { runSubscriptionEffects } from './subscription-effects.ts';
import {
  SUBSCRIPTION_TEST_START,
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  seedTestAccount,
  testProductId,
  type SubscriptionTestKit,
} from './test-support.ts';

const DAY = 86_400_000;
const SUB = 'sub_pro';
const UNKNOWN_SUBJECT = 'Subscription with an unknown checkout reference';
const SECOND_PERIOD_START = new Date(SUBSCRIPTION_TEST_START.getTime() + 30 * DAY);
const THIRD_PERIOD_START = new Date(SUBSCRIPTION_TEST_START.getTime() + 60 * DAY);

describe('subscription fix round 3', () => {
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

  const refundedOf = (transactionId: string) =>
    kit.api.transactions.find((entry) => entry.id === transactionId)?.refundedCents ?? 0;

  async function startPro() {
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: SUB,
      transactionId: 'txn_pro',
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: SUB,
      transactionId: 'txn_pro',
    });
  }

  const paymentOf = (transactionId: string) =>
    db.prisma.subscriptionPayment.findUniqueOrThrow({
      where: {
        provider_providerTransactionId: { provider: 'creem', providerTransactionId: transactionId },
      },
    });

  describe('1: a reference of a deleted account is cancelled and refunded whatever the payment time', () => {
    it('P10: paid before the deletion, event delayed past the checkout expiry and the deletion', async () => {
      const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      creemPaidSubscription(kit, checkout.reference, {
        subscriptionId: 'sub_lost',
        transactionId: 'txn_lost',
      });
      // The event is delayed; the checkout expires; the customer deletes the account.
      kit.clock.advanceDays(1.2);
      await cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId, kit.clock.now());
      await deleteAccountData(db.prisma, accountId, null);
      // The tombstone is stamped with the wall clock; real deployments share one clock.
      await db.prisma.deletedCheckoutReference.updateMany({ data: { createdAt: kit.clock.now() } });

      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: checkout.reference,
        subscriptionId: 'sub_lost',
        transactionId: 'txn_lost',
      });
      await runReconciliation(kit.runtime);

      expect(kit.api.statusOf('sub_lost')).toBe('canceled');
      expect(refundedOf('txn_lost')).toBe(7900);
      expect(kit.alerts.messages).toHaveLength(1);
      expect(kit.alerts.messages[0]?.subject).toBe('Payment for a deleted account');
      expect(kit.alerts.messages[0]?.detail).toContain('was deleted at');
      expect(await db.prisma.subscriptionCancelRequest.findMany()).toMatchObject([
        { providerSubscriptionId: 'sub_lost', reason: 'orphan-checkout', status: 'done' },
      ]);
    });
  });

  describe('1b: a finished checkout leaves no reference tombstone', () => {
    async function startAgency() {
      const checkout = await seedOpenCheckout(db.prisma, {
        accountId,
        tier: 'Agency',
        now: kit.clock.now(),
      });
      creemPaidSubscription(kit, checkout.reference, {
        subscriptionId: 'sub_agency',
        transactionId: 'txn_base',
        tier: 'Agency',
        priceCents: 24900,
      });
      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: checkout.reference,
        subscriptionId: 'sub_agency',
        transactionId: 'txn_base',
        tier: 'Agency',
        amountCents: 24900,
      });
    }

    async function addAddon(subscriptionId: string, transactionId: string) {
      const checkout = await seedOpenCheckout(db.prisma, {
        accountId,
        kind: 'extra-sites',
        units: 2,
        now: kit.clock.now(),
      });
      const start = kit.clock.now();
      kit.api.addSubscription(
        {
          subscriptionId,
          customerId: 'cust_fake',
          productId: testProductId('extra-sites', 'month'),
          periodStart: start,
          periodEnd: new Date(start.getTime() + 30 * DAY),
          priceCents: 3000,
          units: 2,
          reference: checkout.reference,
          updatedAt: start,
        },
        { transactionId, amountCents: 3000 },
      );
      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: checkout.reference,
        subscriptionId,
        transactionId,
        tier: 'extra-sites',
      });
    }

    it('P11: a late event about an earlier, used add-on is reported, not refunded, after the deletion', async () => {
      await startAgency();
      await addAddon('sub_addon_a', 'txn_addon_a');
      // Add-on A is used for a few days and then ended; add-on B takes its place on the row.
      kit.clock.advanceDays(3);
      kit.api.setStatus('sub_addon_a', 'canceled', kit.clock.now());
      await refreshSubscriptionNow(kit.runtime, 'sub_addon_a', 'test');
      kit.clock.advanceDays(1);
      await addAddon('sub_addon_b', 'txn_addon_b');
      kit.clock.advanceDays(1);
      await cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId, kit.clock.now());
      await deleteAccountData(db.prisma, accountId, null);
      await db.prisma.deletedCheckoutReference.updateMany({ data: { createdAt: kit.clock.now() } });
      kit.clock.advanceDays(0.1);

      // A resent event about the old add-on.
      const outcome = await fetchAndApply(kit.runtime, 'sub_addon_a', 'webhook');
      if (outcome !== null) await runSubscriptionEffects(kit.runtime, outcome.effects);
      await runCancelRequests(kit.runtime, runSubscriptionEffects);

      expect(refundedOf('txn_addon_a')).toBe(0);
      expect(kit.api.callsTo('refund').map((call) => call.body)).not.toContainEqual(
        expect.objectContaining({ transaction_id: 'txn_addon_a' }),
      );
      expect(kit.alerts.messages.map((message) => message.subject)).toContain(UNKNOWN_SUBJECT);
    });

    it('keeps a tombstone only for the checkouts that never finished', async () => {
      await startAgency();
      const unfinished = await seedOpenCheckout(db.prisma, {
        accountId,
        kind: 'extra-sites',
        units: 1,
        now: kit.clock.now(),
      });
      // Deletion waits for an unexpired checkout; this one has run out.
      kit.clock.advanceDays(1.2);
      await cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId, kit.clock.now());
      await deleteAccountData(db.prisma, accountId, null);

      const kept = await db.prisma.deletedCheckoutReference.findMany();
      expect(kept.map((row) => row.referenceHash)).toEqual([
        hashCheckoutReference(unfinished.reference),
      ]);
    });
  });

  describe('2: an unknown subscription is reported once', () => {
    function addStranger() {
      const start = kit.clock.now();
      kit.api.addSubscription(
        {
          subscriptionId: 'sub_stranger',
          customerId: 'cust_stranger',
          productId: testProductId('Pro', 'month'),
          periodStart: start,
          periodEnd: new Date(start.getTime() + 30 * DAY),
          priceCents: 7900,
          reference: 'never-issued-reference',
          updatedAt: start,
        },
        { transactionId: 'txn_stranger', amountCents: 7900 },
      );
    }

    it('two deliveries and two reconciliation passes give one alert, no cancel, no refund', async () => {
      await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      addStranger();
      for (let delivery = 0; delivery < 2; delivery += 1) {
        await deliverCheckoutCompleted(kit, db.prisma, {
          reference: 'never-issued-reference',
          subscriptionId: 'sub_stranger',
          transactionId: 'txn_stranger',
          eventId: `evt_stranger_${delivery}`,
        });
      }
      await runReconciliation(kit.runtime);
      await runReconciliation(kit.runtime);

      expect(
        kit.alerts.messages.filter((message) => message.subject === UNKNOWN_SUBJECT),
      ).toHaveLength(1);
      expect(kit.api.statusOf('sub_stranger')).toBe('active');
      expect(kit.api.callsTo('/cancel')).toHaveLength(0);
      expect(refundedOf('txn_stranger')).toBe(0);
      expect(await db.prisma.subscriptionCancelRequest.findMany()).toMatchObject([
        { providerSubscriptionId: 'sub_stranger', reason: 'unknown-reference', status: 'ignored' },
      ]);
    });

    it('the memory is never worked off as a cancellation, and is purged with the tombstones', async () => {
      addStranger();
      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: 'never-issued-reference',
        subscriptionId: 'sub_stranger',
        transactionId: 'txn_stranger',
      });
      await runCancelRequests(kit.runtime, runSubscriptionEffects);
      expect(kit.api.callsTo('/cancel')).toHaveLength(0);

      kit.clock.advanceDays(29);
      await runSubscriptionRetention(kit.runtime);
      expect(await db.prisma.subscriptionCancelRequest.count()).toBe(1);
      kit.clock.advanceDays(2);
      await runSubscriptionRetention(kit.runtime);
      expect(await db.prisma.subscriptionCancelRequest.count()).toBe(0);
    });
  });

  describe('3: only a final refusal means "nothing left to do"', () => {
    it('401 and 403 are not final; other 4xx are, except 429', () => {
      const refusal = (status: number) => new CreemApiError(status, 'x');
      expect(isFinalRefusal(refusal(401))).toBe(false);
      expect(isFinalRefusal(refusal(403))).toBe(false);
      expect(isFinalRefusal(refusal(429))).toBe(false);
      expect(isFinalRefusal(refusal(503))).toBe(false);
      expect(isFinalRefusal(refusal(404))).toBe(true);
      expect(isFinalRefusal(refusal(400))).toBe(true);
    });

    it('a deletion whose cancel is refused with 403 aborts instead of marking it cancelled', async () => {
      await startPro();
      kit.api.failNext(`/v1/subscriptions?subscription_id=${SUB}`, 404);
      kit.api.failNext(`/v1/subscriptions/${SUB}/cancel`, 403);

      await expect(
        cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId),
      ).rejects.toBeInstanceOf(CreemApiError);

      expect(
        (await db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: SUB } }))
          .status,
      ).toBe('active');
    });
  });

  describe('4: a snapshot period belongs to a payment only when it was paid for that period', () => {
    /** Period 2 was paid without dates; Creem has since rolled on to period 3 and still names that payment. */
    function rollPeriodForwardPastDatelessPayment() {
      kit.api.renew(
        SUB,
        'txn_pro_2',
        SECOND_PERIOD_START,
        new Date(SECOND_PERIOD_START.getTime() + 30 * DAY),
      );
      const second = kit.api.transactions.find((entry) => entry.id === 'txn_pro_2');
      if (second === undefined) throw new Error('renewal transaction missing');
      Object.assign(second, { omitPeriodDates: true });
      kit.api.renew(
        SUB,
        'txn_pro_3',
        THIRD_PERIOD_START,
        new Date(THIRD_PERIOD_START.getTime() + 30 * DAY),
      );
      kit.api.pointLastTransactionAt(SUB, 'txn_pro_2');
    }

    it('reconciliation does not give the old payment the new period', async () => {
      await startPro();
      kit.clock.advanceDays(60.2);
      rollPeriodForwardPastDatelessPayment();

      await runReconciliation(kit.runtime);

      const payment = await paymentOf('txn_pro_2');
      expect(payment.periodStart.getTime()).toBe(SECOND_PERIOD_START.getTime());
      expect(payment.periodEnd.getTime()).toBe(payment.periodStart.getTime());
    });

    it('a later snapshot does not fill the old payment with the new period either', async () => {
      await startPro();
      kit.clock.advanceDays(60.2);
      rollPeriodForwardPastDatelessPayment();
      kit.api.detachLastTransaction(SUB);
      await runReconciliation(kit.runtime);
      expect((await paymentOf('txn_pro_2')).periodEnd.getTime()).toBe(
        SECOND_PERIOD_START.getTime(),
      );

      kit.api.pointLastTransactionAt(SUB, 'txn_pro_2');
      await refreshSubscriptionNow(kit.runtime, SUB, 'test');

      const payment = await paymentOf('txn_pro_2');
      expect(payment.periodEnd.getTime()).toBe(payment.periodStart.getTime());
    });
  });

  describe('5: a charge that states no period is a renewal only at the end of the period', () => {
    function addDatelessCharge(transactionId: string, createdAt: Date) {
      kit.api.addTransaction({
        id: transactionId,
        subscriptionId: SUB,
        customerId: 'cust_fake',
        amountCents: 1000,
        createdAt,
        periodStart: createdAt,
        periodEnd: createdAt,
        omitPeriodDates: true,
      });
      // No snapshot may fill its dates in.
      kit.api.detachLastTransaction(SUB);
    }

    it('mid-period it is a proration', async () => {
      await startPro();
      kit.clock.advanceDays(10);
      addDatelessCharge('txn_mid', kit.clock.now());

      await runReconciliation(kit.runtime);

      expect((await paymentOf('txn_mid')).kind).toBe('proration');
    });

    it('at the period end (an hour early at most) it is a renewal', async () => {
      await startPro();
      kit.clock.advanceDays(30.01);
      addDatelessCharge('txn_end', kit.clock.now());

      await runReconciliation(kit.runtime);

      expect((await paymentOf('txn_end')).kind).toBe('renewal');
    });
  });
});
