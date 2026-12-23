// Regression tests for integration fix round 1: lock order of the reconciliation refund,
// an `unpaid` add-on, and a paused add-on whose resume failed.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CREEM_EVENT_TYPES } from '../billing/creem/events.ts';
import { seedMonitoredSite } from '../test-utils/monitoring-seed.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { applySnapshot } from './apply-snapshot.ts';
import { refreshSubscriptionNow } from './access-refresh.ts';
import { resumeSubscription } from './cancel.ts';
import { runDowngradeSweep } from './downgrade-sweep.ts';
import { changePlan } from './plan-change.ts';
import { applyPaymentRefund } from './payment-refund.ts';
import { runReconciliation } from './reconciliation.ts';
import { handleSubscriptionDispute } from './refunds.ts';
import { buildSubscriptionView } from './subscription-view.ts';
import { recordSubscriptionPayment } from './subscription-payments.ts';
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
const SUB = 'sub_pro';
const GRACE_DAYS = 7;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('integration fix round 1', () => {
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

  const readRow = () =>
    db.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: SUB } });

  describe('1: the account lock comes before the payment row takes its subscription lock', () => {
    it('a reconciled, already refunded payment racing a snapshot of the same subscription does not deadlock', async () => {
      await startBase();
      const row = await readRow();
      const now = kit.clock.now();
      const snapshot = (await kit.runtime.client.getSubscription(SUB))!;
      let snapshotStarted!: () => void;
      const startSnapshot = new Promise<void>((resolve) => (snapshotStarted = resolve));

      // The reconciliation's own sequence: take the account lock, record the unseen
      // transaction, then refund it. The snapshot starts while the first transaction is open.
      const reconcile = db.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
          const recorded = await recordSubscriptionPayment(
            tx,
            {
              id: 'txn_upgrade_refunded',
              orderId: 'ord_x',
              subscriptionId: SUB,
              customerId: 'cust_fake',
              amountCents: 1000,
              amountPaidCents: 1000,
              refundedCents: 1000,
              currency: 'USD',
              status: 'refunded',
              type: null,
              createdAt: now,
              periodStart: row.currentPeriodStart,
              periodEnd: row.currentPeriodEnd,
            },
            { subscriptionId: row.id, now, periodStart: null, periodEnd: null, isAddon: false },
          );
          snapshotStarted();
          await sleep(400);
          const payment = await tx.subscriptionPayment.findUniqueOrThrow({
            where: { id: recorded!.payment.id },
            include: { subscription: true },
          });
          await applyPaymentRefund(tx, payment, 1000, null, now, GRACE_DAYS);
        },
        { timeout: 20_000, maxWait: 10_000 },
      );
      const sync = startSnapshot.then(() => applySnapshot(kit.runtime, snapshot, 'webhook'));
      const results = await Promise.allSettled([reconcile, sync]);
      expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    });

    it('the real reconciliation of a refunded transaction waits for the account lock before it records the payment', async () => {
      await startBase();
      const row = await readRow();
      kit.api.addTransaction({
        id: 'txn_extra_refunded',
        subscriptionId: SUB,
        customerId: row.providerCustomerId,
        amountCents: 1000,
        createdAt: kit.clock.now(),
        periodStart: row.currentPeriodStart,
        periodEnd: row.currentPeriodEnd,
        status: 'refunded',
        refundedCents: 1000,
      });
      kit.api.pointLastTransactionAt(SUB, 'txn_pro');
      let accountLocked!: () => void;
      const lockTaken = new Promise<void>((resolve) => (accountLocked = resolve));

      // A snapshot's own order: the account row, then, a moment later, the subscription row.
      const snapshotOrder = db.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
          accountLocked();
          await sleep(500);
          await tx.$queryRaw`SELECT id FROM "Subscription" WHERE id = ${row.id} FOR UPDATE`;
        },
        { timeout: 20_000, maxWait: 10_000 },
      );
      const reconciled = lockTaken.then(() => runReconciliation(kit.runtime));

      const [lockResult, reconcileResult] = await Promise.all([
        snapshotOrder.then(
          () => 'locked',
          (error: Error) => error.message,
        ),
        reconciled,
      ]);
      expect(lockResult).toBe('locked');
      expect(reconcileResult).toMatchObject({ paymentsRecorded: 1, refundsApplied: 1 });
    });
  });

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

  async function seedActiveSites(count: number, subscriptionId: string) {
    for (let index = 0; index < count; index += 1) {
      const profile = await db.prisma.siteProfile.create({
        data: { accountId, name: `Site ${index}`, domain: `https://s${index}.example.com` },
      });
      await seedMonitoredSite(db.prisma, {
        accountId,
        siteProfileId: profile.id,
        subscriptionId,
        domain: `https://s${index}.example.com`,
        activatedAt: new Date(kit.clock.now().getTime() + index * 1000),
      });
    }
  }

  describe('2: Creem `unpaid` on the add-on is handled like `past_due`', () => {
    it('keeps the units through the grace window, then drops them, pauses the extra sites as unpaid and resumes them on payment', async () => {
      await startAgencyWithAddon(3);
      const start = await readRow();
      expect(start.extraSiteUnits).toBe(3);
      await seedActiveSites(start.siteLimit, start.id);
      await db.prisma.subscription.update({
        where: { id: start.id },
        data: { pendingExtraSiteUnits: 2 },
      });

      kit.clock.advanceDays(10);
      kit.api.setStatus('sub_addon', 'unpaid');
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      const inGrace = await readRow();
      expect(inGrace).toMatchObject({ extraSiteUnits: 3, addonStatus: 'past_due' });
      expect(inGrace.addonPastDueSince).not.toBeNull();
      expect(await db.prisma.monitoredSite.count({ where: { accountId, status: 'active' } })).toBe(
        start.siteLimit,
      );

      kit.clock.advanceDays(GRACE_DAYS + 1);
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      const dropped = await readRow();
      expect(dropped).toMatchObject({
        extraSiteUnits: 0,
        pendingExtraSiteUnits: null,
        addonStatus: 'past_due',
      });
      const paused = await db.prisma.monitoredSite.findMany({
        where: { accountId, status: 'paused' },
      });
      expect(paused.map((site) => site.pausedReason)).toEqual(['unpaid', 'unpaid', 'unpaid']);

      kit.api.setStatus('sub_addon', 'active');
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      const paid = await readRow();
      expect(paid.extraSiteUnits).toBe(3);
      expect(await db.prisma.monitoredSite.count({ where: { accountId, status: 'active' } })).toBe(
        paid.siteLimit,
      );
    });
  });

  describe('3: a paused add-on whose resume failed can be resumed again', () => {
    async function pauseBaseAndAddon() {
      await startAgencyWithAddon(3);
      kit.clock.advanceDays(5);
      kit.api.setStatus('sub_addon', 'paused');
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      kit.api.setStatus(SUB, 'paused');
      await refreshSubscriptionNow(kit.runtime, SUB, 'test');
      expect(await readRow()).toMatchObject({ status: 'paused', addonStatus: 'paused' });
    }

    const canResume = async () =>
      (await buildSubscriptionView(db.prisma, accountId, kit.clock.now(), GRACE_DAYS)).subscription
        ?.canResume;

    it('applies the base anyway, reports a partial result, keeps canResume true, tells the owner, and a second resume touches the add-on only', async () => {
      await pauseBaseAndAddon();
      kit.api.failNext('/v1/subscriptions/sub_addon/resume', 503);

      await expect(resumeSubscription(kit.runtime, accountId)).resolves.toEqual({
        addonResumeFailed: true,
      });

      expect(await readRow()).toMatchObject({ status: 'active', addonStatus: 'paused' });
      expect(await canResume()).toBe(true);
      expect(kit.alerts.messages.map((message) => message.subject)).toEqual([
        'Extra-site add-on could not be resumed',
      ]);
      const baseResumes = kit.api.callsTo('/v1/subscriptions/sub_pro/resume').length;

      await expect(resumeSubscription(kit.runtime, accountId)).resolves.toEqual({
        addonResumeFailed: false,
      });

      expect(kit.api.callsTo('/v1/subscriptions/sub_pro/resume')).toHaveLength(baseResumes);
      expect(kit.api.callsTo('/v1/subscriptions/sub_addon/resume')).toHaveLength(2);
      expect(await readRow()).toMatchObject({
        status: 'active',
        addonStatus: 'active',
        extraSiteUnits: 3,
      });
      expect(await canResume()).toBe(false);
      await expect(resumeSubscription(kit.runtime, accountId)).rejects.toMatchObject({
        code: 'SUBSCRIPTION_NOT_RESUMABLE',
      });
    });

    it('tells the owner once per add-on, however many times the customer asks again', async () => {
      await pauseBaseAndAddon();
      kit.api.failNext('/v1/subscriptions/sub_addon/resume', 503);
      await resumeSubscription(kit.runtime, accountId);
      // The base is live now, so the next two asks are for the add-on alone: nothing comes
      // back in those calls, so they fail as calls, and the owner is not told again.
      kit.api.failNext('/v1/subscriptions/sub_addon/resume', 503);
      await expect(resumeSubscription(kit.runtime, accountId)).rejects.toBeDefined();
      kit.api.failNext('/v1/subscriptions/sub_addon/resume', 503);
      await expect(resumeSubscription(kit.runtime, accountId)).rejects.toBeDefined();

      expect(kit.api.callsTo('/v1/subscriptions/sub_addon/resume')).toHaveLength(3);
      expect(kit.alerts.messages).toHaveLength(1);
      expect(await canResume()).toBe(true);
    });

    it('tells the owner again when the add-on has resumed in between and then fails afresh', async () => {
      await pauseBaseAndAddon();
      kit.api.failNext('/v1/subscriptions/sub_addon/resume', 503);
      await resumeSubscription(kit.runtime, accountId);
      await resumeSubscription(kit.runtime, accountId);
      expect(await readRow()).toMatchObject({ addonStatus: 'active' });

      kit.api.setStatus('sub_addon', 'paused');
      await refreshSubscriptionNow(kit.runtime, 'sub_addon', 'test');
      kit.api.failNext('/v1/subscriptions/sub_addon/resume', 503);
      await expect(resumeSubscription(kit.runtime, accountId)).rejects.toBeDefined();

      expect(kit.alerts.messages).toHaveLength(2);
    });
  });

  describe('4: a refund or dispute decides on the subscription row as it is under the lock', () => {
    const endedElsewhere = (row: { id: string }) =>
      db.prisma.subscription.update({
        where: { id: row.id },
        data: {
          status: 'canceled',
          accountActiveKey: null,
          canceledAt: kit.clock.now(),
          endReason: 'ended-elsewhere',
        },
      });

    it('a refund read before the lock does not end a subscription that ended meanwhile a second time', async () => {
      await startBase();
      const row = await readRow();
      const payment = await db.prisma.subscriptionPayment.findFirstOrThrow({
        where: { providerTransactionId: 'txn_pro' },
        include: { subscription: true },
      });
      await endedElsewhere(row);

      const applied = await db.prisma.$transaction((tx) =>
        applyPaymentRefund(tx, payment, payment.amountCents, null, kit.clock.now(), GRACE_DAYS),
      );

      expect(applied.effects.filter((effect) => effect.kind === 'cancel-immediately')).toEqual([]);
      expect(await db.prisma.subscriptionCancelRequest.count()).toBe(0);
      expect((await readRow()).endReason).toBe('ended-elsewhere');
    });

    it('a dispute that waited for the account lock sees the subscription as the winner of that lock left it', async () => {
      await startBase();
      const row = await readRow();
      let accountLocked!: () => void;
      const lockTaken = new Promise<void>((resolve) => (accountLocked = resolve));
      const holder = db.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
        accountLocked();
        await sleep(500);
        await tx.subscription.update({
          where: { id: row.id },
          data: {
            status: 'canceled',
            accountActiveKey: null,
            canceledAt: kit.clock.now(),
            endReason: 'ended-elsewhere',
          },
        });
      });
      await lockTaken;

      const disputed = await db.prisma.$transaction((tx) =>
        handleSubscriptionDispute(
          tx,
          {
            kind: CREEM_EVENT_TYPES.disputeCreated,
            disputeId: 'disp_1',
            orderId: 'ord_txn_pro',
            amount: 7900,
            currency: 'USD',
          },
          kit.clock.now(),
          GRACE_DAYS,
        ),
      );
      await holder;

      expect(disputed?.effects.map((effect) => effect.kind)).toEqual(['owner-alert']);
      expect(await db.prisma.subscriptionCancelRequest.count()).toBe(0);
      expect((await readRow()).endReason).toBe('ended-elsewhere');
    });
  });

  describe('7: a downgrade fits the questions and priority marks that stay, in the same commit', () => {
    async function seedSiteWithQuestions(
      name: string,
      subscriptionId: string,
      count: number,
      priority: boolean,
    ) {
      const profile = await db.prisma.siteProfile.create({
        data: { accountId, name, domain: `https://${name}.example.com` },
      });
      const site = await seedMonitoredSite(db.prisma, {
        accountId,
        siteProfileId: profile.id,
        subscriptionId,
        domain: `https://${name}.example.com`,
      });
      for (let index = 0; index < count; index += 1) {
        await db.prisma.monitoredQuestion.create({
          data: {
            monitoredSiteId: site.id,
            accountId,
            text: `Which ${name} provider number ${index} is best?`,
            normalizedHash: `${name}-${index}`,
            language: 'en',
            source: 'custom',
            isPriority: priority,
            priorityRank: priority ? index + 1 : 0,
          },
        });
      }
      return site.id;
    }

    it('Agency to Pro leaves 100 questions and 50 priority marks across the kept sites, nothing is left for a later pass', async () => {
      await startBase('Agency');
      const row = await readRow();
      const marked = await seedSiteWithQuestions('marked', row.id, 100, true);
      const plain = await seedSiteWithQuestions('plain', row.id, 20, false);
      await changePlan(kit.runtime, accountId, {
        tier: 'Pro',
        keep: { siteIds: [marked, plain], questionIds: [] },
      });
      kit.clock.advanceDays(29.5);
      await runDowngradeSweep(kit.runtime);
      kit.clock.advanceDays(1);
      const start = kit.clock.now();
      kit.api.renew(SUB, 'txn_2', start, new Date(start.getTime() + 30 * DAY));

      // Only the snapshot transaction runs; its effects are not worked off.
      await applySnapshot(kit.runtime, (await kit.runtime.client.getSubscription(SUB))!, 'test');

      expect(await readRow()).toMatchObject({ tier: 'Pro', siteLimit: 3, questionLimit: 100 });
      const counted = { accountId, status: 'active', monitoredSite: { status: 'active' } };
      expect(await db.prisma.monitoredQuestion.count({ where: counted })).toBe(100);
      // The plain questions go first; the 100 marks do not fit Pro's weekly 50 and the
      // highest ranks lose theirs, the questions themselves stay.
      expect(
        await db.prisma.monitoredQuestion.count({ where: { ...counted, isPriority: true } }),
      ).toBe(50);
      expect(
        await db.prisma.monitoredQuestion.count({
          where: { monitoredSiteId: marked, status: 'active', isPriority: false },
        }),
      ).toBe(50);
      expect(
        await db.prisma.monitoredQuestion.count({
          where: { monitoredSiteId: marked, isPriority: true, priorityRank: { gt: 50 } },
        }),
      ).toBe(0);
    });

    it('refunding the add-on pauses its extra sites inside the refund transaction', async () => {
      await startAgencyWithAddon(3);
      const row = await readRow();
      await seedActiveSites(row.siteLimit, row.id);
      const payment = await db.prisma.subscriptionPayment.findFirstOrThrow({
        where: { providerTransactionId: 'txn_addon' },
        include: { subscription: true },
      });

      const seen = await db.prisma
        .$transaction(async (tx) => {
          await applyPaymentRefund(
            tx,
            payment,
            payment.amountCents,
            null,
            kit.clock.now(),
            GRACE_DAYS,
          );
          const active = await tx.monitoredSite.count({ where: { accountId, status: 'active' } });
          throw Object.assign(new Error('rolled back'), { active });
        })
        .catch((error: Error & { active?: number }) => error);

      expect((seen as { active?: number }).active).toBe(row.siteLimit - 3);
    });
  });
});
