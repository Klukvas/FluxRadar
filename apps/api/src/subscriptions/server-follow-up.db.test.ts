// Package 2d (D-C33, D-C32): the cancel of a past-due subscription, the refusals of the
// extra-site add-on that would charge for sites that end or for a count Creem does not
// hold, and the 72 h floor of the add-on decrease. Runs against the stateful fake Creem.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CreemApiError } from '../billing/creem/client.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { changeExtraSites } from './addon.ts';
import { scheduleCancellation } from './cancel.ts';
import { runDowngradeSweep } from './downgrade-sweep.ts';
import { refreshSubscriptionNow } from './access-refresh.ts';
import { buildSubscriptionView } from './subscription-view.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  seedTestAccount,
  testProductId,
  type SubscriptionTestKit,
} from './test-support.ts';

const BASE = 'sub_agency';
const ADDON = 'sub_addon';
const DAY = 86_400_000;

describe('subscription server follow-up (package 2d)', () => {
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

  const readBase = () =>
    db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: BASE } });

  async function startAgency() {
    const checkout = await seedOpenCheckout(db.prisma, {
      accountId,
      tier: 'Agency',
      now: kit.clock.now(),
    });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: BASE,
      transactionId: 'txn_base',
      tier: 'Agency',
      priceCents: 24900,
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: BASE,
      transactionId: 'txn_base',
      tier: 'Agency',
      amountCents: 24900,
    });
  }

  async function buyAddon(units: number) {
    const checkout = await seedOpenCheckout(db.prisma, {
      accountId,
      kind: 'extra-sites',
      units,
      now: kit.clock.now(),
    });
    const start = kit.clock.now();
    kit.api.addSubscription(
      {
        subscriptionId: ADDON,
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
      subscriptionId: ADDON,
      transactionId: 'txn_addon',
      tier: 'extra-sites',
    });
  }

  const cancelCalls = () =>
    kit.api.callsTo(`/v1/subscriptions/${BASE}/cancel`).map((call) => call.body?.['mode']);

  describe('D-C33: cancelling a past-due subscription', () => {
    async function pastDueAfter(days: number) {
      await startAgency();
      kit.clock.advanceDays(days);
      kit.api.setStatus(BASE, 'past_due');
      await refreshSubscriptionNow(kit.runtime, BASE, 'test');
      expect((await readBase()).status).toBe('past_due');
    }

    it('cancels at once when the paid period has already ended, and ends the row the way the webhook read does', async () => {
      await startAgency();
      await buyAddon(2);
      kit.clock.advanceDays(33);
      kit.api.setStatus(BASE, 'past_due');
      await refreshSubscriptionNow(kit.runtime, BASE, 'test');
      const before = await readBase();
      expect(before.status).toBe('past_due');

      await scheduleCancellation(kit.runtime, accountId);

      expect(cancelCalls()).toEqual(['immediate']);
      expect(kit.api.statusOf(BASE)).toBe('canceled');
      const ended = await readBase();
      expect(ended).toMatchObject({
        status: 'canceled',
        accountActiveKey: null,
        pendingTier: null,
        extraSiteUnits: 0,
        addonStatus: 'canceled',
      });
      // The paid period is the last paid one (D-C28), never stretched by the cancel.
      expect(ended.currentPeriodEnd.toISOString()).toBe(before.currentPeriodEnd.toISOString());
      expect(ended.canceledAt).not.toBeNull();
      // The add-on follows the base plan out at Creem, without a call of this request's own.
      expect(kit.api.statusOf(ADDON)).toBe('canceled');

      // What a later read of the same subscription produces changes nothing.
      const snapshotBefore = ended.snapshotUpdatedAt;
      await refreshSubscriptionNow(kit.runtime, BASE, 'webhook-reread');
      const reread = await readBase();
      expect(reread).toMatchObject({ status: 'canceled', accountActiveKey: null });
      expect(reread.snapshotUpdatedAt).toEqual(snapshotBefore);
    });

    it('reads Creem first: a retry that already paid a new period is not ended with no refund', async () => {
      await pastDueAfter(33);
      // Creem's retry succeeded: a new paid period, active again. Its webhook is not applied yet.
      const start = kit.clock.now();
      kit.api.renew(BASE, 'txn_retry', start, new Date(start.getTime() + 30 * DAY));
      kit.api.setStatus(BASE, 'active');
      expect((await readBase()).status).toBe('past_due');

      await scheduleCancellation(kit.runtime, accountId);

      expect(cancelCalls()).toEqual(['scheduled']);
      expect(kit.api.statusOf(BASE)).toBe('scheduled_cancel');
      const row = await readBase();
      expect(row.status).toBe('scheduled_cancel');
      expect(row.accountActiveKey).not.toBeNull();
      expect(row.currentPeriodEnd.getTime()).toBe(start.getTime() + 30 * DAY);
    });

    it('keeps the scheduled cancel while the past-due subscription is still inside its paid period', async () => {
      await pastDueAfter(5);

      await scheduleCancellation(kit.runtime, accountId);

      expect(cancelCalls()).toEqual(['scheduled']);
      expect(await readBase()).toMatchObject({ status: 'scheduled_cancel' });
    });

    it('still schedules the cancel of an active subscription', async () => {
      await startAgency();
      kit.clock.advanceDays(40);
      await scheduleCancellation(kit.runtime, accountId);
      expect(cancelCalls()).toEqual(['scheduled']);
    });

    it('is safe to ask again after a call whose answer was lost: Creem already ended it', async () => {
      await pastDueAfter(33);
      // The first request reached Creem but never applied the result locally.
      await kit.runtime.client.cancel(BASE, 'immediate');
      expect((await readBase()).status).toBe('past_due');

      // Creem now refuses a second cancel of an ended subscription.
      const refusing = {
        ...kit.runtime,
        client: {
          ...kit.runtime.client,
          cancel: async () => {
            throw new CreemApiError(400, 'subscription already canceled');
          },
        },
      };
      await scheduleCancellation(refusing, accountId);

      expect(await readBase()).toMatchObject({ status: 'canceled', accountActiveKey: null });
    });

    it('does not hide a refusal while Creem still shows the subscription live', async () => {
      await pastDueAfter(33);
      const refusing = {
        ...kit.runtime,
        client: {
          ...kit.runtime.client,
          cancel: async () => {
            throw new CreemApiError(400, 'cannot cancel');
          },
        },
      };
      await expect(scheduleCancellation(refusing, accountId)).rejects.toBeInstanceOf(CreemApiError);
      expect((await readBase()).status).toBe('past_due');
    });
  });

  describe('D-C33: extra sites that are ending', () => {
    it('refuses a unit change once the add-on is scheduled to cancel, and sends nothing', async () => {
      await startAgency();
      await buyAddon(2);
      expect(await changeExtraSites(kit.runtime, accountId, 0)).toBe('ending');
      const callsBefore = kit.api.callsTo(`/v1/subscriptions/${ADDON}`).length;

      for (const units of [1, 2, 5]) {
        await expect(changeExtraSites(kit.runtime, accountId, units)).rejects.toMatchObject({
          status: 409,
          code: 'ADDON_ENDING',
        });
      }
      expect(kit.api.callsTo(`/v1/subscriptions/${ADDON}`)).toHaveLength(callsBefore);
      expect(await readBase()).toMatchObject({ extraSiteUnits: 2, pendingExtraSiteUnits: 0 });
    });

    it('asking for zero again while it ends is not an error and sends nothing', async () => {
      await startAgency();
      await buyAddon(2);
      await changeExtraSites(kit.runtime, accountId, 0);
      const callsBefore = kit.api.callsTo(`/v1/subscriptions/${ADDON}`).length;
      expect(await changeExtraSites(kit.runtime, accountId, 0)).toBe('ending');
      expect(kit.api.callsTo(`/v1/subscriptions/${ADDON}`)).toHaveLength(callsBefore);
    });

    it('refuses a unit change while the number is being taken to zero', async () => {
      await startAgency();
      await buyAddon(2);
      await db.prisma.subscription.update({
        where: { providerSubscriptionId: BASE },
        data: { pendingExtraSiteUnits: 0 },
      });
      await expect(changeExtraSites(kit.runtime, accountId, 4)).rejects.toMatchObject({
        status: 409,
        code: 'ADDON_ENDING',
      });
      expect(
        kit.api.callsTo(`/v1/subscriptions/${ADDON}`).filter((c) => c.body?.['items']),
      ).toEqual([]);
    });
  });

  describe('D-C33: a raise while a sent decrease waits', () => {
    async function sendDecreaseOf(from: number, to: number) {
      await startAgency();
      await buyAddon(from);
      expect(await changeExtraSites(kit.runtime, accountId, to)).toBe('decrease-scheduled');
      kit.clock.advanceDays(28); // inside the 72 hours before the add-on period ends
      expect((await runDowngradeSweep(kit.runtime)).addonDecreasesSent).toBe(1);
      expect(await readBase()).toMatchObject({ extraSiteUnits: from, pendingExtraSiteUnits: to });
    }

    it('refuses the raise, so the amount the customer confirms is the amount charged', async () => {
      await sendDecreaseOf(4, 2);
      const unitCalls = () =>
        kit.api.callsTo(`/v1/subscriptions/${ADDON}`).filter((call) => call.body?.['items']);
      const before = unitCalls().length;

      await expect(changeExtraSites(kit.runtime, accountId, 6)).rejects.toMatchObject({
        status: 409,
        code: 'ADDON_CHANGE_PENDING',
      });

      expect(unitCalls()).toHaveLength(before);
      expect(await readBase()).toMatchObject({ extraSiteUnits: 4, pendingExtraSiteUnits: 2 });
    });

    it('still raises when the decrease is only stored and Creem holds the full count', async () => {
      await startAgency();
      await buyAddon(3);
      await changeExtraSites(kit.runtime, accountId, 1);
      expect(await changeExtraSites(kit.runtime, accountId, 5)).toBe('added');
      expect(await readBase()).toMatchObject({ extraSiteUnits: 5, pendingExtraSiteUnits: null });
    });
  });

  describe('D-C33: a set-back while a decrease is only stored', () => {
    it('to the current count drops the stored decrease instead of saving the same number', async () => {
      await startAgency();
      await buyAddon(5);
      expect(await changeExtraSites(kit.runtime, accountId, 3)).toBe('decrease-scheduled');
      expect(await readBase()).toMatchObject({ extraSiteUnits: 5, pendingExtraSiteUnits: 3 });

      expect(await changeExtraSites(kit.runtime, accountId, 5)).toBe('unchanged');

      expect(await readBase()).toMatchObject({ extraSiteUnits: 5, pendingExtraSiteUnits: null });
      expect(
        kit.api.callsTo(`/v1/subscriptions/${ADDON}`).filter((call) => call.body?.['items']),
      ).toEqual([]);
    });
  });

  describe('D-C33: a sent decrease holds the paid units to the period end', () => {
    async function sendDecreaseOf(from: number, to: number) {
      await startAgency();
      await buyAddon(from);
      expect(await changeExtraSites(kit.runtime, accountId, to)).toBe('decrease-scheduled');
      kit.clock.advanceDays(28);
      expect((await runDowngradeSweep(kit.runtime)).addonDecreasesSent).toBe(1);
    }
    const unitCalls = () =>
      kit.api.callsTo(`/v1/subscriptions/${ADDON}`).filter((call) => call.body?.['items']);

    it('keeps the paid count when none is asked for after a decrease 5 to 2 was sent', async () => {
      await sendDecreaseOf(5, 2);

      expect(await changeExtraSites(kit.runtime, accountId, 0)).toBe('ending');

      // Creem holds 2 and the add-on ends at its period end; the paid 5 stay until then.
      expect(await readBase()).toMatchObject({
        extraSiteUnits: 5,
        pendingExtraSiteUnits: 0,
        siteLimit: 15,
        addonStatus: 'scheduled_cancel',
      });
      await refreshSubscriptionNow(kit.runtime, ADDON, 'test');
      expect(await readBase()).toMatchObject({ extraSiteUnits: 5, siteLimit: 15 });

      kit.clock.advanceDays(3);
      kit.api.setStatus(ADDON, 'canceled');
      await refreshSubscriptionNow(kit.runtime, ADDON, 'test');
      expect(await readBase()).toMatchObject({ extraSiteUnits: 0, addonStatus: 'canceled' });
    });

    it.each([1, 3, 4, 5])(
      'refuses a change to %i while Creem holds fewer units, and pauses nothing early',
      async (units) => {
        await sendDecreaseOf(5, 2);
        const before = unitCalls().length;

        await expect(changeExtraSites(kit.runtime, accountId, units)).rejects.toMatchObject({
          status: 409,
          code: 'ADDON_CHANGE_PENDING',
        });

        expect(unitCalls()).toHaveLength(before);
        expect(await readBase()).toMatchObject({
          extraSiteUnits: 5,
          pendingExtraSiteUnits: 2,
          siteLimit: 15,
        });
      },
    );

    it('does not let a raise made during the sweep be overwritten by the stale decrease', async () => {
      await startAgency();
      await buyAddon(3);
      await changeExtraSites(kit.runtime, accountId, 1);
      kit.clock.advanceDays(28);
      let raced = false;
      const racing = {
        ...kit.runtime,
        client: {
          ...kit.runtime.client,
          getSubscription: async (id: string) => {
            const snapshot = await kit.runtime.client.getSubscription(id);
            if (id === ADDON && !raced) {
              raced = true;
              // The customer raises to 5 after the sweep loaded its row and read Creem.
              expect(await changeExtraSites(kit.runtime, accountId, 5)).toBe('added');
            }
            return snapshot;
          },
        },
      };

      expect((await runDowngradeSweep(racing)).addonDecreasesSent).toBe(0);

      expect(
        unitCalls().map((call) => (call.body?.['items'] as Array<{ units: number }>)[0]?.units),
      ).toEqual([5]);
      expect(await readBase()).toMatchObject({ extraSiteUnits: 5, pendingExtraSiteUnits: null });
    });
  });

  describe('D-C33: removing an add-on that is past due', () => {
    async function addonPastDueAfter(days: number) {
      await startAgency();
      await buyAddon(2);
      kit.clock.advanceDays(days);
      kit.api.setStatus(ADDON, 'past_due');
      await refreshSubscriptionNow(kit.runtime, ADDON, 'test');
      expect((await readBase()).addonStatus).toBe('past_due');
    }
    const addonCancelModes = () =>
      kit.api.callsTo(`/v1/subscriptions/${ADDON}/cancel`).map((call) => call.body?.['mode']);

    it('cancels at once when its own paid period has ended', async () => {
      await addonPastDueAfter(31);

      expect(await changeExtraSites(kit.runtime, accountId, 0)).toBe('ending');

      expect(addonCancelModes()).toEqual(['immediate']);
      expect(kit.api.statusOf(ADDON)).toBe('canceled');
      expect(await readBase()).toMatchObject({
        extraSiteUnits: 0,
        pendingExtraSiteUnits: null,
        addonStatus: 'canceled',
      });
    });

    it('cancels at once when Creem moved the period end forward on the failed renewal', async () => {
      await startAgency();
      await buyAddon(2);
      kit.clock.advanceDays(31);
      // Creem rolled the dates on without a payment: the stated end is a month ahead, unpaid.
      const start = kit.clock.now();
      kit.api.renew(ADDON, 'txn_unpaid_period', start, new Date(start.getTime() + 30 * DAY));
      kit.api.pointLastTransactionAt(ADDON, 'txn_addon');
      kit.api.setStatus(ADDON, 'past_due');
      await refreshSubscriptionNow(kit.runtime, ADDON, 'test');
      const stored = await readBase();
      expect(stored.addonStatus).toBe('past_due');
      expect(stored.addonCurrentPeriodEnd?.getTime()).toBeGreaterThan(kit.clock.now().getTime());

      expect(await changeExtraSites(kit.runtime, accountId, 0)).toBe('ending');

      expect(addonCancelModes()).toEqual(['immediate']);
      expect(await readBase()).toMatchObject({ extraSiteUnits: 0, addonStatus: 'canceled' });
    });

    it('keeps the scheduled cancel inside the paid period', async () => {
      await addonPastDueAfter(20);

      expect(await changeExtraSites(kit.runtime, accountId, 0)).toBe('ending');

      expect(addonCancelModes()).toEqual(['scheduled']);
    });

    const viewedLapsed = async () =>
      (await buildSubscriptionView(db.prisma, accountId, kit.clock.now(), 7)).subscription
        ?.addonLapsed;

    it('keeps the scheduled cancel when no add-on payment is recorded (D-C33)', async () => {
      await addonPastDueAfter(31);
      // The refresh before a removal would record the payment again from Creem's snapshot.
      kit.api.detachLastTransaction(ADDON);
      await db.prisma.subscriptionPayment.deleteMany({ where: { kind: 'addon' } });

      expect(await viewedLapsed()).toBe(false);
      expect(await changeExtraSites(kit.runtime, accountId, 0)).toBe('ending');

      expect(addonCancelModes()).toEqual(['scheduled']);
      expect(await readBase()).toMatchObject({ extraSiteUnits: 2, pendingExtraSiteUnits: 0 });
    });

    it('keeps the scheduled cancel when the latest add-on payment has no known period', async () => {
      await addonPastDueAfter(31);
      const paid = await db.prisma.subscriptionPayment.findFirstOrThrow({
        where: { kind: 'addon' },
      });
      // A newer payment recorded without its dates (zero length) on top of the expired one.
      await db.prisma.subscriptionPayment.create({
        data: {
          subscriptionId: paid.subscriptionId,
          provider: paid.provider,
          providerTransactionId: 'txn_addon_placeholder',
          kind: 'addon',
          amountCents: paid.amountCents,
          currency: paid.currency,
          periodStart: kit.clock.now(),
          periodEnd: kit.clock.now(),
          paidAt: kit.clock.now(),
        },
      });

      expect(await viewedLapsed()).toBe(false);
      expect(await changeExtraSites(kit.runtime, accountId, 0)).toBe('ending');

      expect(addonCancelModes()).toEqual(['scheduled']);
    });

    it('ignores an older placeholder when the latest payment states its period', async () => {
      await addonPastDueAfter(31);
      const paid = await db.prisma.subscriptionPayment.findFirstOrThrow({
        where: { kind: 'addon' },
      });
      await db.prisma.subscriptionPayment.create({
        data: {
          subscriptionId: paid.subscriptionId,
          provider: paid.provider,
          providerTransactionId: 'txn_addon_old_placeholder',
          kind: 'addon',
          amountCents: paid.amountCents,
          currency: paid.currency,
          periodStart: new Date(paid.periodStart.getTime() - 40 * DAY),
          periodEnd: new Date(paid.periodStart.getTime() - 40 * DAY),
          paidAt: new Date(paid.paidAt.getTime() - 40 * DAY),
        },
      });

      expect(await viewedLapsed()).toBe(true);
      expect(await changeExtraSites(kit.runtime, accountId, 0)).toBe('ending');

      expect(addonCancelModes()).toEqual(['immediate']);
    });

    it('states in the view whether the overdue add-on has no paid time left', async () => {
      await addonPastDueAfter(20);
      expect(await viewedLapsed()).toBe(false);
      kit.clock.advanceDays(11);
      expect(await viewedLapsed()).toBe(true);
    });

    it('reads Creem first: a retry that already paid the add-on is not ended', async () => {
      await addonPastDueAfter(31);
      const start = kit.clock.now();
      kit.api.renew(ADDON, 'txn_addon_retry', start, new Date(start.getTime() + 30 * DAY));
      kit.api.setStatus(ADDON, 'active');
      expect((await readBase()).addonStatus).toBe('past_due');

      expect(await changeExtraSites(kit.runtime, accountId, 0)).toBe('ending');

      expect(addonCancelModes()).toEqual(['scheduled']);
      expect(await readBase()).toMatchObject({ extraSiteUnits: 2, pendingExtraSiteUnits: 0 });
    });
  });

  describe('D-C32: the add-on decrease keeps the 72 h floor', () => {
    it('is sent from 72 hours before the add-on period ends, not only in the last day', async () => {
      await startAgency();
      await buyAddon(3);
      await changeExtraSites(kit.runtime, accountId, 1);

      kit.clock.advanceDays(26.5); // 3.5 days left: before the floor
      expect((await runDowngradeSweep(kit.runtime)).addonDecreasesSent).toBe(0);
      kit.clock.advanceDays(0.75); // 2.75 days left: inside it
      expect((await runDowngradeSweep(kit.runtime)).addonDecreasesSent).toBe(1);
    });

    it('a configured lead below 72 hours cannot lower the floor', async () => {
      const shortLead = createSubscriptionTestKit(db.prisma, {
        env: { MONITORING_DOWNGRADE_LEAD_HOURS: '24' },
      });
      kit = shortLead;
      await startAgency();
      await buyAddon(3);
      await changeExtraSites(kit.runtime, accountId, 1);
      kit.clock.advanceDays(27.5); // 2.5 days left
      expect((await runDowngradeSweep(kit.runtime)).addonDecreasesSent).toBe(1);
    });

    it('defaults the lead to 72 hours', () => {
      expect(kit.runtime.config.downgradeLeadHours).toBe(72);
    });
  });

  describe('the subscription view names the add-on period end', () => {
    it('returns it for an add-on and null without one', async () => {
      await startAgency();
      const without = await buildSubscriptionView(db.prisma, accountId, kit.clock.now(), 7);
      expect(without.subscription?.addonCurrentPeriodEnd).toBeNull();

      await buyAddon(2);
      const withAddon = await buildSubscriptionView(db.prisma, accountId, kit.clock.now(), 7);
      const stored = await readBase();
      expect(stored.addonCurrentPeriodEnd).not.toBeNull();
      expect(withAddon.subscription?.addonCurrentPeriodEnd).toBe(
        stored.addonCurrentPeriodEnd?.toISOString(),
      );
    });
  });
});
