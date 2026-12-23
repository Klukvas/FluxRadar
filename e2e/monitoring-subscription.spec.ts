// The subscription journey in the browser: choose a plan and pay, move to a bigger
// plan, cancel and resume. The API is a stateful local fixture; every other origin
// is blocked, so the payment provider is never reached. The fixture plays the part
// of the provider's confirmation by activating the subscription once a checkout was
// started, which is what the webhook does in production.

import { expect, test, type Page, type Route } from '@playwright/test';

import type { SubscriptionOffers, SubscriptionView } from '../packages/contracts/src/subscription';

const API_URL = 'http://127.0.0.1:3310';
const APP_URL = 'http://127.0.0.1:4173';
const PAYMENT_RETURN_URL = `${APP_URL}/monitoring/subscription?checkout=return`;

type SubscriptionDetails = NonNullable<SubscriptionView['subscription']>;

const offers: SubscriptionOffers = {
  currency: 'USD',
  tiers: (
    [
      ['Monitor', 2900, 29000, 1, 10],
      ['Pro', 7900, 79000, 3, 30],
      ['Agency', 19900, 199000, 10, 100],
    ] as const
  ).map(([tier, monthly, annual, siteLimit, questionLimit]) => ({
    tier,
    priceMonthlyCents: monthly,
    priceAnnualCents: annual,
    siteLimit,
    questionLimit,
    weeklyQuestions: 5,
    monthlyRotationQuestions: 5,
    claudeQuestions: 0,
    competitorLimit: 3,
    scanPlan: tier === 'Monitor' ? 'Basic' : 'Complete',
    report: 'pdf',
    availableMonthly: true,
    availableAnnual: true,
  })),
  extraSite: {
    priceMonthlyCents: 1500,
    priceAnnualCents: 15000,
    availableMonthly: true,
    availableAnnual: true,
  },
};

const terms = { renewalTermsVersion: 'monitoring-renewal-terms-v1', noticeVersion: 'notice-v1' };

function activeSubscription(overrides: Partial<SubscriptionDetails>): SubscriptionDetails {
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

function json(route: Route, data: unknown, status = 200): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ success: status < 400, data: status < 400 ? data : null, error: null }),
  });
}

interface Fixture {
  readonly requests: string[];
}

async function installSubscriptionFixture(page: Page): Promise<Fixture> {
  let subscription: SubscriptionDetails | null = null;
  let checkoutStarted = false;
  const requests: string[] = [];
  const view = (): SubscriptionView => ({ terms, subscription, openCheckout: null });

  await page.context().routeWebSocket('**/*', async (socket) => {
    if (new URL(socket.url()).origin === 'ws://127.0.0.1:4173') {
      socket.connectToServer();
      return;
    }
    await socket.close();
  });
  await page.context().route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === APP_URL && request.method() === 'GET') {
      await route.continue();
      return;
    }
    if (url.origin !== API_URL) {
      await route.abort('blockedbyclient');
      return;
    }
    const path = url.pathname;
    const method = request.method();
    if (method !== 'GET') requests.push(`${method} ${path}`);

    if (path === '/auth/me') {
      return json(route, {
        accountId: 'account-e2e',
        email: 'e2e@example.test',
        emailVerified: true,
        onboarding: { status: 'completed' },
      });
    }
    if (path === '/profiles') return json(route, []);
    if (path === '/billing/prices') {
      return json(route, { monitoringEnabled: true, plans: [], subscriptions: offers });
    }
    if (path === '/monitoring/subscription' && method === 'GET') {
      // Opening the screen again after the payment page is when the confirmation has arrived.
      if (checkoutStarted && subscription === null) {
        subscription = activeSubscription({});
      }
      return json(route, view());
    }
    if (path === '/monitoring/subscription/checkout') {
      checkoutStarted = true;
      return json(
        route,
        {
          reference: 'ref-e2e',
          checkoutUrl: PAYMENT_RETURN_URL,
          expiresAt: '2027-01-11T00:00:00.000Z',
        },
        201,
      );
    }
    if (path === '/monitoring/subscription/plan' && subscription !== null) {
      const { tier } = request.postDataJSON() as { tier: SubscriptionDetails['tier'] };
      const offer = offers.tiers.find((entry) => entry.tier === tier);
      subscription = {
        ...subscription,
        tier,
        siteLimit: offer?.siteLimit ?? subscription.siteLimit,
        questionLimit: offer?.questionLimit ?? subscription.questionLimit,
      };
      return json(route, view());
    }
    if (path === '/monitoring/subscription/cancel' && subscription !== null) {
      subscription = {
        ...subscription,
        status: 'scheduled_cancel',
        cancelAtPeriodEnd: true,
        canResume: true,
      };
      return json(route, view());
    }
    if (path === '/monitoring/subscription/resume' && subscription !== null) {
      subscription = {
        ...subscription,
        status: 'active',
        cancelAtPeriodEnd: false,
        canResume: false,
      };
      return json(route, view());
    }
    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        data: null,
        error: { code: 'TEST_ERROR', message: `unexpected API request: ${method} ${path}` },
      }),
    });
  });
  return { requests };
}

async function dismissCookies(page: Page): Promise<void> {
  const banner = page.getByRole('region', { name: 'Cookies & storage' });
  if (await banner.isVisible()) {
    await banner.getByRole('button', { name: 'Only necessary' }).click();
  }
}

test.describe('monitoring subscription journey', () => {
  test('subscribes, moves to a bigger plan, cancels and resumes', async ({ page }) => {
    const fixture = await installSubscriptionFixture(page);
    await page.goto('/monitoring/subscription');
    await dismissCookies(page);

    // The terms sit next to the price, and nothing is sent before the consent is given.
    await page.getByRole('button', { name: 'Pro: Choose' }).click();
    await expect(page.getByText('You pay $79 every month', { exact: false })).toBeVisible();
    await expect(page.getByText('renews automatically', { exact: false })).toBeVisible();
    await expect(page.getByText('Prices are in US dollars', { exact: false })).toBeVisible();
    const pay = page.getByRole('button', { name: 'Continue to payment' });
    await expect(pay).toBeDisabled();
    await page.getByRole('checkbox', { name: /start right away/ }).check();
    await pay.click();

    // Back from the payment page the subscription is active.
    await expect(page.getByText('Pro, Monthly')).toBeVisible();
    expect(fixture.requests).toContain('POST /monitoring/subscription/checkout');

    await page.getByRole('combobox', { name: 'New plan' }).selectOption('Agency');
    await page.getByRole('button', { name: 'Change plan' }).click();
    // A bigger plan is charged at once, so nothing is sent until the price is confirmed.
    await expect(page.getByText('Switch to Agency now? It costs $199 per month.')).toBeVisible();
    await expect(
      page.getByText('You pay the difference for the rest of this period right now', {
        exact: false,
      }),
    ).toBeVisible();
    expect(fixture.requests).not.toContain('POST /monitoring/subscription/plan');
    await page.getByRole('button', { name: 'Switch to Agency and pay' }).click();
    await expect(page.getByText('Agency, Monthly')).toBeVisible();
    await expect(page.getByText('Up to 10 sites and 100 questions.')).toBeVisible();

    await page.getByRole('button', { name: 'Cancel subscription' }).click();
    await page.getByRole('button', { name: 'Yes, cancel' }).click();
    await expect(page.getByText('Cancelled, still active')).toBeVisible();
    await expect(page.getByText('Monitoring keeps working until', { exact: false })).toBeVisible();

    await page.getByRole('button', { name: 'Resume subscription' }).click();
    await expect(page.getByText('Renews automatically on', { exact: false })).toBeVisible();
    expect(fixture.requests).toEqual([
      'POST /monitoring/subscription/checkout',
      'POST /monitoring/subscription/plan',
      'POST /monitoring/subscription/cancel',
      'POST /monitoring/subscription/resume',
    ]);
  });

  test('keeps the screen usable at a phone width', async ({ page }) => {
    await installSubscriptionFixture(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/monitoring/subscription');
    await dismissCookies(page);
    await expect(page.getByRole('button', { name: 'Pro: Choose' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    // The rule that sets the touch-target height, not a measured box, which the page zoom rounds.
    const minHeight = await page
      .getByRole('button', { name: 'Pro: Choose' })
      .evaluate((button) => getComputedStyle(button).minHeight);
    expect(minHeight).toBe('44px');
  });
});
