import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import { RENEWAL_TERMS_VERSION, type SubscriptionCheckoutInput } from '@fluxradar/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CreemApiError } from '../billing/creem/client.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import {
  abandonOpenCheckout,
  createSubscriptionCheckout,
  expireAbandonedCheckouts,
} from './checkout.ts';
import {
  createSubscriptionTestKit,
  creemPaidSubscription,
  deliverCheckoutCompleted,
  seedOpenCheckout,
  seedTestAccount,
  type SubscriptionTestKit,
} from './test-support.ts';

function input(overrides: Partial<SubscriptionCheckoutInput> = {}): SubscriptionCheckoutInput {
  return {
    kind: 'base',
    tier: 'Pro',
    billingPeriod: 'month',
    units: 1,
    noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
    renewalTermsVersion: RENEWAL_TERMS_VERSION,
    expressStartConsent: true,
    ...overrides,
  };
}

describe('subscription checkout', () => {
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

  it('records the terms and consent before Creem is asked, and sends the reference in both carriers', async () => {
    const result = await createSubscriptionCheckout(kit.runtime, accountId, input());

    const row = await db.prisma.subscriptionCheckout.findUniqueOrThrow({
      where: { reference: result.reference },
    });
    expect(row).toMatchObject({
      accountId,
      tier: 'Pro',
      billingPeriod: 'month',
      status: 'created',
      renewalTermsVersion: RENEWAL_TERMS_VERSION,
      consentNoticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
      liveMode: false,
      productId: 'prod_pro_month',
    });
    expect(row.expressStartConsentAt.getTime()).toBe(kit.clock.now().getTime());
    expect(row.checkoutUrl).toBe(result.checkoutUrl);
    const sent = kit.api.callsTo('/v1/checkouts')[0]?.body;
    expect(sent).toMatchObject({
      product_id: 'prod_pro_month',
      request_id: result.reference,
      metadata: { fluxradarSubscriptionRef: result.reference },
      customer: { email: expect.stringContaining('@example.test') },
    });
    expect(String(sent?.['success_url'])).toBe(
      'https://app.example.test/monitoring/subscription?checkout=return',
    );
  });

  it('stores consent to exactly the AI services the checkout notice names', async () => {
    // The notice is the web app's; a computed specifier keeps its source out of this project.
    const webList = new URL(
      '../../../web/src/monitoring/subscription-copy-providers.ts',
      import.meta.url,
    ).href;
    const { NOTICE_PROVIDERS } = (await import(webList)) as { NOTICE_PROVIDERS: string[] };

    const result = await createSubscriptionCheckout(kit.runtime, accountId, input());

    const row = await db.prisma.subscriptionCheckout.findUniqueOrThrow({
      where: { reference: result.reference },
    });
    expect((JSON.parse(row.consentProvidersJson) as string[]).sort()).toEqual(
      [...NOTICE_PROVIDERS].sort(),
    );
  });

  it('refuses terms that are out of date, and a plan with no Creem product', async () => {
    await expect(
      createSubscriptionCheckout(kit.runtime, accountId, input({ renewalTermsVersion: 'old' })),
    ).rejects.toMatchObject({ code: 'TERMS_OUTDATED' });
    const bare = createSubscriptionTestKit(db.prisma, {
      env: { MONITORING_CREEM_PRODUCT_PRO_MONTHLY: '' },
    });
    await expect(
      createSubscriptionCheckout(bare.runtime, accountId, input()),
    ).rejects.toMatchObject({
      code: 'SUBSCRIPTION_NOT_AVAILABLE',
    });
    expect(await db.prisma.subscriptionCheckout.count()).toBe(0);
  });

  it('refuses a second checkout while one is open, and offers the open one again for the same key', async () => {
    const first = await createSubscriptionCheckout(
      kit.runtime,
      accountId,
      input({ clientKey: 'key-12345678' }),
    );
    await expect(createSubscriptionCheckout(kit.runtime, accountId, input())).rejects.toMatchObject(
      {
        code: 'CHECKOUT_OPEN',
      },
    );
    const again = await createSubscriptionCheckout(
      kit.runtime,
      accountId,
      input({ clientKey: 'key-12345678' }),
    );
    expect(again.reference).toBe(first.reference);
    await expect(
      createSubscriptionCheckout(
        kit.runtime,
        accountId,
        input({ clientKey: 'key-12345678', tier: 'Agency' }),
      ),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(await db.prisma.subscriptionCheckout.count()).toBe(1);
  });

  it('lets an abandoned checkout be dropped or expire, and then allows a new one', async () => {
    await createSubscriptionCheckout(kit.runtime, accountId, input());
    await abandonOpenCheckout(kit.runtime, accountId);
    await createSubscriptionCheckout(kit.runtime, accountId, input());
    kit.clock.advanceDays(2);
    expect(await expireAbandonedCheckouts(kit.runtime)).toBe(1);
    await createSubscriptionCheckout(kit.runtime, accountId, input());
  });

  it('refuses a checkout while the account has a live subscription', async () => {
    const checkout = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, checkout.reference, {
      subscriptionId: 'sub_live',
      transactionId: 'txn_1',
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: checkout.reference,
      subscriptionId: 'sub_live',
      transactionId: 'txn_1',
    });
    await expect(createSubscriptionCheckout(kit.runtime, accountId, input())).rejects.toMatchObject(
      {
        code: 'SUBSCRIPTION_EXISTS',
      },
    );
  });

  it('does not leave a blocking checkout behind when Creem is down', async () => {
    kit.api.failNext('/v1/checkouts', 503);
    await expect(
      createSubscriptionCheckout(kit.runtime, accountId, input()),
    ).rejects.toBeInstanceOf(CreemApiError);
    await createSubscriptionCheckout(kit.runtime, accountId, input());
  });

  it('cancels and fully refunds a second subscription that gets paid for the same account', async () => {
    const first = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, first.reference, {
      subscriptionId: 'sub_first',
      transactionId: 'txn_a',
    });
    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: first.reference,
      subscriptionId: 'sub_first',
      transactionId: 'txn_a',
    });
    // A second tab, or an old link: paid although the first subscription is live.
    const second = await seedOpenCheckout(db.prisma, { accountId, now: kit.clock.now() });
    creemPaidSubscription(kit, second.reference, {
      subscriptionId: 'sub_second',
      transactionId: 'txn_b',
    });

    await deliverCheckoutCompleted(kit, db.prisma, {
      reference: second.reference,
      subscriptionId: 'sub_second',
      transactionId: 'txn_b',
    });

    expect(kit.api.statusOf('sub_second')).toBe('canceled');
    expect(kit.api.statusOf('sub_first')).toBe('active');
    expect(kit.api.transactions.find((entry) => entry.id === 'txn_b')?.refundedCents).toBe(7900);
    expect(kit.alerts.messages.map((message) => message.subject)).toContain(
      'Duplicate subscription cancelled',
    );
    const duplicate = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: 'sub_second' },
    });
    expect(duplicate).toMatchObject({ status: 'canceled', accountActiveKey: null });
    const live = await db.prisma.subscription.findUniqueOrThrow({
      where: { providerSubscriptionId: 'sub_first' },
    });
    expect(live).toMatchObject({ status: 'active', accountActiveKey: accountId });
  });
});
