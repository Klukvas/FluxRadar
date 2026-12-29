// Fixtures and a fetch stub shared by the subscription screen's tests.

import { vi } from 'vitest';

import type {
  SubscriptionDetails,
  SubscriptionOffers,
  SubscriptionTierOffer,
  SubscriptionView,
} from './subscription-api';

export function offer(
  tier: SubscriptionTierOffer['tier'],
  overrides: Partial<SubscriptionTierOffer> = {},
) {
  const sizes: Readonly<Record<SubscriptionTierOffer['tier'], readonly [number, number]>> = {
    Monitor: [1, 10],
    Pro: [3, 30],
    Agency: [10, 100],
  };
  const [siteLimit, questionLimit] = sizes[tier];
  return {
    tier,
    priceMonthlyCents: { Monitor: 2900, Pro: 7900, Agency: 19900 }[tier],
    priceAnnualCents: { Monitor: 29000, Pro: 79000, Agency: 199000 }[tier],
    siteLimit,
    questionLimit,
    weeklyQuestions: 5,
    competitorLimit: 3,
    availableMonthly: true,
    availableAnnual: true,
    ...overrides,
  } satisfies SubscriptionTierOffer;
}

export const offers: SubscriptionOffers = {
  currency: 'USD',
  tiers: [offer('Monitor'), offer('Pro'), offer('Agency', { availableAnnual: false })],
  extraSite: {
    priceMonthlyCents: 1500,
    priceAnnualCents: 15000,
    availableMonthly: true,
    availableAnnual: false,
  },
};

export const terms = {
  renewalTermsVersion: 'monitoring-renewal-terms-v1',
  noticeVersion: 'notice-v1',
};

export function details(overrides: Partial<SubscriptionDetails> = {}): SubscriptionDetails {
  return {
    tier: 'Pro',
    billingPeriod: 'month',
    status: 'active',
    accessState: 'active',
    currentPeriodEnd: '2027-02-09T12:00:00.000Z',
    graceEndsAt: null,
    cancelAtPeriodEnd: false,
    siteLimit: 3,
    questionLimit: 30,
    extraSiteUnits: 0,
    pendingExtraSiteUnits: null,
    addonStatus: null,
    pendingTier: null,
    pendingChangeAt: null,
    planChangeLocked: false,
    canResume: false,
    refund: null,
    ...overrides,
  };
}

export function view(
  subscription: SubscriptionDetails | null,
  openCheckout: SubscriptionView['openCheckout'] = null,
) {
  return { terms, subscription, openCheckout } satisfies SubscriptionView;
}

export function envelope(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function refusal(status: number, code: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code, message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

/** Answers the two reads every load makes, and whatever the test's handler says for the rest. */
export function stubApi(
  current: () => SubscriptionView,
  handler: (call: Call) => Response | null = () => null,
) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: Call = {
        method: init?.method ?? 'GET',
        path: new URL(url).pathname,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      };
      calls.push(call);
      const special = handler(call);
      if (special !== null) return special;
      if (call.path === '/billing/prices') return envelope({ subscriptions: offers });
      return envelope(current());
    }),
  );
  return calls;
}
