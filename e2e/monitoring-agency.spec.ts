// An Agency account with ten monitored sites, in the browser: the sites list at the site limit,
// the "Add extra sites" link to the subscription screen, one site's results, its monthly reports
// and a branded PDF download. The API is a local fixture and every other origin is blocked. The
// reports payload is typed against the contracts package, so a change to its shape breaks this
// file before it breaks a customer. It is run by CI; every request the journey makes is routed,
// and anything else is recorded in `fixture.unexpected` and fails the test.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import type { AlertsListResponse } from '../packages/contracts/src/monitoring-alerts';
import type { MonthlyReportsResponse } from '../packages/contracts/src/monitoring-reports';
import type { SiteDashboardResponse } from '../packages/contracts/src/monitoring-results';
import type { MonitoringSitesResponse } from '../packages/contracts/src/monitoring-sites';
import type { SubscriptionOffers, SubscriptionView } from '../packages/contracts/src/subscription';

const API_URL = 'http://127.0.0.1:3310';
const APP_URL = 'http://127.0.0.1:4173';
const SITE_COUNT = 10;
const FIRST_SITE_ID = 'ms-agency-1';
const FIRST_SITE_HOST = 'clinic-1.example';
const DASHBOARD_FIXTURES = '../apps/api/src/monitoring/dashboard/fixtures';
const ALERT_FIXTURES = '../apps/api/src/monitoring/alerts/fixtures';
const REPORT_FIXTURES = '../apps/api/src/monitoring/reports/fixtures';
// The month of the sample list that has a PDF and a partial scan.
const PDF_MONTH_KEY = 'sm-2027-02-10';
const BRANDED_FILENAME = `report-${FIRST_SITE_HOST}-${PDF_MONTH_KEY}-en.pdf`;
// The first bytes of a PDF: the stub returns bytes, not a rendered report.
const PDF_BYTES = Buffer.from('%PDF-1.4\n% e2e stub\n%%EOF\n');

function readSample<T>(directory: string, fileName: string): T {
  return JSON.parse(
    readFileSync(fileURLToPath(new URL(`${directory}/${fileName}`, import.meta.url)), 'utf8'),
  ) as T;
}

const dashboardSample = readSample<SiteDashboardResponse>(
  DASHBOARD_FIXTURES,
  'site-dashboard.sample.json',
);
const reportsSample = readSample<MonthlyReportsResponse>(
  REPORT_FIXTURES,
  'reports-list.sample.json',
);

const alertsSample = readSample<AlertsListResponse>(ALERT_FIXTURES, 'alerts-list.sample.json');

const dashboard: SiteDashboardResponse = {
  ...dashboardSample,
  site: { ...dashboardSample.site, id: FIRST_SITE_ID, domain: `https://${FIRST_SITE_HOST}` },
};

// An Agency account's months carry its brand: the PDF is branded wherever it can be downloaded.
const reports: MonthlyReportsResponse = {
  ...reportsSample,
  site: { id: FIRST_SITE_ID, domain: `https://${FIRST_SITE_HOST}` },
  report: 'branded-pdf',
  items: reportsSample.items.map((item) => ({ ...item, branded: item.available })),
};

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
    report: tier === 'Monitor' ? 'none' : 'pdf',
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

const agencySubscription: SubscriptionDetails = {
  tier: 'Agency',
  billingPeriod: 'month',
  status: 'active',
  accessState: 'active',
  currentPeriodEnd: '2027-04-09T12:00:00.000Z',
  graceEndsAt: null,
  cancelAtPeriodEnd: false,
  siteLimit: SITE_COUNT,
  questionLimit: 100,
  extraSiteUnits: 0,
  pendingExtraSiteUnits: null,
  addonStatus: null,
  pendingTier: null,
  pendingChangeAt: null,
  planChangeLocked: false,
  canResume: false,
  refund: null,
};

const siteIds = Array.from({ length: SITE_COUNT }, (_unused, index) =>
  index === 0 ? FIRST_SITE_ID : `ms-agency-${index + 1}`,
);
const hostOfSite = (index: number): string => `clinic-${index + 1}.example`;

const sites: MonitoringSitesResponse = {
  access: { state: 'active', reason: null, accessEndsAt: agencySubscription.currentPeriodEnd },
  limits: {
    tier: 'Agency',
    siteLimit: SITE_COUNT,
    activeSites: SITE_COUNT,
    activationsUsed: SITE_COUNT,
    activationsAllowed: SITE_COUNT + 2,
    questionLimit: 100,
    competitorLimit: 10,
  },
  sites: siteIds.map((id, index) => ({
    id,
    siteProfileId: `profile-agency-${index + 1}`,
    name: `Clinic ${index + 1}`,
    domain: `https://${hostOfSite(index)}`,
    status: 'active',
    pausedReason: null,
    marketLanguage: 'en',
    activatedAt: '2027-01-12T09:00:00.000Z',
    pausedAt: null,
  })),
};

function json(route: Route, data: unknown, status = 200): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ success: status < 400, data: status < 400 ? data : null, error: null }),
  });
}

interface Fixture {
  readonly reads: string[];
  readonly writes: string[];
  readonly unexpected: string[];
}

async function installAgencyFixture(page: Page): Promise<Fixture> {
  const fixture: Fixture = { reads: [], writes: [], unexpected: [] };
  const subscriptionView: SubscriptionView = {
    terms: { renewalTermsVersion: 'monitoring-renewal-terms-v1', noticeVersion: 'notice-v1' },
    subscription: agencySubscription,
    openCheckout: null,
  };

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
    else if (path.startsWith('/monitoring/')) fixture.reads.push(path);

    if (path === '/auth/me') {
      return json(route, {
        accountId: 'account-agency',
        email: 'agency@example.test',
        emailVerified: true,
        onboarding: { status: 'completed' },
      });
    }
    if (path === '/profiles') {
      return json(
        route,
        siteIds.map((_id, index) => ({
          id: `profile-agency-${index + 1}`,
          name: `Clinic ${index + 1}`,
          domain: `https://${hostOfSite(index)}`,
        })),
      );
    }
    if (path === '/billing/prices') {
      return json(route, { monitoringEnabled: true, plans: [], subscriptions: offers });
    }
    if (path === '/monitoring/subscription' && method === 'GET') {
      return json(route, subscriptionView);
    }
    if (path === '/monitoring/sites' && method === 'GET') return json(route, sites);
    if (path === `/monitoring/sites/${FIRST_SITE_ID}/dashboard`) return json(route, dashboard);
    if (path === '/monitoring/alerts') {
      // The dashboard's "Open alerts" panel; the alerts are the API's own sample.
      return json(route, alertsSample);
    }
    if (path === `/monitoring/sites/${FIRST_SITE_ID}/actions`) {
      // The dashboard's "What to fix" panel; an empty list is enough for this journey.
      return json(route, {
        items: [],
        writable: true,
        draftsAvailable: true,
        draftsLeftThisMonth: 3,
        nextDraftSlotDate: null,
        displayTimeZone: 'UTC',
      });
    }
    if (path === `/monitoring/sites/${FIRST_SITE_ID}/reports`) return json(route, reports);
    if (path === `/monitoring/sites/${FIRST_SITE_ID}/reports/${PDF_MONTH_KEY}.pdf`) {
      return route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: {
          'content-disposition': `attachment; filename="${BRANDED_FILENAME}"`,
          // As the real server sends it: without this the browser hides the filename from the app.
          'access-control-expose-headers': 'Content-Disposition',
          'cache-control': 'private, no-store',
        },
        body: PDF_BYTES,
      });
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

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

// Polled: a window that has just opened is still growing to its size for a moment.
async function expectThumbSized(control: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const box = await control.boundingBox();
      return Math.min(box?.width ?? 0, box?.height ?? 0);
    })
    .toBeGreaterThanOrEqual(44);
}

test.describe('monitoring for an Agency account', () => {
  test('lists ten sites at the limit, offers extra sites, reads a dashboard and downloads a branded PDF', async ({
    page,
  }) => {
    const fixture = await installAgencyFixture(page);
    await page.goto('/monitoring');
    await dismissCookies(page);

    // The sites list: ten places, all in use.
    await expect(page.getByText('Agency plan: 10 of 10 sites in use.')).toBeVisible();
    await expect(page.getByRole('link', { name: /^Results of clinic-/ })).toHaveCount(SITE_COUNT);

    // At the limit the screen offers more places, on the subscription screen.
    await expect(page.getByText("You're using every site your plan includes.")).toBeVisible();
    await page.getByRole('link', { name: 'Add extra sites' }).click();
    await expect(page).toHaveURL(/\/monitoring\/subscription#subscription-extra-sites$/);
    await expect(page.getByRole('heading', { name: 'Extra sites', exact: true })).toBeVisible();

    // One site's results.
    await page.getByRole('link', { name: /Back to monitored sites/ }).click();
    await page.getByRole('link', { name: `Results of ${FIRST_SITE_HOST}` }).click();
    await expect(
      page.getByRole('heading', { name: 'Do AI assistants recommend you?' }),
    ).toBeVisible();

    // Its monthly reports: the sample months, newest first, with the scan of each.
    await page.getByRole('link', { name: 'Monthly reports', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Monthly reports', level: 2, exact: true }),
    ).toBeVisible();
    await expect(page.locator('[data-period]')).toHaveCount(reports.items.length);
    await expect(page.getByText('Monthly PDF reports are part of Pro and Agency.')).toHaveCount(0);
    const month = page.locator(`[data-period="${PDF_MONTH_KEY}"]`);
    await expect(month.getByText(/monthly cost limit was reached/)).toBeVisible();
    await expect(month.getByText('This PDF carries your brand.')).toBeVisible();
    await expect(month.getByRole('link', { name: /Open the scan report/ })).toHaveAttribute(
      'href',
      '/scans/scan_sample_2',
    );

    // The branded PDF arrives under the name the server chose.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      month.getByRole('button', { name: /^Download PDF \(English\)/ }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(BRANDED_FILENAME);
    // What was saved is the PDF's bytes, not an error page or an empty file.
    const savedPath = await download.path();
    expect(readFileSync(savedPath).subarray(0, 4).toString('latin1')).toBe('%PDF');
    await expect(
      page.getByRole('status').filter({ hasText: 'download has started' }),
    ).toBeVisible();

    expect(fixture.reads).toEqual(
      expect.arrayContaining([
        '/monitoring/sites',
        '/monitoring/subscription',
        `/monitoring/sites/${FIRST_SITE_ID}/dashboard`,
        `/monitoring/sites/${FIRST_SITE_ID}/reports`,
        `/monitoring/sites/${FIRST_SITE_ID}/reports/${PDF_MONTH_KEY}.pdf`,
      ]),
    );
    expect(fixture.writes).toEqual([]);
    expect(fixture.unexpected).toEqual([]);
  });

  test('keeps the sites list and the reports usable at a phone width', async ({ page }) => {
    const fixture = await installAgencyFixture(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/monitoring');
    await dismissCookies(page);
    const extraSites = page.getByRole('link', { name: 'Add extra sites' });
    await expect(extraSites).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectThumbSized(extraSites);

    await page.goto(`/monitoring/sites/${FIRST_SITE_ID}/reports`);
    await expect(page.locator('[data-period]')).toHaveCount(reports.items.length);
    await expectNoSidewaysScroll(page);
    // Every control is a thumb-sized target: the PDF buttons and the links to the scans.
    const buttons = page.getByRole('button', { name: /^Download PDF/ });
    expect(await buttons.count()).toBeGreaterThan(0);
    for (const button of await buttons.all()) await expectThumbSized(button);
    const scanLinks = page.getByRole('link', { name: /^Open the scan/ });
    expect(await scanLinks.count()).toBeGreaterThan(0);
    for (const link of await scanLinks.all()) await expectThumbSized(link);
    expect(fixture.unexpected).toEqual([]);
  });
});
