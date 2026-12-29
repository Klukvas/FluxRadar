// The notification screens in the browser: the settings of a signed-in customer (toggles save,
// the Telegram block hides when the bot is not set up) and the public unsubscribe page that an
// email link opens with no session. The API is a local fixture; every other origin is blocked, and
// a request the fixture did not expect is recorded so the test fails by name. The settings payload
// is the sample the API package keeps, typed against the contracts package.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page, type Route } from '@playwright/test';

import type {
  NotificationSettingsView,
  UnsubscribeBody,
} from '../packages/contracts/src/monitoring-alerts';

const API_URL = 'http://127.0.0.1:3310';
const APP_URL = 'http://127.0.0.1:4173';
const FIXTURES = '../apps/api/src/monitoring/alerts/fixtures';
const TOKEN = 'k'.repeat(43);

const settingsSample = JSON.parse(
  readFileSync(
    fileURLToPath(new URL(`${FIXTURES}/notification-settings.sample.json`, import.meta.url)),
    'utf8',
  ),
) as NotificationSettingsView;

function json(route: Route, data: unknown, status = 200): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ success: status < 400, data: status < 400 ? data : null, error: null }),
  });
}

interface Write {
  readonly request: string;
  readonly body: unknown;
}

interface Fixture {
  readonly writes: Write[];
  readonly unexpected: string[];
}

interface FixtureOptions {
  readonly isSignedIn: boolean;
  readonly settings?: NotificationSettingsView;
}

async function installFixture(page: Page, options: FixtureOptions): Promise<Fixture> {
  let settings = options.settings ?? settingsSample;
  const fixture: Fixture = { writes: [], unexpected: [] };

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
    if (method !== 'GET') {
      fixture.writes.push({
        request: `${method} ${path}${url.search}`,
        body: request.postDataJSON() as unknown,
      });
    }

    if (options.isSignedIn && path === '/auth/me') {
      return json(route, {
        accountId: 'account-e2e',
        email: 'e2e@example.test',
        emailVerified: true,
        onboarding: { status: 'completed' },
      });
    }
    if (options.isSignedIn && path === '/profiles') return json(route, []);
    if (options.isSignedIn && path === '/billing/prices') {
      return json(route, { monitoringEnabled: true, plans: [], subscriptions: null });
    }
    if (options.isSignedIn && path === '/monitoring/notifications' && method === 'GET') {
      return json(route, settings);
    }
    if (options.isSignedIn && path === '/monitoring/notifications' && method === 'PUT') {
      settings = { ...settings, ...(request.postDataJSON() as Partial<NotificationSettingsView>) };
      return json(route, settings);
    }
    if (path === '/monitoring/unsubscribe' && method === 'POST') {
      const { kind } = request.postDataJSON() as UnsubscribeBody;
      return json(route, { unsubscribed: true, kind });
    }
    // The support widget in the page chrome asks for its status on every signed-in page.
    if (!(options.isSignedIn && path === '/support/status')) {
      fixture.unexpected.push(`${method} ${path}`);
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
  return fixture;
}

async function dismissCookies(page: Page): Promise<void> {
  const banner = page.getByRole('region', { name: 'Cookies & storage' });
  if (await banner.isVisible()) {
    await banner.getByRole('button', { name: 'Only necessary' }).click();
  }
}

test.describe('notification settings', () => {
  test('saves the toggles, the language and the time zone, and puts focus back on Save', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { isSignedIn: true });
    await page.goto('/monitoring/notifications');
    await dismissCookies(page);

    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Weekly digest' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Telegram messages' })).toBeVisible();

    await page.getByRole('checkbox', { name: 'Weekly digest' }).uncheck();
    await page
      .getByRole('combobox', { name: 'Language of emails and messages' })
      .selectOption('en');
    await page.getByRole('searchbox', { name: 'Search time zones' }).fill('london');
    await page.getByRole('combobox', { name: 'Time zone' }).selectOption('Europe/London');
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByText('Saved.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save' })).toBeFocused();
    expect(fixture.writes).toEqual([
      {
        request: 'PUT /monitoring/notifications',
        body: {
          timezone: 'Europe/London',
          notificationLanguage: 'en',
          digestEnabled: false,
          emailAlertsEnabled: true,
          telegramAlertsEnabled: true,
        },
      },
    ]);

    // What was saved is what the screen reads back.
    await page.reload();
    await dismissCookies(page);
    await expect(page.getByRole('checkbox', { name: 'Weekly digest' })).not.toBeChecked();
    await expect(page.getByRole('combobox', { name: 'Time zone' })).toHaveValue('Europe/London');
    expect(fixture.unexpected).toEqual([]);
  });

  test('hides the Telegram block when the bot is not set up', async ({ page }) => {
    const fixture = await installFixture(page, {
      isSignedIn: true,
      settings: {
        ...settingsSample,
        telegram: { configured: false, status: 'none', username: null },
      },
    });
    await page.goto('/monitoring/notifications');
    await dismissCookies(page);

    await expect(page.getByRole('checkbox', { name: 'Weekly digest' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Telegram messages' })).toHaveCount(0);
    await expect(page.locator('[data-block="telegram"]')).toHaveCount(0);
    expect(fixture.unexpected).toEqual([]);
  });
});

test.describe('the unsubscribe page', () => {
  test('confirms from a signed-out browser, with one POST and no session read', async ({
    page,
  }) => {
    const fixture = await installFixture(page, { isSignedIn: false });
    await page.goto(`/unsubscribe?token=${TOKEN}&kind=digest`);

    await expect(
      page.getByRole('heading', { name: 'Unsubscribe from the weekly digest' }),
    ).toBeVisible();
    // Opening the link changes nothing.
    expect(fixture.writes).toEqual([]);
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');

    await page.getByRole('button', { name: 'Unsubscribe' }).click();
    await expect(page.getByRole('heading', { name: 'You are unsubscribed.' })).toBeVisible();
    await expect(
      page.getByText('The weekly digest is turned off, by email and in Telegram.'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open notification settings' })).toHaveAttribute(
      'href',
      '/monitoring/notifications',
    );
    expect(fixture.writes).toEqual([
      {
        request: 'POST /monitoring/unsubscribe',
        body: { token: TOKEN, kind: 'digest' },
      },
    ]);
    // The token left the address once it was used, and the page never showed an email.
    expect(new URL(page.url()).search).toBe('');
    expect(page.url()).not.toContain(TOKEN);
    await expect(page.getByText(/@/)).toHaveCount(0);
    expect(fixture.unexpected).toEqual([]);
  });

  test('says an unusable link is not valid, with nothing to press', async ({ page }) => {
    const fixture = await installFixture(page, { isSignedIn: false });
    await page.goto('/unsubscribe?token=abc&kind=digest');
    await expect(
      page.getByRole('heading', { name: 'This unsubscribe link is not valid.' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Unsubscribe' })).toHaveCount(0);
    expect(fixture.writes).toEqual([]);
    expect(fixture.unexpected).toEqual([]);
  });
});
