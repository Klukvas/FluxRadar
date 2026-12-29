// The public way into monitoring, in the browser: the pricing block, the landing, signing
// in, and the free visibility snapshot. The API is a stateful local fixture built from the
// API's own samples; every other origin is blocked.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page, type Route } from '@playwright/test';

import type { SnapshotState, SnapshotView } from '../packages/contracts/src/monitoring-snapshot';
import type { SubscriptionOffers } from '../packages/contracts/src/subscription';

const API_URL = 'http://127.0.0.1:3310';
const APP_URL = 'http://127.0.0.1:4173';
const DOMAIN = 'smile-clinic-kyiv.example';

function sample<T>(path: string): T {
  const url = new URL(`../apps/api/src/${path}`, import.meta.url);
  return JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as T;
}

const prices = sample<{ readonly subscriptions: SubscriptionOffers }>(
  'billing-http/fixtures/prices-monitoring.sample.json',
);
const { snapshot: completed } = sample<{ readonly snapshot: SnapshotView }>(
  'monitoring/snapshot/fixtures/snapshot.sample.json',
);

const queued: SnapshotView = {
  ...completed,
  status: 'queued',
  finishedAt: null,
  questions: completed.questions.map((question) => ({
    ...question,
    results: question.results.map((result) => ({ ...result, outcome: 'pending', position: null })),
  })),
  summary: { perEngine: [], namedInstead: [], citedDomains: [] },
};

interface FixtureOptions {
  /** Null stands for a deployment with monitoring off. */
  readonly offers: SubscriptionOffers | null;
  readonly isSignedIn?: boolean;
  /** Domains that have had their snapshot, shared between the accounts of one test. */
  readonly claims?: Map<string, string>;
}

function json(route: Route, data: unknown, status = 200): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data, error: null }),
  });
}

function refuse(route: Route, status: number, code: string, data: unknown = null): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ success: false, data, error: { code, message: code } }),
  });
}

const account = {
  accountId: 'account-e2e',
  email: 'owner@example.test',
  emailVerified: true,
  onboarding: { status: 'completed' },
};

async function installFixture(page: Page, options: FixtureOptions): Promise<void> {
  const claims = options.claims ?? new Map<string, string>();
  let isSignedIn = options.isSignedIn ?? false;
  let snapshot: SnapshotView | null = null;
  const state = (): SnapshotState => ({
    emailVerified: true,
    accountClaimed: snapshot !== null,
    snapshot,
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
    if (url.origin === APP_URL && request.method() === 'GET') return route.continue();
    if (url.origin !== API_URL) return route.abort('blockedbyclient');
    const path = url.pathname;
    const method = request.method();

    if (path === '/billing/prices') {
      return json(route, {
        ...prices,
        monitoringEnabled: options.offers !== null,
        subscriptions: options.offers,
      });
    }
    if (path === '/auth/login') {
      isSignedIn = true;
      return json(route, account);
    }
    if (path === '/auth/me') {
      return isSignedIn ? json(route, account) : refuse(route, 401, 'UNAUTHORIZED');
    }
    if (path === '/profiles') {
      return json(route, [
        { id: 'profile-e2e', name: 'Smile clinic', domain: `https://${DOMAIN}`, language: 'uk' },
      ]);
    }
    if (path === '/monitoring/subscription') {
      return json(route, {
        terms: { renewalTermsVersion: 'renewal-v1', noticeVersion: 'notice-v1' },
        subscription: null,
        openCheckout: null,
      });
    }
    if (path === '/monitoring/snapshot' && method === 'POST') {
      const claimedAt = claims.get(DOMAIN);
      if (claimedAt !== undefined) {
        return refuse(route, 409, 'SNAPSHOT_DOMAIN_USED', { claimedAt });
      }
      claims.set(DOMAIN, completed.createdAt);
      snapshot = queued;
      return json(route, { snapshot }, 202);
    }
    if (path === '/monitoring/snapshot') return json(route, state());
    if (path === `/monitoring/snapshot/${completed.id}`) {
      snapshot = completed;
      return json(route, { snapshot });
    }
    return refuse(route, 404, 'NOT_FOUND');
  });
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

async function askForSnapshot(page: Page): Promise<void> {
  await page.getByRole('checkbox', { name: /OpenAI and Perplexity/ }).check();
  await page.getByRole('button', { name: 'Get the snapshot' }).click();
}

const OFFER_HEADING = 'AI visibility monitoring';

test('pricing shows only the one-time plans while monitoring is off', async ({ page }) => {
  await installFixture(page, { offers: null });
  const answered = page.waitForResponse(`${API_URL}/billing/prices`);
  await page.goto('/pricing');
  await answered;
  await expect(page.getByRole('heading', { level: 3, name: 'Basic' })).toBeVisible();
  await expect(page.getByRole('heading', { name: OFFER_HEADING })).toHaveCount(0);
});

for (const width of [360, 1440]) {
  test(`goes from pricing to a snapshot result at ${width}px`, async ({ page, browser }) => {
    const claims = new Map<string, string>();
    await page.setViewportSize({ width, height: 900 });
    await installFixture(page, { offers: prices.subscriptions, claims });

    await page.goto('/pricing');
    await dismissCookies(page);
    await expect(page.getByRole('heading', { name: OFFER_HEADING })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.getByRole('link', { name: 'How monitoring works' }).click();

    await expect(page).toHaveURL(/\/monitoring\/ai-visibility/);
    await expect(
      page.getByRole('heading', { name: 'How AI visibility monitoring measures' }),
    ).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.getByRole('link', { name: 'Get a free snapshot' }).first().click();

    await page.locator('input[name="email"]').fill(account.email);
    await page.locator('input[name="password"]').fill('valid-password');
    await page.getByRole('dialog').locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/monitoring\/snapshot/);
    await askForSnapshot(page);
    await expect(page.locator('.snapshot-screen').getByRole('status')).toContainText(
      'Your snapshot is in the queue.',
    );
    // The next read, a few seconds later, finds it finished.
    await expect(page.getByText('Mentioned in 4 of 10 ChatGPT answers.')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('link', { name: 'Subscribe to monitoring' })).toBeVisible();
    await expectNoSidewaysScroll(page);

    // A second account asking about the same domain is told the date and nothing else.
    const context = await browser.newContext({
      baseURL: APP_URL,
      serviceWorkers: 'block',
      viewport: { width, height: 900 },
    });
    const second = await context.newPage();
    await installFixture(second, { offers: prices.subscriptions, claims, isSignedIn: true });
    await second.goto('/monitoring/snapshot');
    await dismissCookies(second);
    await askForSnapshot(second);
    await expect(
      second.getByText('This domain already had a free snapshot on 20 January 2027.'),
    ).toBeVisible();
    await expect(second.getByText(completed.brandName)).toHaveCount(0);
    await context.close();
  });
}
