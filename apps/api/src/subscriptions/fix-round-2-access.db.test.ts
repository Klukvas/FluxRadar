// Regression tests for fix round 2 on access and bookkeeping: a late renewal, payments
// that state no period, a past-due add-on, retention and the missed-downgrade alert.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { seedMonitoredSite } from '../test-utils/monitoring-seed.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { monitoringAccess } from './access.ts';
import { refreshSubscriptionNow } from './access-refresh.ts';
import { runDowngradeSweep } from './downgrade-sweep.ts';
import { changePlan } from './plan-change.ts';
import { runReconciliation } from './reconciliation.ts';
import { runRenewalSweep } from './renewal-sweep.ts';
import { runSubscriptionRetention } from './retention.ts';
import {
  SUBSCRIPTION_TEST_START,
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
const SECOND_PERIOD_START = new Date(SUBSCRIPTION_TEST_START.getTime() + 30 * DAY);

describe('subscription fix round 2: access and bookkeeping', () => {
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

  async function startBase(tier: 'Pro' | 'Agency' = 'Pro') {
    const priceCents = tier === 'Agency' ? 24900 : 7900;
    const checkout = await seedOpenCheckout(db.prisma, { accountId, tier, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: SUB,
      transactionId: 'txn_pro',
      tier,
      priceCents,
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: SUB,
      transactionId: 'txn_pro',
      tier,
      amountCents: priceCents,
    });
  }

  const readRow = (id = SUB) =>
    db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: id } });

  async function seedSite() {
    const row = await readRow();
    const profile = await db.prisma.siteProfile.create({
      data: { accountId, name: 'Site', domain: 'https://site.example.com' },
    });
    return seedMonitoredSite(db.prisma, {
      accountId,
      siteProfileId: profile.id,
      subscriptionId: row.id,
    });
  }

  const siteState = async (id: string) => {
    const site = await db.prisma.monitoredSite.findUniqueOrThrow({ where: { id } });
    return [site.status, site.pausedReason];
  };

  describe('B: a slightly late renewal does not pause the sites', () => {
    it('P7: a renewal recorded 30 minutes after the period end never pauses them', async () => {
      await startBase();
      const site = await seedSite();

      kit.clock.advanceDays(30 + 1 / 48);
      await runRenewalSweep(kit.runtime);
      expect(await siteState(site.id)).toEqual(['active', null]);

      kit.clock.advanceDays(1 / 24);
      kit.api.renew(
        SUB,
        'txn_pro_2',
        SECOND_PERIOD_START,
        new Date(SECOND_PERIOD_START.getTime() + 30 * DAY),
      );
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', SUB);
      await runRenewalSweep(kit.runtime);

      expect(await siteState(site.id)).toEqual(['active', null]);
      const row = await readRow();
      expect(row.currentPeriodStart.getTime()).toBe(SECOND_PERIOD_START.getTime());
      expect(monitoringAccess(row, kit.clock.now(), { graceDays: 7 }).state).toBe('active');
    });

    it('pauses them only once the renewal is still missing 48 hours later, and resumes them when it comes', async () => {
      await startBase();
      const site = await seedSite();

      kit.clock.advanceDays(30 + 47 / 24);
      await runRenewalSweep(kit.runtime);
      expect(await siteState(site.id)).toEqual(['active', null]);

      kit.clock.advanceDays(2 / 24);
      await runRenewalSweep(kit.runtime);
      expect(await siteState(site.id)).toEqual(['paused', 'ended']);

      kit.api.renew(
        SUB,
        'txn_pro_2',
        SECOND_PERIOD_START,
        new Date(SECOND_PERIOD_START.getTime() + 30 * DAY),
      );
      await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', SUB);
      expect(await siteState(site.id)).toEqual(['active', null]);
    });

    it('re-reads the subscription from Creem before pausing', async () => {
      await startBase();
      const site = await seedSite();
      kit.clock.advanceDays(33);
      // The renewal happened at Creem and no event ever reached us.
      kit.api.renew(
        SUB,
        'txn_pro_2',
        SECOND_PERIOD_START,
        new Date(SECOND_PERIOD_START.getTime() + 30 * DAY),
      );

      await runRenewalSweep(kit.runtime);

      expect(await siteState(site.id)).toEqual(['active', null]);
      expect((await readRow()).currentPeriodStart.getTime()).toBe(SECOND_PERIOD_START.getTime());
    });
  });

  describe('D: a payment that states no period still covers its period', () => {
    function renewWithoutDates() {
      kit.api.renew(
        SUB,
        'txn_pro_2',
        SECOND_PERIOD_START,
        new Date(SECOND_PERIOD_START.getTime() + 30 * DAY),
      );
      const transaction = kit.api.transactions.find((entry) => entry.id === 'txn_pro_2');
      if (transaction === undefined) throw new Error('renewal transaction missing');
      Object.assign(transaction, { omitPeriodDates: true });
    }

    it('takes the period from the owning subscription when the reconciliation records it', async () => {
      await startBase();
      kit.clock.advanceDays(30.2);
      renewWithoutDates();

      await runReconciliation(kit.runtime);

      const payment = await db.prisma.subscriptionPayment.findUniqueOrThrow({
        where: {
          provider_providerTransactionId: { provider: 'creem', providerTransactionId: 'txn_pro_2' },
        },
      });
      expect(payment.periodStart.getTime()).toBe(SECOND_PERIOD_START.getTime());
      expect(payment.periodEnd.getTime()).toBe(SECOND_PERIOD_START.getTime() + 30 * DAY);
      expect((await readRow()).currentPeriodStart.getTime()).toBe(SECOND_PERIOD_START.getTime());
    });

    it('accepts a renewal paid at the old period end even when no snapshot knows its dates', async () => {
      await startBase();
      kit.clock.advanceDays(30.2);
      renewWithoutDates();
      // Creem names no latest transaction, so nothing can fill the payment's dates in.
      kit.api.detachLastTransaction(SUB);

      await runReconciliation(kit.runtime);

      const payment = await db.prisma.subscriptionPayment.findUniqueOrThrow({
        where: {
          provider_providerTransactionId: { provider: 'creem', providerTransactionId: 'txn_pro_2' },
        },
      });
      expect(payment.periodEnd.getTime()).toBe(payment.periodStart.getTime());
      const row = await readRow();
      expect(row.currentPeriodStart.getTime()).toBe(SECOND_PERIOD_START.getTime());
      expect(monitoringAccess(row, kit.clock.now(), { graceDays: 7 }).state).toBe('active');
    });

    it('fills the dates in later, when a snapshot that knows them is applied', async () => {
      await startBase();
      kit.clock.advanceDays(30.2);
      renewWithoutDates();
      kit.api.detachLastTransaction(SUB);
      await runReconciliation(kit.runtime);

      // Creem now names the transaction as the subscription's latest, with the period.
      kit.api.addTransaction({
        id: 'txn_pro_2',
        subscriptionId: SUB,
        customerId: 'cust_fake',
        amountCents: 7900,
        createdAt: SECOND_PERIOD_START,
        periodStart: SECOND_PERIOD_START,
        periodEnd: new Date(SECOND_PERIOD_START.getTime() + 30 * DAY),
      });
      kit.api.transactions.splice(
        kit.api.transactions.findIndex((entry) => entry.omitPeriodDates === true),
        1,
      );
      await refreshSubscriptionNow(kit.runtime, SUB, 'test');

      const payment = await db.prisma.subscriptionPayment.findUniqueOrThrow({
        where: {
          provider_providerTransactionId: { provider: 'creem', providerTransactionId: 'txn_pro_2' },
        },
      });
      expect(payment.periodEnd.getTime()).toBe(SECOND_PERIOD_START.getTime() + 30 * DAY);
    });
  });

  describe('F: a past-due add-on keeps its units for the grace window only', () => {
    async function startAgencyWithAddon(units: number) {
      await startBase('Agency');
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

    it('drops the units once the grace days have passed since it went past due', async () => {
      await startAgencyWithAddon(3);
      const withUnits = await readRow();
      expect(withUnits.extraSiteUnits).toBe(3);

      kit.clock.advanceDays(10);
      kit.api.setStatus('sub_addon', 'past_due');
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      const duringGrace = await readRow();
      expect(duringGrace).toMatchObject({ extraSiteUnits: 3, addonStatus: 'past_due' });
      expect(duringGrace.addonPastDueSince?.getTime()).toBe(kit.clock.now().getTime());

      kit.clock.advanceDays(6);
      await runRenewalSweep(kit.runtime);
      expect((await readRow()).extraSiteUnits).toBe(3);

      kit.clock.advanceDays(1.1);
      await runRenewalSweep(kit.runtime);
      const afterGrace = await readRow();
      expect(afterGrace.extraSiteUnits).toBe(0);
      expect(afterGrace.siteLimit).toBe(withUnits.siteLimit - 3);
    });

    it('clears a waiting decrease and pauses the extra sites as unpaid, not as a downgrade, and resumes them on payment', async () => {
      await startAgencyWithAddon(3);
      const row = await readRow();
      // Agency allows 10 sites; the add-on lifts the limit to 13. All 13 are running.
      for (let index = 0; index < row.siteLimit; index += 1) {
        const profile = await db.prisma.siteProfile.create({
          data: { accountId, name: `Site ${index}`, domain: `https://s${index}.example.com` },
        });
        await seedMonitoredSite(db.prisma, {
          accountId,
          siteProfileId: profile.id,
          subscriptionId: row.id,
          domain: `https://s${index}.example.com`,
          activatedAt: new Date(kit.clock.now().getTime() + index * 1000),
        });
      }
      // The customer had also asked for one unit fewer at the period end.
      await db.prisma.subscription.update({
        where: { id: row.id },
        data: { pendingExtraSiteUnits: 2 },
      });

      kit.clock.advanceDays(10);
      kit.api.setStatus('sub_addon', 'past_due');
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      kit.clock.advanceDays(8);
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');

      const dropped = await readRow();
      expect(dropped).toMatchObject({ extraSiteUnits: 0, pendingExtraSiteUnits: null });
      const paused = await db.prisma.monitoredSite.findMany({
        where: { accountId, status: 'paused' },
      });
      expect(paused).toHaveLength(3);
      expect(paused.every((site) => site.pausedReason === 'unpaid')).toBe(true);

      kit.api.setStatus('sub_addon', 'active');
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      expect(await db.prisma.monitoredSite.count({ where: { accountId, status: 'active' } })).toBe(
        13,
      );
    });

    it('brings the units back when the add-on is paid again', async () => {
      await startAgencyWithAddon(2);
      kit.clock.advanceDays(10);
      kit.api.setStatus('sub_addon', 'past_due');
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      kit.clock.advanceDays(8);
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      expect((await readRow()).extraSiteUnits).toBe(0);

      kit.api.setStatus('sub_addon', 'active');
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      expect(await readRow()).toMatchObject({ extraSiteUnits: 2, addonPastDueSince: null });
    });
  });

  describe('G: retention of the bookkeeping that outlives an account', () => {
    it('purges a cancel request that never settled after 180 days, with one owner alert', async () => {
      const old = new Date(kit.clock.now().getTime() - 181 * DAY);
      const recent = new Date(kit.clock.now().getTime() - 100 * DAY);
      await db.prisma.subscriptionCancelRequest.createMany({
        data: [
          { providerSubscriptionId: 'sub_stale_1', reason: 'duplicate', createdAt: old },
          { providerSubscriptionId: 'sub_stale_2', reason: 'refunded', createdAt: old },
          { providerSubscriptionId: 'sub_recent', reason: 'duplicate', createdAt: recent },
        ],
      });

      const result = await runSubscriptionRetention(kit.runtime);

      expect(result.purgedRequests).toBe(2);
      expect(
        (await db.prisma.subscriptionCancelRequest.findMany()).map((r) => r.providerSubscriptionId),
      ).toEqual(['sub_recent']);
      expect(kit.alerts.messages).toHaveLength(1);
      expect(kit.alerts.messages[0]?.detail).toContain('sub_stale_1');
      expect(kit.alerts.messages[0]?.detail).toContain('sub_stale_2');

      await runSubscriptionRetention(kit.runtime);
      expect(kit.alerts.messages).toHaveLength(1);
    });

    it('expires the reference tombstones after 30 days', async () => {
      await db.prisma.deletedCheckoutReference.createMany({
        data: [
          {
            referenceHash: 'a'.repeat(64),
            createdAt: new Date(kit.clock.now().getTime() - 31 * DAY),
          },
          {
            referenceHash: 'b'.repeat(64),
            createdAt: new Date(kit.clock.now().getTime() - 29 * DAY),
          },
        ],
      });

      const result = await runSubscriptionRetention(kit.runtime);

      expect(result.purgedTombstones).toBe(1);
      expect(
        (await db.prisma.deletedCheckoutReference.findMany()).map((r) => r.referenceHash),
      ).toEqual(['b'.repeat(64)]);
    });

    it('ignores an expired tombstone when a payment arrives', async () => {
      const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      const { hashCheckoutReference } = await import('./deletion-tombstones.ts');
      await db.prisma.subscriptionCheckout.deleteMany({ where: { reference: checkout.reference } });
      await db.prisma.deletedCheckoutReference.create({
        data: {
          referenceHash: hashCheckoutReference(checkout.reference),
          createdAt: new Date(kit.clock.now().getTime() - 40 * DAY),
        },
      });
      creemPaidSubscription(kit, checkout.reference, {
        subscriptionId: 'sub_x',
        transactionId: 'txn_x',
      });
      await deliverCheckoutCompleted(kit, db.prisma, {
        reference: checkout.reference,
        subscriptionId: 'sub_x',
        transactionId: 'txn_x',
      });
      expect(kit.api.statusOf('sub_x')).toBe('active');
    });
  });

  describe('I: the missed-downgrade alert states only what is known', () => {
    it('says the renewal "may have been" charged when no renewal payment is on record', async () => {
      await startBase();
      await changePlan(kit.runtime, accountId, { tier: 'Monitor' });
      kit.clock.advanceDays(30 + 2 / 24);

      await runDowngradeSweep(kit.runtime);

      const detail = kit.alerts.messages.map((message) => message.detail).join(' ');
      expect(detail).toContain('may have been charged');
      expect(detail).not.toContain('so the renewal was charged');
    });

    it('says it was charged once a renewal payment is recorded', async () => {
      await startBase();
      await changePlan(kit.runtime, accountId, { tier: 'Monitor' });
      kit.clock.advanceDays(30.1);
      kit.api.renew(
        SUB,
        'txn_pro_2',
        SECOND_PERIOD_START,
        new Date(SECOND_PERIOD_START.getTime() + 30 * DAY),
      );
      await refreshSubscriptionNow(kit.runtime, SUB, 'test');

      await runDowngradeSweep(kit.runtime);

      const detail = kit.alerts.messages.map((message) => message.detail).join(' ');
      expect(detail).toContain('so the renewal was charged at the old plan');
    });
  });
});
