// What the web app asks the subscription API.
//
// The web app does not depend on the contracts package, so these shapes mirror
// subscription.ts there by hand, the same way monitoring-api.ts does.

import { apiRequest } from '../api';

export const SUBSCRIPTION_TIER_ORDER = ['Monitor', 'Pro', 'Agency'] as const;
export type SubscriptionTier = (typeof SUBSCRIPTION_TIER_ORDER)[number];
export type SubscriptionBillingPeriod = 'month' | 'year';
export type SubscriptionStatus =
  'incomplete' | 'active' | 'past_due' | 'scheduled_cancel' | 'canceled' | 'paused';

export interface SubscriptionTierOffer {
  readonly tier: SubscriptionTier;
  readonly priceMonthlyCents: number;
  readonly priceAnnualCents: number;
  readonly siteLimit: number;
  readonly questionLimit: number;
  readonly weeklyQuestions: number;
  readonly competitorLimit: number;
  readonly availableMonthly: boolean;
  readonly availableAnnual: boolean;
}

export interface SubscriptionOffers {
  readonly currency: 'USD';
  readonly tiers: readonly SubscriptionTierOffer[];
  readonly extraSite: {
    readonly priceMonthlyCents: number;
    readonly priceAnnualCents: number;
    readonly availableMonthly: boolean;
    readonly availableAnnual: boolean;
  };
}

export interface SubscriptionDetails {
  readonly tier: SubscriptionTier;
  readonly billingPeriod: SubscriptionBillingPeriod;
  readonly status: SubscriptionStatus;
  readonly accessState: 'active' | 'grace' | 'none';
  readonly currentPeriodEnd: string;
  readonly graceEndsAt: string | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly siteLimit: number;
  readonly questionLimit: number;
  readonly extraSiteUnits: number;
  readonly pendingExtraSiteUnits: number | null;
  readonly addonStatus: string | null;
  /** When the extra sites' own billing period ends; absent from older responses. */
  readonly addonCurrentPeriodEnd?: string | null;
  /** True when the extra sites are overdue with no paid time left; absent from older responses. */
  readonly addonLapsed?: boolean;
  readonly pendingTier: SubscriptionTier | null;
  readonly pendingChangeAt: string | null;
  readonly planChangeLocked: boolean;
  readonly canResume: boolean;
  readonly refund: {
    readonly kind: 'full-14-day' | 'annual-prorata';
    readonly automatic: boolean;
    readonly requested: boolean;
  } | null;
}

export interface OpenCheckout {
  readonly reference: string;
  readonly kind: 'base' | 'extra-sites';
  readonly tier: SubscriptionTier;
  readonly billingPeriod: SubscriptionBillingPeriod;
  readonly checkoutUrl: string | null;
  readonly expiresAt: string;
}

export interface SubscriptionView {
  readonly terms: { readonly renewalTermsVersion: string; readonly noticeVersion: string };
  readonly subscription: SubscriptionDetails | null;
  readonly openCheckout: OpenCheckout | null;
}

export interface KeepChoice {
  readonly siteIds: readonly string[];
  readonly questionIds: readonly string[];
}

export interface KeepCandidates {
  readonly sites: readonly {
    readonly id: string;
    readonly name: string;
    readonly domain: string;
  }[];
  readonly questions: readonly {
    readonly id: string;
    readonly monitoredSiteId: string;
    readonly text: string;
  }[];
}

export interface StartCheckoutInput {
  readonly tier: SubscriptionTier;
  readonly billingPeriod: SubscriptionBillingPeriod;
  readonly noticeVersion: string;
  readonly renewalTermsVersion: string;
  /** A first purchase of extra sites for an Agency plan; a base plan when left out. */
  readonly extraSiteUnits?: number;
}

const BASE = '/monitoring/subscription';

function post<T>(path: string, body?: unknown): Promise<T> {
  return apiRequest<T>(`${BASE}${path}`, {
    method: 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export function loadSubscription(): Promise<SubscriptionView> {
  return apiRequest<SubscriptionView>(BASE);
}

/** The public offer; null while monitoring is off. A failed read throws, so the screen can say so. */
export async function loadSubscriptionOffers(): Promise<SubscriptionOffers | null> {
  const prices = await apiRequest<{ subscriptions?: SubscriptionOffers | null }>('/billing/prices');
  return prices.subscriptions ?? null;
}

export function loadKeepCandidates(): Promise<KeepCandidates> {
  return apiRequest<KeepCandidates>(`${BASE}/keep-candidates`);
}

export function startSubscriptionCheckout(input: StartCheckoutInput): Promise<{
  readonly checkoutUrl: string;
  readonly reference: string;
  readonly expiresAt: string;
}> {
  const { extraSiteUnits, ...terms } = input;
  return post('/checkout', {
    ...(extraSiteUnits === undefined
      ? { kind: 'base' }
      : { kind: 'extra-sites', units: extraSiteUnits }),
    ...terms,
    // The server records this with the renewal terms: it is what the checkbox on the screen says.
    expressStartConsent: true,
  });
}

export function abandonSubscriptionCheckout(): Promise<SubscriptionView> {
  return post('/checkout/abandon');
}

export function changeSubscriptionPlan(
  tier: SubscriptionTier,
  keep?: KeepChoice,
): Promise<SubscriptionView> {
  return post('/plan', keep === undefined ? { tier } : { tier, keep });
}

export function cancelSubscription(): Promise<SubscriptionView> {
  return post('/cancel');
}

export function resumeSubscription(): Promise<SubscriptionView> {
  return post('/resume');
}

export function changeExtraSites(units: number): Promise<SubscriptionView> {
  return post('/extra-sites', { units });
}

export function requestSubscriptionRefund(): Promise<SubscriptionView> {
  return post('/refund');
}

export function openBillingPortal(): Promise<{
  readonly url: string;
  readonly expiresAt: string | null;
}> {
  return post('/portal');
}
