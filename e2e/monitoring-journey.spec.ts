// The monitoring journey in the browser, from the first payment to the results:
// subscribe, add a site, look at its questions, read the dashboard with data and
// one question's answers, change plan and cancel. The API is a stateful local
// fixture; every other origin is blocked. The results payloads are the samples the
// API package keeps, and they are typed against the contracts package, so a change
// to the response shape breaks this file before it breaks a customer.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page, type Route } from '@playwright/test';

import type {
  QuestionDetailResponse,
  SiteDashboardResponse,
} from '../packages/contracts/src/monitoring-results';
import type { AlertsListResponse } from '../packages/contracts/src/monitoring-alerts';
import type { SubscriptionOffers, SubscriptionView } from '../packages/contracts/src/subscription';

const API_URL = 'http://127.0.0.1:3310';
const APP_URL = 'http://127.0.0.1:4173';
const PAYMENT_RETURN_URL = `${APP_URL}/monitoring/subscription?checkout=return`;
const SITE_ID = 'ms-e2e';
const PROFILE_ID = 'profile-e2e';
const SITE_DOMAIN = 'https://smile-clinic-kyiv.example';
const SITE_HOST = 'smile-clinic-kyiv.example';
const FIXTURES = '../apps/api/src/monitoring/dashboard/fixtures';
const ALERT_FIXTURES = '../apps/api/src/monitoring/alerts/fixtures';

function readSample<T>(fileName: string, folder: string = FIXTURES): T {
  return JSON.parse(
    readFileSync(fileURLToPath(new URL(`${folder}/${fileName}`, import.meta.url)), 'utf8'),
  ) as T;
}

const dashboardSample = readSample<SiteDashboardResponse>('site-dashboard.sample.json');
const questionSample = readSample<QuestionDetailResponse>('question-detail.sample.json');
const alertsSample = readSample<AlertsListResponse>('alerts-list.sample.json', ALERT_FIXTURES);
// The samples carry their own ids; the journey's site has the id the fixture handed out.
const dashboard: SiteDashboardResponse = {
  ...dashboardSample,
  site: { ...dashboardSample.site, id: SITE_ID, domain: SITE_DOMAIN },
};
const firstQuestion = dashboard.questions[0];
if (firstQuestion === undefined) throw new Error('The dashboard sample has no question.');
const QUESTION_ID = firstQuestion.questionId;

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

function monitoredSite(activatedAt: string) {
  return {
    id: SITE_ID,
    siteProfileId: PROFILE_ID,
    name: 'Smile Clinic',
    domain: SITE_DOMAIN,
    status: 'active',
    pausedReason: null,
    marketLanguage: 'en',
    activatedAt,
    pausedAt: null,
  };
}

interface Fixture {
  readonly writes: string[];
  readonly reads: string[];
  readonly unexpected: string[];
}

async function installJourneyFixture(page: Page): Promise<Fixture> {
  let subscription: SubscriptionDetails | null = null;
  let checkoutStarted = false;
  let activatedAt: string | null = null;
  const fixture: Fixture = { writes: [], reads: [], unexpected: [] };
  const view = (): SubscriptionView => ({ terms, subscription, openCheckout: null });
  const sitesView = () => ({
    access:
      subscription === null
        ? { state: 'none', reason: 'no-subscription', accessEndsAt: null }
        : { state: 'active', reason: null, accessEndsAt: subscription.currentPeriodEnd },
    limits:
      subscription === null
        ? null
        : {
            tier: subscription.tier,
            siteLimit: subscription.siteLimit,
            activeSites: activatedAt === null ? 0 : 1,
            activationsUsed: activatedAt === null ? 0 : 1,
            activationsAllowed: 3,
            questionLimit: subscription.questionLimit,
            competitorLimit: 3,
          },
    sites: activatedAt === null ? [] : [monitoredSite(activatedAt)],
  });
  const questionsView = () => ({
    site: {
      id: SITE_ID,
      name: 'Smile Clinic',
      domain: SITE_DOMAIN,
      status: 'active',
      marketLanguage: 'en',
    },
    access: { state: 'active', reason: null },
    limits: {
      questionLimit: subscription?.questionLimit ?? 30,
      countedQuestions: dashboard.questions.length,
      priorityLimit: 10,
      countedPriority: 2,
      allAskedWeekly: false,
      generationsAllowed: 2,
      generationsUsed: 0,
      pausedQuestions: 0,
    },
    detectedNiche: null,
    questions: dashboard.questions.map((question, index) => ({
      id: question.questionId,
      text: question.text,
      language: 'en',
      source: 'custom',
      templateKey: null,
      status: question.status,
      isPriority: question.isPriority,
      priorityRank: index + 1,
      createdAt: '2027-01-02T10:00:00.000Z',
      disabledAt: null,
    })),
  });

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
    if (method !== 'GET') fixture.writes.push(`${method} ${path}`);
    else if (path.startsWith('/monitoring/sites/')) fixture.reads.push(path);

    if (path === '/auth/me') {
      return json(route, {
        accountId: 'account-e2e',
        email: 'e2e@example.test',
        emailVerified: true,
        onboarding: { status: 'completed' },
      });
    }
    if (path === '/profiles') {
      return json(route, [{ id: PROFILE_ID, name: 'Smile Clinic', domain: SITE_DOMAIN }]);
    }
    if (path === '/billing/prices') {
      return json(route, { monitoringEnabled: true, plans: [], subscriptions: offers });
    }
    if (path === '/monitoring/subscription' && method === 'GET') {
      // Opening the screen again after the payment page is when the confirmation has arrived.
      if (checkoutStarted && subscription === null) subscription = activeSubscription({});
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
    if (path === '/monitoring/sites' && method === 'GET') return json(route, sitesView());
    if (path === '/monitoring/sites' && method === 'POST' && subscription !== null) {
      activatedAt = '2027-01-12T09:00:00.000Z';
      return json(route, monitoredSite(activatedAt), 201);
    }
    if (activatedAt !== null && path === `/monitoring/sites/${SITE_ID}/questions`) {
      return json(route, questionsView());
    }
    if (activatedAt !== null && path === `/monitoring/sites/${SITE_ID}/dashboard`) {
      return json(route, dashboard);
    }
    if (activatedAt !== null && path === '/monitoring/alerts') {
      // The dashboard's "Open alerts" panel; the site's alerts are the API's own sample.
      return json(route, alertsSample);
    }
    if (activatedAt !== null && path === `/monitoring/sites/${SITE_ID}/actions`) {
      // The dashboard's "What to fix" panel; an empty list is enough for the journey.
      return json(route, {
        items: [],
        writable: true,
        draftsAvailable: true,
        draftsLeftThisMonth: 3,
        nextDraftSlotDate: null,
        displayTimeZone: 'UTC',
      });
    }
    if (
      activatedAt !== null &&
      path === `/monitoring/sites/${SITE_ID}/questions/${QUESTION_ID}/results`
    ) {
      return json(route, {
        ...questionSample,
        question: { ...questionSample.question, id: QUESTION_ID },
      } satisfies QuestionDetailResponse);
    }
    // The support widget in the page chrome asks for its status on every page; it is not monitoring.
    if (path !== '/support/status') fixture.unexpected.push(`${method} ${path}`);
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
  return fixture;
}

async function dismissCookies(page: Page): Promise<void> {
  const banner = page.getByRole('region', { name: 'Cookies & storage' });
  if (await banner.isVisible()) {
    await banner.getByRole('button', { name: 'Only necessary' }).click();
  }
}

test.describe('monitoring journey', () => {
  test('subscribes, adds a site, reads its results and answers, changes plan and cancels', async ({
    page,
  }) => {
    const fixture = await installJourneyFixture(page);
    await page.goto('/monitoring/subscription');
    await dismissCookies(page);

    await page.getByRole('button', { name: 'Pro: Choose' }).click();
    await page.getByRole('checkbox', { name: /start right away/ }).check();
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await expect(page.getByText('Pro, Monthly')).toBeVisible();

    // Add the site: the subscription is active, so the form is open.
    await page.getByRole('link', { name: /Back to monitored sites/ }).click();
    await page.getByRole('button', { name: 'Start monitoring' }).click();
    await expect(page.getByText(SITE_HOST).first()).toBeVisible();
    expect(fixture.writes).toContain('POST /monitoring/sites');

    // The questions of the site.
    await page.getByRole('link', { name: `Questions of ${SITE_HOST}` }).click();
    await expect(page.getByText(firstQuestion.text)).toBeVisible();

    // The results: the answer to "do they recommend me" first, every figure with its engine and period.
    await page.getByRole('link', { name: 'Back to sites' }).click();
    await page.getByRole('link', { name: `Results of ${SITE_HOST}` }).click();
    await expect(
      page.getByRole('heading', { name: 'Do AI assistants recommend you?' }),
    ).toBeVisible();
    const headline = page.locator('[data-metric="headline"]');
    await expect(headline).toContainText('ChatGPT + Perplexity');
    await expect(headline).toContainText('28 Dec 2026 – 24 Jan 2027, rolling 4 weeks');
    await expect(headline).toContainText('38%');
    await expect(page.locator('[data-engine="gemini"]')).toContainText(
      'Model knowledge, no web search',
    );
    await expect(
      page.locator('.dash-notice', { hasText: '21 of 25 questions were asked' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Who AI recommends instead' })).toBeVisible();
    await expect(page.getByText('Dentalux').first()).toBeVisible();
    await expect(
      page.getByRole('img', { name: 'Share of answers that name you, by week' }),
    ).toBeVisible();
    // The week without a finished check is a gap on the chart, not a 0% point.
    await expect(page.locator('[data-gap="2026-W51"]')).toHaveCount(1);
    await expect(page.getByText(/Gemini switched from gemini-3\.7-flash/)).toBeVisible();
    // Open alerts only: the one the API sent as closed is not drawn, and none is called fixed.
    const alerts = page.getByRole('region', { name: 'Open alerts' });
    await expect(alerts.getByRole('listitem')).toHaveCount(3);
    await expect(alerts).toContainText('Our weekly check was blocked (HTTP 403)');
    await expect(alerts).not.toContainText(/fixed|got slower/i);
    // A directory the site only links to is "Linked from your site", never "found".
    await expect(
      page.locator('[data-presence="linked-from-site"]').getByText('Linked from your site'),
    ).toBeVisible();

    // One question: the answers, the model and the sources as safe external links.
    await page.getByRole('link', { name: `Answers and sources: ${firstQuestion.text}` }).click();
    await expect(page.getByRole('heading', { level: 3, name: firstQuestion.text })).toBeVisible();
    const citation = page.getByRole('link', { name: /Dental implants in Kyiv/ }).first();
    await expect(citation).toHaveAttribute('href', 'https://smile-clinic-kyiv.example/implants');
    await expect(citation).toHaveAttribute('target', '_blank');
    await expect(citation).toHaveAttribute('rel', 'noopener noreferrer');
    expect(fixture.reads).toEqual(
      expect.arrayContaining([
        `/monitoring/sites/${SITE_ID}/questions`,
        `/monitoring/sites/${SITE_ID}/dashboard`,
        `/monitoring/sites/${SITE_ID}/questions/${QUESTION_ID}/results`,
      ]),
    );

    // Back to the billing screen: change plan, then cancel.
    await page.getByRole('link', { name: /Back to results/ }).click();
    await page.getByRole('link', { name: 'Back to sites' }).click();
    await page.getByRole('link', { name: 'Subscription and billing' }).click();
    await page.getByRole('combobox', { name: 'New plan' }).selectOption('Agency');
    await page.getByRole('button', { name: 'Change plan' }).click();
    await page.getByRole('button', { name: 'Switch to Agency and pay' }).click();
    await expect(page.getByText('Agency, Monthly')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel subscription' }).click();
    await page.getByRole('button', { name: 'Yes, cancel' }).click();
    await expect(page.getByText('Cancelled, still active')).toBeVisible();

    expect(fixture.writes).toEqual([
      'POST /monitoring/subscription/checkout',
      'POST /monitoring/sites',
      'POST /monitoring/subscription/plan',
      'POST /monitoring/subscription/cancel',
    ]);
    expect(fixture.unexpected).toEqual([]);
  });

  test('keeps the results and the question usable at a phone width', async ({ page }) => {
    const fixture = await installJourneyFixture(page);
    // The sites list needs the site to exist: subscribe through the fixture's own endpoints.
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/monitoring/subscription');
    await dismissCookies(page);
    await page.getByRole('button', { name: 'Pro: Choose' }).click();
    await page.getByRole('checkbox', { name: /start right away/ }).check();
    await page.getByRole('button', { name: 'Continue to payment' }).click();
    await expect(page.getByText('Pro, Monthly')).toBeVisible();
    await page.getByRole('link', { name: /Back to monitored sites/ }).click();
    await page.getByRole('button', { name: 'Start monitoring' }).click();
    await page.getByRole('link', { name: `Results of ${SITE_HOST}` }).click();
    await expect(
      page.getByRole('heading', { name: 'Do AI assistants recommend you?' }),
    ).toBeVisible();

    await expect(page.getByRole('heading', { name: 'What to fix' })).toBeVisible();
    await expectNoSidewaysScroll(page);
    const chart = page.getByRole('img', { name: 'Share of answers that name you, by week' });
    await chart.scrollIntoViewIfNeeded();
    await expectNoSidewaysScroll(page);
    // Opened, the table that replaces the chart stays inside the screen too.
    await page.getByText('Show the chart as a table').click();
    await expect(
      page.getByRole('table', { name: 'Share of answers that name you, by week' }),
    ).toBeVisible();
    await expectNoSidewaysScroll(page);

    await page.getByRole('link', { name: `Answers and sources: ${firstQuestion.text}` }).click();
    await expect(page.getByRole('heading', { level: 3, name: firstQuestion.text })).toBeVisible();
    await expectNoSidewaysScroll(page);
    expect(fixture.unexpected).toEqual([]);
  });
});

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}
