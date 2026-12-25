// Starting a subscription checkout.
//
// What the customer is told and agrees to is recorded BEFORE Creem is called, in
// our own row: the renewal terms they saw, their consent to start the service at
// once (EU withdrawal right), and the monitoring processing notice. An opaque
// reference travels to Creem and back (as the checkout's `request_id` and in its
// metadata), so a manipulated browser can never bind a payment to another account.
//
// One live subscription and one open checkout per account: a second checkout is
// refused while either exists. (A second subscription that still gets paid - two
// tabs, an old link - is cancelled and refunded when its event arrives.)

import { createHash, randomUUID } from 'node:crypto';

import { AI_PROVIDER_NAMES, CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import {
  RENEWAL_TERMS_VERSION,
  type SubscriptionCheckoutInput,
  type SubscriptionCheckoutResult,
} from '@fluxradar/contracts';

import { conflict, notFound } from '../http/errors.ts';
import { monitoringTiers } from '../monitoring/config.ts';
import { subscriptionProductId } from './creem-subscription-config.ts';
import type { SubscriptionRuntime } from './runtime.ts';
import { DAY_MS, EXTRA_SITE_TIER, SUBSCRIPTION_REFERENCE_KEY } from './subscription-state.ts';

/** How long an unfinished checkout blocks a new one. A late payment is still honoured. */
export const SUBSCRIPTION_CHECKOUT_TTL_MS = DAY_MS;

function requestHashOf(input: SubscriptionCheckoutInput): string {
  const canonical = JSON.stringify([
    input.kind,
    input.tier,
    input.billingPeriod,
    input.kind === 'extra-sites' ? input.units : 1,
    input.noticeVersion,
    input.renewalTermsVersion,
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}

function expectedPriceCents(input: SubscriptionCheckoutInput): number {
  const config = monitoringTiers();
  if (input.kind === 'extra-sites') {
    return input.billingPeriod === 'year'
      ? config.extraSite.priceAnnualCents
      : config.extraSite.priceMonthlyCents;
  }
  const tier = config.tiers[input.tier];
  return input.billingPeriod === 'year' ? tier.priceAnnualCents : tier.priceMonthlyCents;
}

export async function createSubscriptionCheckout(
  runtime: SubscriptionRuntime,
  accountId: string,
  input: SubscriptionCheckoutInput,
): Promise<SubscriptionCheckoutResult> {
  if (
    input.noticeVersion !== CURRENT_MONITORING_PROCESSING_NOTICE_VERSION ||
    input.renewalTermsVersion !== RENEWAL_TERMS_VERSION
  ) {
    throw conflict(
      'TERMS_OUTDATED',
      'the terms shown are out of date; reload the page and review them',
    );
  }
  const tier = input.kind === 'extra-sites' ? EXTRA_SITE_TIER : input.tier;
  const productId = subscriptionProductId(runtime.config, {
    kind: input.kind,
    tier,
    billingPeriod: input.billingPeriod,
  });
  if (productId === null) {
    throw conflict('SUBSCRIPTION_NOT_AVAILABLE', 'this plan cannot be bought here yet');
  }
  const now = runtime.now();
  const units = input.kind === 'extra-sites' ? input.units : 1;
  const requestHash = requestHashOf(input);

  const prepared = await runtime.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${accountId} FOR UPDATE`;
    const account = await tx.account.findUnique({
      where: { id: accountId },
      select: { email: true },
    });
    if (account === null) throw notFound('account not found');

    if (input.clientKey !== undefined) {
      const same = await tx.subscriptionCheckout.findUnique({
        where: { accountId_clientKey: { accountId, clientKey: input.clientKey } },
      });
      if (same !== null) {
        if (same.requestHash !== requestHash) {
          throw conflict(
            'IDEMPOTENCY_KEY_REUSED',
            'this request key was used for a different checkout',
          );
        }
        if (same.checkoutUrl !== null && same.status === 'created') {
          return { existing: same, email: account.email };
        }
        throw conflict('CHECKOUT_OPEN', 'a checkout for this account is already open');
      }
    }
    const live = await tx.subscription.findFirst({
      where: { accountId, accountActiveKey: accountId },
    });
    if (input.kind === 'base' && live !== null) {
      throw conflict('SUBSCRIPTION_EXISTS', 'this account already has a subscription');
    }
    if (input.kind === 'extra-sites') {
      if (live === null || live.status !== 'active' || live.tier !== EXTRA_SITE_TIER) {
        throw conflict('BASE_PLAN_REQUIRED', 'extra sites need an active Agency plan');
      }
      if (live.billingPeriod !== input.billingPeriod) {
        throw conflict('PERIOD_MISMATCH', 'extra sites are billed in the same period as the plan');
      }
      if (live.addonProviderSubscriptionId !== null && live.addonStatus !== 'canceled') {
        throw conflict(
          'ADDON_EXISTS',
          'extra sites are already added; change their number instead',
        );
      }
    }
    const open = await tx.subscriptionCheckout.count({
      where: { accountId, status: 'created', expiresAt: { gt: now } },
    });
    if (open > 0) throw conflict('CHECKOUT_OPEN', 'a checkout for this account is already open');

    const row = await tx.subscriptionCheckout.create({
      data: {
        reference: randomUUID(),
        accountId,
        tier,
        billingPeriod: input.billingPeriod,
        kind: input.kind,
        units,
        productId,
        liveMode: runtime.config.creem.liveMode,
        clientKey: input.clientKey ?? null,
        requestHash,
        consentProvidersJson: JSON.stringify([...AI_PROVIDER_NAMES]),
        consentNoticeVersion: input.noticeVersion,
        renewalTermsVersion: input.renewalTermsVersion,
        expressStartConsentAt: now,
        expiresAt: new Date(now.getTime() + SUBSCRIPTION_CHECKOUT_TTL_MS),
      },
    });
    return { existing: null, created: row, email: account.email };
  });

  if (prepared.existing !== null) {
    return {
      reference: prepared.existing.reference,
      checkoutUrl: prepared.existing.checkoutUrl ?? '',
      expiresAt: prepared.existing.expiresAt.toISOString(),
    };
  }
  const row = prepared.created;
  try {
    const created = await runtime.client.createCheckout({
      productId,
      units,
      requestId: row.reference,
      referenceKey: SUBSCRIPTION_REFERENCE_KEY,
      successUrl: runtime.config.returnUrl,
      customerEmail: prepared.email,
      expectedPriceCents: expectedPriceCents(input),
      expectedCurrency: 'USD',
      liveMode: runtime.config.creem.liveMode,
    });
    await runtime.prisma.subscriptionCheckout.update({
      where: { id: row.id },
      data: { checkoutUrl: created.checkoutUrl, providerSessionId: created.checkoutId },
    });
    return {
      reference: row.reference,
      checkoutUrl: created.checkoutUrl,
      expiresAt: row.expiresAt.toISOString(),
    };
  } catch (error) {
    // The row must not block the next attempt for a day.
    await runtime.prisma.subscriptionCheckout.updateMany({
      where: { id: row.id, status: 'created' },
      data: { status: 'rejected', statusReason: 'provider-error' },
    });
    throw error;
  }
}

/** Lets the customer drop an unfinished checkout so they can start another. */
export async function abandonOpenCheckout(
  runtime: SubscriptionRuntime,
  accountId: string,
): Promise<void> {
  await runtime.prisma.subscriptionCheckout.updateMany({
    where: { accountId, status: 'created' },
    data: { status: 'expired', statusReason: 'abandoned-by-customer' },
  });
}

/** Closes checkouts nobody finished, so they never block a new one or an account deletion. */
export async function expireAbandonedCheckouts(runtime: SubscriptionRuntime): Promise<number> {
  const result = await runtime.prisma.subscriptionCheckout.updateMany({
    where: { status: 'created', expiresAt: { lte: runtime.now() } },
    data: { status: 'expired', statusReason: 'abandoned' },
  });
  return result.count;
}
