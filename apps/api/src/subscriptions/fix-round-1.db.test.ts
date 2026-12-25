// Regression tests for the second half of the fix round: add-on and plan-change edge cases,
// reminders, sweeps, deletion of unreadable subscriptions and the monitoring-off warning.

import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CreemApiError } from '../billing/creem/client.ts';
import { logSubscriptionsWhileMonitoringOff } from '../integrations/diagnostics.ts';
import { monitoringRuntimePlan } from '../monitoring/runtime-plan.ts';
import { seedMonitoredSite } from '../test-utils/monitoring-seed.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { buildMonitoringApp, signInWithProfile } from '../test-utils/monitoring-app.ts';
import { refreshSubscriptionNow } from './access-refresh.ts';
import { cancelSubscriptionsBeforeDeletion } from './account-deletion-guard.ts';
import { changeExtraSites } from './addon.ts';
import { scheduleCancellation } from './cancel.ts';
import { createMonitoringOffReporter } from './monitoring-off-report.ts';
import { runDowngradeSweep } from './downgrade-sweep.ts';
import { changePlan } from './plan-change.ts';
import { renewalAmountCents, sendRenewalReminders } from './renewal-reminder.ts';
import { runRefundRequests } from './refunds.ts';
import { runRenewalSweep } from './renewal-sweep.ts';
import { startSubscriptionSweeps } from './sweeps.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  seedTestAccount,
  testProductId,
  type SubscriptionTestKit,
} from './test-support.ts';

const DAY = 86_400_000;
const BASE = 'sub_base';
const ADDON = 'sub_addon';

describe('subscription fix round 1', () => {
  let db: TestDb;
  let kit: SubscriptionTestKit;
  let accountId: string;

  beforeEach(async () => {
    db = await createTestDb();
    kit = createSubscriptionTestKit(db.prisma);
    accountId = await seedTestAccount(db.prisma);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.cleanup();
  });

  const readBase = () =>
    db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: BASE } });

  async function startBase(
    tier: 'Monitor' | 'Pro' | 'Agency',
    billingPeriod: 'month' | 'year' = 'month',
  ) {
    const price = { Monitor: 2900, Pro: 7900, Agency: 24900 }[tier];
    const checkout = await seedOpenCheckout(db.prisma, {
      accountId,
      tier,
      billingPeriod,
      now: kit.clock.now(),
    });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: BASE,
      transactionId: 'txn_base',
      tier,
      billingPeriod,
      priceCents: price,
      periodDays: billingPeriod === 'year' ? 365 : 30,
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: BASE,
      transactionId: 'txn_base',
      tier,
      billingPeriod,
      amountCents: price,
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

  describe('V1: monitoring switched off while customers are subscribed', () => {
    it('tells the owner once, however many passes run', async () => {
      const report = createMonitoringOffReporter(kit.runtime);
      expect(await report()).toBe(false);
      expect(kit.alerts.messages).toHaveLength(0);

      await startBase('Pro');
      expect(await report()).toBe(true);
      expect(await report()).toBe(false);
      expect(kit.alerts.messages).toHaveLength(1);
      expect(kit.alerts.messages[0]?.detail).toContain('MONITORING_ENABLED');
    });

    it('logs one boot warning with counts only, and nothing when monitoring is on or nobody pays', () => {
      const warn = vi.fn();
      const logger = { info: vi.fn(), warn, error: vi.fn() };
      const off = monitoringRuntimePlan({});
      const on = monitoringRuntimePlan({ MONITORING_ENABLED: 'true' });
      logSubscriptionsWhileMonitoringOff(logger, off, 0);
      logSubscriptionsWhileMonitoringOff(logger, on, 3);
      expect(warn).not.toHaveBeenCalled();
      logSubscriptionsWhileMonitoringOff(logger, off, 3);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[1]).toEqual({
        payingSubscriptions: 3,
        variable: 'MONITORING_ENABLED',
      });
    });

    it('starts one set of sweeps per runtime, so starting again from the monitoring timers is a no-op', () => {
      vi.useFakeTimers();
      try {
        const first = startSubscriptionSweeps({
          prisma: db.prisma,
          now: kit.clock.now,
          runtime: kit.runtime,
          monitoringEnabled: false,
        });
        const second = startSubscriptionSweeps({
          prisma: db.prisma,
          now: kit.clock.now,
          runtime: kit.runtime,
        });
        expect(second).toBe(first);
        first.stop();
        const third = startSubscriptionSweeps({
          prisma: db.prisma,
          now: kit.clock.now,
          runtime: kit.runtime,
        });
        expect(third).not.toBe(first);
        third.stop();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('M7: an Agency downgrade ends the add-on', () => {
    it('schedules the add-on to end, and brings it back when the downgrade is withdrawn', async () => {
      await startBase('Agency');
      await buyAddon(2);
      await changePlan(kit.runtime, accountId, {
        tier: 'Pro',
        keep: { siteIds: [], questionIds: [] },
      });
      expect(await readBase()).toMatchObject({
        pendingTier: 'Pro',
        pendingExtraSiteUnits: 0,
        addonEndForDowngrade: true,
      });
      expect(kit.api.statusOf(ADDON)).toBe('scheduled_cancel');

      expect(await changePlan(kit.runtime, accountId, { tier: 'Agency' })).toBe(
        'downgrade-withdrawn',
      );
      expect(kit.api.statusOf(ADDON)).toBe('active');
      expect(await readBase()).toMatchObject({
        pendingTier: null,
        pendingExtraSiteUnits: null,
        addonEndForDowngrade: false,
        extraSiteUnits: 2,
      });
    });
  });

  describe('M8: period dates move only when a covering payment is recorded', () => {
    it('keeps the paid period when a past-due snapshot shows later dates but no payment', async () => {
      await startBase('Pro');
      const before = await readBase();
      kit.clock.advanceDays(31);
      const start = kit.clock.now();
      kit.api.renew(BASE, 'txn_unpaid', start, new Date(start.getTime() + 30 * DAY));
      // The renewal charge failed: Creem shows new dates, but there is no paid transaction.
      kit.api.transactions.pop();
      kit.api.setStatus(BASE, 'past_due');
      await refreshSubscriptionNow(kit.runtime, BASE, 'test');

      const row = await readBase();
      expect(row.status).toBe('past_due');
      expect(row.currentPeriodEnd.toISOString()).toBe(before.currentPeriodEnd.toISOString());
      expect(row.pastDueSince?.toISOString()).toBe(before.currentPeriodEnd.toISOString());
    });
  });

  describe('M11: an add-on that cannot be carried is refunded durably', () => {
    it('stores the refund request for the add-on payment and sends it from the sweep', async () => {
      await startBase('Pro');
      await buyAddon(1);
      expect(kit.api.statusOf(ADDON)).toBe('canceled');
      const requests = await db.prisma.subscriptionRefundRequest.findMany({});
      expect(requests.map((entry) => entry.kind)).toEqual(['addon-refused']);
      expect((await readBase()).extraSiteUnits).toBe(0);

      await runRefundRequests(kit.runtime);
      expect(kit.api.transactions.find((entry) => entry.id === 'txn_addon')?.refundedCents).toBe(
        1500,
      );
      // The base plan keeps running and is not refundable by this.
      expect(kit.api.statusOf(BASE)).toBe('active');
      expect(await db.prisma.subscriptionPayment.count({ where: { kind: 'addon-refused' } })).toBe(
        1,
      );
    });
  });

  describe('M12: an upgrade is charged once', () => {
    it('refuses a second upgrade while the first holds the claim', async () => {
      await startBase('Pro');
      await db.prisma.subscription.update({
        where: { providerSubscriptionId: BASE },
        data: { planChangeStartedAt: kit.clock.now() },
      });
      await expect(changePlan(kit.runtime, accountId, { tier: 'Agency' })).rejects.toMatchObject({
        status: 409,
        code: 'PLAN_CHANGE_IN_PROGRESS',
      });
      expect(kit.api.callsTo('/upgrade')).toHaveLength(0);
    });

    it('sends one upgrade for two simultaneous requests', async () => {
      await startBase('Pro');
      const results = await Promise.allSettled([
        changePlan(kit.runtime, accountId, { tier: 'Agency' }),
        changePlan(kit.runtime, accountId, { tier: 'Agency' }),
      ]);
      expect(results.filter((entry) => entry.status === 'fulfilled')).toHaveLength(1);
      expect(kit.api.callsTo('/upgrade')).toHaveLength(1);
      expect((await readBase()).tier).toBe('Agency');
      expect((await readBase()).planChangeStartedAt).toBeNull();
    });

    it('adopts the new tier only from the snapshot: a failed call leaves the plan as it was and releases the claim', async () => {
      await startBase('Pro');
      kit.api.failNext(`/v1/subscriptions/${BASE}/upgrade`, 503);
      await expect(changePlan(kit.runtime, accountId, { tier: 'Agency' })).rejects.toBeInstanceOf(
        CreemApiError,
      );
      expect(await readBase()).toMatchObject({ tier: 'Pro', planChangeStartedAt: null });
      expect(await changePlan(kit.runtime, accountId, { tier: 'Agency' })).toBe('upgraded');
      expect((await readBase()).tier).toBe('Agency');
    });
  });

  describe('M13: the annual renewal reminder', () => {
    const baseRow = {
      tier: 'Agency',
      pendingTier: null,
      extraSiteUnits: 2,
      pendingExtraSiteUnits: null,
      addonStatus: 'active',
      addonCurrentPeriodEnd: new Date('2027-06-01T00:00:00Z'),
      currentPeriodEnd: new Date('2027-06-01T00:00:00Z'),
    };

    it('uses the plan that renews, with the add-on only when it renews the same day', () => {
      const withAddon = renewalAmountCents(baseRow as never);
      const downgraded = renewalAmountCents({ ...baseRow, pendingTier: 'Pro' } as never);
      const addonElsewhere = renewalAmountCents({
        ...baseRow,
        addonCurrentPeriodEnd: new Date('2027-09-01T00:00:00Z'),
      } as never);
      const fewerUnits = renewalAmountCents({ ...baseRow, pendingExtraSiteUnits: 1 } as never);
      expect(downgraded.tier).toBe('Pro');
      expect(downgraded.amountCents).toBeLessThan(addonElsewhere.amountCents);
      expect(withAddon.amountCents).toBeGreaterThan(addonElsewhere.amountCents);
      expect(fewerUnits.amountCents).toBeLessThan(withAddon.amountCents);
      expect(withAddon.amountCents - fewerUnits.amountCents).toBe(
        (withAddon.amountCents - addonElsewhere.amountCents) / 2,
      );
    });

    it('retries a failed send once a day, up to three tries', async () => {
      await startBase('Pro', 'year');
      kit.clock.advanceDays(365 - 30);
      const send = vi.spyOn(kit.mailer, 'send').mockRejectedValue(new Error('mail provider down'));
      expect(await sendRenewalReminders(kit.runtime)).toBe(0);
      expect(await sendRenewalReminders(kit.runtime)).toBe(0);
      expect(send).toHaveBeenCalledTimes(1);

      kit.clock.advanceDays(1);
      expect(await sendRenewalReminders(kit.runtime)).toBe(0);
      expect(send).toHaveBeenCalledTimes(2);
      kit.clock.advanceDays(1);
      send.mockRestore();
      expect(await sendRenewalReminders(kit.runtime)).toBe(1);
      expect(kit.mailer.messages).toHaveLength(1);
      kit.clock.advanceDays(1);
      expect(await sendRenewalReminders(kit.runtime)).toBe(0);
    });

    it('gives up after the third failed try', async () => {
      await startBase('Pro', 'year');
      kit.clock.advanceDays(365 - 30);
      const send = vi.spyOn(kit.mailer, 'send').mockRejectedValue(new Error('mail provider down'));
      for (let day = 0; day < 5; day += 1) {
        await sendRenewalReminders(kit.runtime);
        kit.clock.advanceDays(1);
      }
      expect(send).toHaveBeenCalledTimes(3);
    });
  });

  describe('M14: the renewal sweep is not starved by old rows', () => {
    it('still refreshes a fresh renewal when more than a batch of long-dead rows exists', async () => {
      await startBase('Pro');
      const template = await readBase();
      const old = new Date(template.currentPeriodEnd.getTime() - 100 * DAY);
      const others = await Promise.all(
        Array.from({ length: 3 }, (_, index) => seedTestAccount(db.prisma, `old${index}`)),
      );
      await db.prisma.subscription.createMany({
        data: others.map((other, index) => ({
          ...{ ...template, id: undefined },
          id: `old-${index}`,
          accountId: other,
          accountActiveKey: null,
          providerSubscriptionId: `sub_old_${index}`,
          status: 'past_due',
          currentPeriodStart: new Date(old.getTime() - 30 * DAY),
          currentPeriodEnd: old,
          addonProviderSubscriptionId: null,
          addonStatus: null,
        })),
      });
      kit.clock.advanceDays(30);
      const start = kit.clock.now();
      kit.api.renew(BASE, 'txn_2', start, new Date(start.getTime() + 30 * DAY));
      const result = await runRenewalSweep(kit.runtime);
      expect(result.refreshed).toBeGreaterThanOrEqual(1);
      expect((await readBase()).currentPeriodStart.getTime()).toBe(start.getTime());
    });
  });

  describe('M16: cancelling while the downgrade is locked', () => {
    it('keeps the keep-choice and the target plan so the sites are still enforced at the end', async () => {
      await startBase('Pro');
      const base = await readBase();
      const siteIds: string[] = [];
      for (let index = 0; index < 2; index += 1) {
        const profile = await db.prisma.siteProfile.create({
          data: { accountId, name: `Site ${index}`, domain: `https://keep${index}.example.com` },
        });
        const site = await seedMonitoredSite(db.prisma, {
          accountId,
          siteProfileId: profile.id,
          subscriptionId: base.id,
          domain: `https://keep${index}.example.com`,
        });
        siteIds.push(site.id);
      }
      await changePlan(kit.runtime, accountId, {
        tier: 'Monitor',
        keep: { siteIds: [siteIds[1] as string], questionIds: [] },
      });
      kit.clock.advanceDays(28);
      await runDowngradeSweep(kit.runtime);
      expect((await readBase()).pendingChangeSentAt).not.toBeNull();

      await scheduleCancellation(kit.runtime, accountId);
      const row = await readBase();
      expect(row.status).toBe('scheduled_cancel');
      expect(row.pendingTier).toBe('Monitor');
      expect(JSON.parse(row.pendingKeepJson ?? 'null')).toMatchObject({
        siteIds: [siteIds[1]],
      });
    });
  });

  describe('S2: a subscription Creem cannot return does not block deletion for ever', () => {
    it('marks it cancelled with the reason, tells the owner and lets the deletion go on', async () => {
      await startBase('Pro');
      kit.api.failNext(`/v1/subscriptions?subscription_id=${BASE}`, 404);
      await expect(
        cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId),
      ).resolves.toBeUndefined();
      expect(await readBase()).toMatchObject({
        status: 'canceled',
        accountActiveKey: null,
        endReason: 'creem-unknown',
      });
      expect(kit.alerts.messages).toHaveLength(1);
    });

    it('still aborts for a transient Creem failure', async () => {
      await startBase('Pro');
      kit.api.failNext(`/v1/subscriptions?subscription_id=${BASE}`, 503);
      await expect(
        cancelSubscriptionsBeforeDeletion(kit.runtime, db.prisma, accountId),
      ).rejects.toBeInstanceOf(CreemApiError);
      expect((await readBase()).status).toBe('active');
    });
  });

  describe('S5: the account screen asks what deleting would end', () => {
    it('reports a live subscription and an open checkout for the signed-in account only', async () => {
      const app = buildMonitoringApp(db.prisma, { now: kit.clock.now });
      const owner = await signInWithProfile(app, 'owner@example.com');
      const stranger = await signInWithProfile(app, 'stranger@example.com');
      accountId = owner.accountId;
      const before = await request(app).get('/account/deletion-guard').set('Cookie', owner.cookie);
      expect(before.body.data).toEqual({ hasSubscription: false, hasOpenCheckout: false });

      await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
      const open = await request(app).get('/account/deletion-guard').set('Cookie', owner.cookie);
      expect(open.body.data).toEqual({ hasSubscription: false, hasOpenCheckout: true });
      const other = await request(app)
        .get('/account/deletion-guard')
        .set('Cookie', stranger.cookie);
      expect(other.body.data).toEqual({ hasSubscription: false, hasOpenCheckout: false });
      expect((await request(app).get('/account/deletion-guard')).status).toBe(401);
    });
  });

  it('M1 guard: a decrease below the paid units is still refused or held, never applied early', async () => {
    await startBase('Agency');
    await buyAddon(3);
    expect(await changeExtraSites(kit.runtime, accountId, 1)).toBe('decrease-scheduled');
    expect((await readBase()).extraSiteUnits).toBe(3);
  });
});
