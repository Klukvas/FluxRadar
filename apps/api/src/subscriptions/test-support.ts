// Shared setup for the subscription lifecycle tests: a runtime wired to the stateful
// fake Creem API, a movable clock, and seeds. Not a test itself.

import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { SubscriptionBillingPeriod, SubscriptionTier } from '@fluxradar/contracts';
import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';

import { handleCreemWebhook } from '../billing/creem/webhook-handler.ts';
import {
  TEST_CREEM_SECRET,
  signedCreemDelivery,
  subscriptionCheckoutCompletedObject,
} from '../billing/creem/test-payloads.ts';
import { MockMailer } from '../email/mailer.ts';
import { silentLogger } from '../http/logger.ts';
import {
  FakeCreemApi,
  fakeSubscriptionObject,
  signedFakeSubscriptionDelivery,
  type FakeSubscriptionEvent,
} from '../test-utils/fake-creem-subscriptions.ts';
import { readCreemSubscriptionConfig } from './creem-subscription-config.ts';
import { createSubscriptionRuntime, type SubscriptionRuntime } from './runtime.ts';
import { recordingOwnerAlert } from './owner-alert.ts';

export const SUBSCRIPTION_TEST_START = new Date('2027-01-10T12:00:00Z');

export function testProductId(
  tier: SubscriptionTier | 'extra-sites',
  period: SubscriptionBillingPeriod,
): string {
  return `prod_${tier.toLowerCase()}_${period}`;
}

export function subscriptionTestEnv(): Record<string, string> {
  const env: Record<string, string> = {
    CREEM_MODE: 'test',
    CREEM_API_KEY: 'creem_test_key',
    CREEM_WEBHOOK_SECRET: TEST_CREEM_SECRET,
    CREEM_PRODUCT_ID_BASIC: 'prod_basic_scan',
    CREEM_PRODUCT_ID_COMPLETE: 'prod_complete_scan',
    CREEM_RETURN_URL: 'https://app.example.test/checkout/return',
    MONITORING_OWNER_ALERT_EMAIL: 'owner@example.test',
  };
  for (const tier of ['Monitor', 'Pro', 'Agency'] as const) {
    env[`MONITORING_CREEM_PRODUCT_${tier.toUpperCase()}_MONTHLY`] = testProductId(tier, 'month');
    env[`MONITORING_CREEM_PRODUCT_${tier.toUpperCase()}_YEARLY`] = testProductId(tier, 'year');
  }
  env['MONITORING_CREEM_PRODUCT_EXTRA_SITE_MONTHLY'] = testProductId('extra-sites', 'month');
  env['MONITORING_CREEM_PRODUCT_EXTRA_SITE_YEARLY'] = testProductId('extra-sites', 'year');
  return env;
}

export interface TestClock {
  current: Date;
  readonly now: () => Date;
  advanceDays(days: number): void;
}

export function createTestClock(start: Date): TestClock {
  const clock: TestClock = {
    current: start,
    now: () => clock.current,
    advanceDays(days) {
      clock.current = new Date(clock.current.getTime() + days * 86_400_000);
    },
  };
  return clock;
}

export interface SubscriptionTestKit {
  readonly runtime: SubscriptionRuntime;
  readonly api: FakeCreemApi;
  readonly clock: TestClock;
  readonly mailer: MockMailer;
  readonly alerts: ReturnType<typeof recordingOwnerAlert>;
}

export function createSubscriptionTestKit(
  prisma: PrismaClient,
  options: { readonly start?: Date; readonly env?: Record<string, string> } = {},
): SubscriptionTestKit {
  const clock = createTestClock(options.start ?? SUBSCRIPTION_TEST_START);
  const api = new FakeCreemApi({ now: clock.now });
  const mailer = new MockMailer();
  const alerts = recordingOwnerAlert();
  const env = { ...subscriptionTestEnv(), ...options.env };
  if (readCreemSubscriptionConfig(env).state !== 'configured') {
    throw new Error('the subscription test environment is not a valid Creem configuration');
  }
  const runtime = createSubscriptionRuntime({
    prisma,
    now: clock.now,
    env,
    fetchImpl: api.fetch,
    mailer,
    ownerAlert: alerts,
    logger: silentLogger,
  });
  if (runtime === null) throw new Error('the subscription runtime was not built');
  return { runtime, api, clock, mailer, alerts };
}

export async function seedTestAccount(prisma: PrismaClient, label = 'account'): Promise<string> {
  const account = await prisma.account.create({
    data: { email: `${label}-${randomUUID().slice(0, 8)}@example.test`, passwordHash: 'x' },
  });
  return account.id;
}

/** An open checkout, as `createSubscriptionCheckout` would have recorded it. */
export async function seedOpenCheckout(
  prisma: PrismaClient,
  params: {
    readonly accountId: string;
    readonly tier?: SubscriptionTier;
    readonly billingPeriod?: SubscriptionBillingPeriod;
    readonly kind?: 'base' | 'extra-sites';
    readonly units?: number;
    readonly now: Date;
  },
) {
  const kind = params.kind ?? 'base';
  const tier = kind === 'extra-sites' ? 'Agency' : (params.tier ?? 'Pro');
  const billingPeriod = params.billingPeriod ?? 'month';
  return prisma.subscriptionCheckout.create({
    data: {
      reference: randomUUID(),
      createdAt: params.now,
      accountId: params.accountId,
      tier,
      billingPeriod,
      kind,
      units: params.units ?? 1,
      productId: testProductId(kind === 'extra-sites' ? 'extra-sites' : tier, billingPeriod),
      liveMode: false,
      consentProvidersJson: '["anthropic","openai"]',
      consentNoticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
      renewalTermsVersion: 'monitoring-renewal-terms-v1',
      expressStartConsentAt: params.now,
      expiresAt: new Date(params.now.getTime() + 86_400_000),
    },
  });
}

export interface PaidSubscriptionSetup {
  readonly subscriptionId: string;
  readonly transactionId: string;
  readonly customerId?: string;
  readonly tier?: SubscriptionTier;
  readonly billingPeriod?: SubscriptionBillingPeriod;
  readonly priceCents?: number;
  readonly periodDays?: number;
}

/** A checkout the customer paid at Creem: the subscription and its first transaction exist there. */
export function creemPaidSubscription(
  kit: SubscriptionTestKit,
  reference: string,
  setup: PaidSubscriptionSetup,
): void {
  const tier = setup.tier ?? 'Pro';
  const billingPeriod = setup.billingPeriod ?? 'month';
  const start = kit.clock.now();
  kit.api.addSubscription(
    {
      subscriptionId: setup.subscriptionId,
      customerId: setup.customerId ?? 'cust_fake',
      productId: testProductId(tier, billingPeriod),
      periodStart: start,
      periodEnd: new Date(start.getTime() + (setup.periodDays ?? 30) * 86_400_000),
      priceCents: setup.priceCents ?? 7900,
      reference,
      updatedAt: start,
    },
    { transactionId: setup.transactionId, amountCents: setup.priceCents ?? 7900 },
  );
}

/** Delivers a signed subscription webhook through the production handler. */
export async function deliverSubscriptionEvent(
  kit: SubscriptionTestKit,
  prisma: PrismaClient,
  eventType: FakeSubscriptionEvent,
  subscriptionId: string,
  eventId = `evt_${randomUUID().slice(0, 12)}`,
) {
  const delivery = signedFakeSubscriptionDelivery(
    eventType,
    fakeSubscriptionObject({
      subscriptionId,
      productId: 'unused',
      periodStart: kit.clock.now(),
      periodEnd: kit.clock.now(),
    }),
    TEST_CREEM_SECRET,
    { eventId, createdAt: kit.clock.now() },
  );
  return handleCreemWebhook(prisma, delivery.rawBody, delivery.signature, {
    secret: TEST_CREEM_SECRET,
    expectLive: false,
    now: kit.clock.now(),
    subscriptions: kit.runtime,
  });
}

/** Delivers any signed event through the production webhook handler. */
export async function deliverRawEvent(
  kit: SubscriptionTestKit,
  prisma: PrismaClient,
  eventType: string,
  object: Record<string, unknown>,
  eventId = `evt_${randomUUID().slice(0, 12)}`,
) {
  const delivery = signedCreemDelivery({ id: eventId, eventType, object });
  return handleCreemWebhook(prisma, delivery.rawBody, delivery.signature, {
    secret: TEST_CREEM_SECRET,
    expectLive: false,
    now: kit.clock.now(),
    subscriptions: kit.runtime,
  });
}

/** The first event of a paid checkout. */
export function deliverCheckoutCompleted(
  kit: SubscriptionTestKit,
  prisma: PrismaClient,
  params: {
    readonly reference: string;
    readonly subscriptionId: string;
    readonly transactionId: string;
    readonly tier?: SubscriptionTier | 'extra-sites';
    readonly billingPeriod?: SubscriptionBillingPeriod;
    readonly amountCents?: number;
    readonly eventId?: string;
  },
) {
  return deliverRawEvent(
    kit,
    prisma,
    'checkout.completed',
    subscriptionCheckoutCompletedObject({
      checkoutId: `ch_${params.subscriptionId}`,
      reference: params.reference,
      subscriptionId: params.subscriptionId,
      productId: testProductId(params.tier ?? 'Pro', params.billingPeriod ?? 'month'),
      orderId: `ord_${params.transactionId}`,
      amountCents: params.amountCents ?? 7900,
    }),
    params.eventId,
  );
}
