import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import { RENEWAL_TERMS_VERSION } from '@fluxradar/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { subscriptionRefundCreatedObject } from '../billing/creem/test-payloads.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { changeExtraSites } from './addon.ts';
import { createSubscriptionCheckout } from './checkout.ts';
import { runDowngradeSweep } from './downgrade-sweep.ts';
import {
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

const BASE = 'sub_agency';
const ADDON = 'sub_addon';
const DAY = 86_400_000;

describe('extra-site add-on', () => {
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

  function creemAddon(reference: string, units: number, paid = true) {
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
        reference,
        updatedAt: start,
      },
      paid ? { transactionId: 'txn_addon', amountCents: 1500 * units } : undefined,
    );
  }

  async function buyAddon(units: number) {
    const checkout = await seedOpenCheckout(db.prisma, {
      accountId,
      kind: 'extra-sites',
      units,
      now: kit.clock.now(),
    });
    creemAddon(checkout.reference, units);
    return deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: ADDON,
      transactionId: 'txn_addon',
      tier: 'extra-sites',
    });
  }

  it('adds site slots on top of the Agency plan and leaves the question limit alone', async () => {
    await startAgency();
    await buyAddon(2);
    const row = await readBase();
    expect(row).toMatchObject({
      extraSiteUnits: 2,
      addonStatus: 'active',
      addonProviderSubscriptionId: ADDON,
      siteLimit: 12,
      questionLimit: 300,
    });
    const payments = await db.prisma.subscriptionPayment.findMany({
      where: { subscriptionId: row.id },
    });
    expect(payments.map((payment) => payment.kind).sort()).toEqual(['addon', 'initial']);
  });

  it('refuses to sell extra sites to a plan other than Agency, or without a subscription', async () => {
    await expect(
      createSubscriptionCheckout(kit.runtime, accountId, {
        kind: 'extra-sites',
        tier: 'Agency',
        billingPeriod: 'month',
        units: 1,
        noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
        renewalTermsVersion: RENEWAL_TERMS_VERSION,
        expressStartConsent: true,
      }),
    ).rejects.toMatchObject({ code: 'BASE_PLAN_REQUIRED' });
  });

  it('holds an add-on that was paid before the base plan, and switches it on when the base is paid', async () => {
    const baseCheckout = await seedOpenCheckout(db.prisma, {
      accountId,
      tier: 'Agency',
      now: kit.clock.now(),
    });
    kit.api.addSubscription({
      subscriptionId: BASE,
      customerId: 'cust_fake',
      productId: testProductId('Agency', 'month'),
      periodStart: kit.clock.now(),
      periodEnd: new Date(kit.clock.now().getTime() + 30 * DAY),
      reference: baseCheckout.reference,
      priceCents: 24900,
    });
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.active', BASE); // created, nothing paid yet
    expect((await readBase()).status).toBe('incomplete');

    await buyAddon(2);
    expect(await readBase()).toMatchObject({
      addonStatus: 'held',
      extraSiteUnits: 0,
      siteLimit: 10,
    });

    kit.api.addTransaction({
      id: 'txn_base',
      subscriptionId: BASE,
      customerId: 'cust_fake',
      amountCents: 24900,
      createdAt: kit.clock.now(),
      periodStart: kit.clock.now(),
      periodEnd: new Date(kit.clock.now().getTime() + 30 * DAY),
    });
    kit.api.setStatus(BASE, 'active');
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', BASE);

    expect(await readBase()).toMatchObject({
      status: 'active',
      addonStatus: 'active',
      extraSiteUnits: 2,
      siteLimit: 12,
    });
  });

  it('ends the add-on when the base plan ends', async () => {
    await startAgency();
    await buyAddon(1);
    kit.api.setStatus(BASE, 'canceled');
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.canceled', BASE);
    expect(kit.api.statusOf(ADDON)).toBe('canceled');
    expect(await readBase()).toMatchObject({
      status: 'canceled',
      extraSiteUnits: 0,
      addonStatus: 'canceled',
    });
  });

  it('ends the add-on when the base plan is downgraded below Agency', async () => {
    await startAgency();
    await buyAddon(1);
    // The scheduled downgrade lands at the turn of the period.
    kit.clock.advanceDays(30);
    const start = kit.clock.now();
    kit.api.renew(BASE, 'txn_base_2', start, new Date(start.getTime() + 30 * DAY));
    await db.prisma.subscription.update({
      where: { providerSubscriptionId: BASE },
      data: { pendingTier: 'Pro', pendingChangeSentAt: new Date(start.getTime() - DAY) },
    });
    await changeProduct(BASE, testProductId('Pro', 'month'));
    await deliverSubscriptionEvent(kit, db.prisma, 'subscription.paid', BASE);
    expect(await readBase()).toMatchObject({
      tier: 'Pro',
      extraSiteUnits: 0,
      addonStatus: 'canceled',
    });
    expect(kit.api.statusOf(ADDON)).toBe('canceled');
  });

  async function changeProduct(subscriptionId: string, productId: string) {
    await kit.api.fetch(
      'https://test-api.creem.io/v1/subscriptions/' + subscriptionId + '/upgrade',
      {
        method: 'POST',
        headers: {},
        body: JSON.stringify({ product_id: productId, update_behavior: 'proration-none' }),
        signal: new AbortController().signal,
      },
    );
  }

  it('more units apply at once but their monthly items wait for the next service month', async () => {
    await startAgency();
    await buyAddon(1);
    kit.clock.advanceDays(29);

    expect(await changeExtraSites(kit.runtime, accountId, 3)).toBe('added');

    const row = await readBase();
    // The first unit was bought this same period and is still waiting too: the monthly
    // items keep following the plan as it was before any of this period's extra sites.
    expect(row).toMatchObject({ extraSiteUnits: 3, siteLimit: 13, monthlyItemsExtraSiteUnits: 0 });
    expect(row.monthlyItemsFrom?.getTime()).toBe(row.currentPeriodEnd.getTime());
    expect(
      kit.api.callsTo(`/v1/subscriptions/${ADDON}`).find((call) => call.body?.['items'])?.body,
    ).toEqual({
      items: [{ id: `item_${ADDON}`, units: 3 }],
      update_behavior: 'proration-charge-immediately',
    });
  });

  it('fewer units are held until the add-on period nears its end and are then sent without proration', async () => {
    await startAgency();
    await buyAddon(3);
    expect(await changeExtraSites(kit.runtime, accountId, 1)).toBe('decrease-scheduled');
    expect(await readBase()).toMatchObject({
      extraSiteUnits: 3,
      pendingExtraSiteUnits: 1,
      siteLimit: 13,
    });

    kit.clock.advanceDays(10);
    expect((await runDowngradeSweep(kit.runtime)).addonDecreasesSent).toBe(0);
    kit.clock.advanceDays(19.5);
    expect((await runDowngradeSweep(kit.runtime)).addonDecreasesSent).toBe(1);
    expect(
      kit.api
        .callsTo(`/v1/subscriptions/${ADDON}`)
        .filter((call) => call.body?.['items'])
        .at(-1)?.body,
    ).toMatchObject({
      items: [{ units: 1 }],
      update_behavior: 'proration-none',
    });
    // Until the period turns, the customer keeps the sites they paid for.
    expect(await readBase()).toMatchObject({ extraSiteUnits: 3, siteLimit: 13 });
  });

  it('a refunded add-on payment cancels the add-on', async () => {
    await startAgency();
    await buyAddon(1);
    await deliverRawEvent(
      kit,
      db.prisma,
      'refund.created',
      subscriptionRefundCreatedObject('txn_addon', 1500),
    );
    expect(kit.api.statusOf(ADDON)).toBe('canceled');
    expect(await readBase()).toMatchObject({
      extraSiteUnits: 0,
      addonStatus: 'canceled',
      status: 'active',
    });
  });
});
