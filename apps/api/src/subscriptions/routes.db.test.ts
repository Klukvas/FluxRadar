import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import { RENEWAL_TERMS_VERSION, subscriptionViewSchema } from '@fluxradar/contracts';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { errorHandler } from '../http/error-handler.ts';
import { silentLogger } from '../http/logger.ts';
import {
  buildMonitoringApp,
  signInWithProfile,
  type SignedInUser,
} from '../test-utils/monitoring-app.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { refreshSubscriptionNow } from './access-refresh.ts';
import { subscriptionsRouter } from './routes.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  testProductId,
  type SubscriptionTestKit,
} from './test-support.ts';

const checkoutBody = {
  kind: 'base',
  tier: 'Pro',
  billingPeriod: 'month',
  noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  renewalTermsVersion: RENEWAL_TERMS_VERSION,
  expressStartConsent: true,
};

describe('subscription routes', () => {
  let db: TestDb;
  let kit: SubscriptionTestKit;
  let owner: SignedInUser;
  let stranger: SignedInUser;

  beforeEach(async () => {
    db = await createTestDb();
    kit = createSubscriptionTestKit(db.prisma);
    const accounts = buildMonitoringApp(db.prisma, { now: kit.clock.now });
    owner = await signInWithProfile(accounts, 'owner@example.com');
    stranger = await signInWithProfile(accounts, 'stranger@example.com');
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function app(runtime: SubscriptionTestKit['runtime'] | null = kit.runtime) {
    const server = express();
    server.use(express.json());
    server.use(subscriptionsRouter({ prisma: db.prisma, now: kit.clock.now, runtime }));
    server.use(errorHandler(silentLogger));
    return server;
  }

  it('answers 401 on every route without a session', async () => {
    const server = app();
    const paths = [
      'checkout',
      'checkout/abandon',
      'plan',
      'cancel',
      'resume',
      'extra-sites',
      'refund',
      'portal',
    ];
    expect((await request(server).get('/monitoring/subscription')).status).toBe(401);
    for (const path of paths) {
      expect((await request(server).post(`/monitoring/subscription/${path}`).send({})).status).toBe(
        401,
      );
    }
  });

  it('shows an empty view, then the open checkout, and rejects a second one', async () => {
    const server = app();
    const empty = await request(server).get('/monitoring/subscription').set('Cookie', owner.cookie);
    expect(empty.status).toBe(200);
    expect(subscriptionViewSchema.parse(empty.body.data)).toMatchObject({
      subscription: null,
      openCheckout: null,
    });

    const started = await request(server)
      .post('/monitoring/subscription/checkout')
      .set('Cookie', owner.cookie)
      .send(checkoutBody);
    expect(started.status).toBe(201);
    expect(started.body.data.checkoutUrl).toMatch(/^https:/);
    const again = await request(server)
      .post('/monitoring/subscription/checkout')
      .set('Cookie', owner.cookie)
      .send(checkoutBody);
    expect(again.status).toBe(409);
    const view = await request(server).get('/monitoring/subscription').set('Cookie', owner.cookie);
    expect(view.body.data.openCheckout).toMatchObject({ tier: 'Pro', billingPeriod: 'month' });
    // The other account sees nothing of it.
    const other = await request(server)
      .get('/monitoring/subscription')
      .set('Cookie', stranger.cookie);
    expect(other.body.data.openCheckout).toBeNull();
  });

  it('refuses a checkout without the express-start consent or with an unknown tier', async () => {
    const server = app();
    const noConsent = await request(server)
      .post('/monitoring/subscription/checkout')
      .set('Cookie', owner.cookie)
      .send({ ...checkoutBody, expressStartConsent: false });
    expect(noConsent.status).toBe(400);
    const badTier = await request(server)
      .post('/monitoring/subscription/checkout')
      .set('Cookie', owner.cookie)
      .send({ ...checkoutBody, tier: 'Platinum' });
    expect(badTier.status).toBe(400);
    expect(await db.prisma.subscriptionCheckout.count()).toBe(0);
  });

  it('acts on the signed-in account only: another account cannot cancel, change or open the portal of this one', async () => {
    const checkout = await seedOpenCheckout(db.prisma, {
      accountId: owner.accountId,
      now: kit.clock.now(),
    });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: 'sub_owner',
      transactionId: 'txn_1',
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: 'sub_owner',
      transactionId: 'txn_1',
    });
    const server = app();

    const cancelled = await request(server)
      .post('/monitoring/subscription/cancel')
      .set('Cookie', stranger.cookie);
    expect(cancelled.status).toBe(404);
    const plan = await request(server)
      .post('/monitoring/subscription/plan')
      .set('Cookie', stranger.cookie)
      .send({ tier: 'Agency' });
    expect(plan.status).toBe(404);
    const portal = await request(server)
      .post('/monitoring/subscription/portal')
      .set('Cookie', stranger.cookie);
    expect(portal.status).toBe(404);
    expect(kit.api.statusOf('sub_owner')).toBe('active');
    expect(kit.api.callsTo('/v1/customers/billing')).toHaveLength(0);

    const own = await request(server)
      .post('/monitoring/subscription/cancel')
      .set('Cookie', owner.cookie);
    expect(own.status).toBe(200);
    expect(subscriptionViewSchema.parse(own.body.data).subscription).toMatchObject({
      status: 'scheduled_cancel',
      cancelAtPeriodEnd: true,
      canResume: true,
      accessState: 'active',
    });
    const portalOwn = await request(server)
      .post('/monitoring/subscription/portal')
      .set('Cookie', owner.cookie);
    expect(portalOwn.status).toBe(200);
    expect(portalOwn.body.data.url).toContain('cust_fake');
  });

  it('answers a resume that brought the base back but not the add-on with 200, the updated view and a partial flag', async () => {
    const day = 86_400_000;
    const start = kit.clock.now();
    const base = await seedOpenCheckout(db.prisma, {
      accountId: owner.accountId,
      tier: 'Agency',
      now: start,
    });
    creemPaidSubscription(kit, base.reference, {
      subscriptionId: 'sub_owner',
      transactionId: 'txn_base',
      tier: 'Agency',
      priceCents: 24900,
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: base.reference,
      subscriptionId: 'sub_owner',
      transactionId: 'txn_base',
      tier: 'Agency',
    });
    const addon = await seedOpenCheckout(db.prisma, {
      accountId: owner.accountId,
      kind: 'extra-sites',
      units: 2,
      now: start,
    });
    kit.api.addSubscription(
      {
        subscriptionId: 'sub_addon',
        customerId: 'cust_fake',
        productId: testProductId('extra-sites', 'month'),
        periodStart: start,
        periodEnd: new Date(start.getTime() + 30 * day),
        priceCents: 3000,
        units: 2,
        reference: addon.reference,
        updatedAt: start,
      },
      { transactionId: 'txn_addon', amountCents: 3000 },
    );
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: addon.reference,
      subscriptionId: 'sub_addon',
      transactionId: 'txn_addon',
      tier: 'extra-sites',
    });
    for (const id of ['sub_addon', 'sub_owner']) {
      kit.api.setStatus(id, 'paused');
      await refreshSubscriptionNow(kit.runtime, id, 'test');
    }
    kit.api.failNext('/v1/subscriptions/sub_addon/resume', 503);
    const server = app();

    const resumed = await request(server)
      .post('/monitoring/subscription/resume')
      .set('Cookie', owner.cookie);

    expect(resumed.status).toBe(200);
    const body = subscriptionViewSchema.parse(resumed.body.data);
    expect(body.addonResumeFailed).toBe(true);
    expect(body.subscription).toMatchObject({
      status: 'active',
      addonStatus: 'paused',
      canResume: true,
    });
    expect(kit.alerts.messages).toHaveLength(1);

    const again = await request(server)
      .post('/monitoring/subscription/resume')
      .set('Cookie', owner.cookie);
    expect(again.status).toBe(200);
    expect(subscriptionViewSchema.parse(again.body.data)).toMatchObject({
      subscription: { addonStatus: 'active', canResume: false },
    });
    expect(again.body.data).not.toHaveProperty('addonResumeFailed');
  });

  it("lists only the signed-in account's active sites and questions as downgrade candidates", async () => {
    const server = app();
    const none = await request(server)
      .get('/monitoring/subscription/keep-candidates')
      .set('Cookie', owner.cookie);
    expect(none.status).toBe(200);
    expect(none.body.data).toEqual({ sites: [], questions: [] });
    expect((await request(server).get('/monitoring/subscription/keep-candidates')).status).toBe(
      401,
    );
  });

  it('reports subscriptions as unavailable (503) while they are not configured, but still shows the view', async () => {
    const server = app(null);
    const view = await request(server).get('/monitoring/subscription').set('Cookie', owner.cookie);
    expect(view.status).toBe(200);
    const checkout = await request(server)
      .post('/monitoring/subscription/checkout')
      .set('Cookie', owner.cookie)
      .send(checkoutBody);
    expect(checkout.status).toBe(503);
    expect(checkout.body.error.code).toBe('SUBSCRIPTION_NOT_AVAILABLE');
  });
});
