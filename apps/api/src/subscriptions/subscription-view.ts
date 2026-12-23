// What the cabinet's subscription screen shows, built from our own rows only (no call
// to Creem, so the page loads even while the provider is down).

import type { PrismaClient } from '@prisma/client';
import {
  RENEWAL_TERMS_VERSION,
  type SubscriptionBillingPeriod,
  type SubscriptionStatus,
  type SubscriptionTier,
  type SubscriptionView,
} from '@fluxradar/contracts';
import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';

import { monitoringAccess } from './access.ts';
import { isAddonLapsed } from './addon-lapse.ts';
import { isResumable } from './cancel.ts';
import { refundEligibility } from './refunds.ts';
import { DAY_MS } from './subscription-state.ts';

export async function buildSubscriptionView(
  prisma: PrismaClient,
  accountId: string,
  now: Date,
  graceDays: number,
): Promise<SubscriptionView> {
  const row = await prisma.subscription.findFirst({
    where: { accountId },
    orderBy: [{ accountActiveKey: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
  });
  const checkout = await prisma.subscriptionCheckout.findFirst({
    where: { accountId, status: 'created', expiresAt: { gt: now } },
    orderBy: { createdAt: 'desc' },
  });
  const terms = {
    renewalTermsVersion: RENEWAL_TERMS_VERSION,
    noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
  };
  const openCheckout =
    checkout === null
      ? null
      : {
          reference: checkout.reference,
          kind: checkout.kind as 'base' | 'extra-sites',
          tier: checkout.tier as SubscriptionTier,
          billingPeriod: checkout.billingPeriod as SubscriptionBillingPeriod,
          checkoutUrl: checkout.checkoutUrl,
          expiresAt: checkout.expiresAt.toISOString(),
        };
  if (row === null) return { terms, subscription: null, openCheckout };

  const access = monitoringAccess(row, now, { graceDays });
  const periodRunning = now.getTime() < row.currentPeriodEnd.getTime();
  const graceEndsAt =
    row.status === 'past_due'
      ? new Date((row.pastDueSince ?? row.currentPeriodEnd).getTime() + graceDays * DAY_MS)
      : null;
  return {
    terms,
    openCheckout,
    subscription: {
      tier: row.tier as SubscriptionTier,
      billingPeriod: row.billingPeriod as SubscriptionBillingPeriod,
      status: row.status as SubscriptionStatus,
      accessState: access.state,
      currentPeriodEnd: row.currentPeriodEnd.toISOString(),
      graceEndsAt: graceEndsAt?.toISOString() ?? null,
      cancelAtPeriodEnd: row.status === 'scheduled_cancel',
      siteLimit: row.siteLimit,
      questionLimit: row.questionLimit,
      extraSiteUnits: row.extraSiteUnits,
      pendingExtraSiteUnits: row.pendingExtraSiteUnits,
      addonStatus: row.addonStatus,
      addonCurrentPeriodEnd: row.addonCurrentPeriodEnd?.toISOString() ?? null,
      addonLapsed: await isAddonLapsed(prisma, now, row),
      pendingTier: row.pendingTier as SubscriptionTier | null,
      pendingChangeAt: row.pendingChangeAt?.toISOString() ?? null,
      planChangeLocked: row.pendingChangeSentAt !== null && periodRunning,
      canResume: isResumable(row, now),
      refund: await refundEligibility(prisma, row, now),
    },
  };
}
