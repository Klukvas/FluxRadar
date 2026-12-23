// Browser checks for the customer paths that cross the application boundary.
// The API is a stateful local fixture; every other origin is blocked so consent,
// analytics, payment and provider scripts cannot perform a real side effect.

import { expect, test, type Page, type Route } from '@playwright/test';

const API_ORIGIN = 'http://127.0.0.1:3310';
const EMAIL = 'owner@example.test';

function response(route: Route, data: unknown, status = 200): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({ success: status < 400, data: status < 400 ? data : null, error: null }),
  });
}

function failure(route: Route, status: number, message: string): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify({
      success: false,
      data: null,
      error: { code: 'TEST_ERROR', message },
    }),
  });
}

async function isolate(
  page: Page,
  appOrigin: string,
  api: (route: Route) => Promise<void>,
): Promise<void> {
  await page.context().routeWebSocket('**/*', async (socket) => {
    if (new URL(socket.url()).origin === appOrigin) socket.connectToServer();
    else await socket.close();
  });
  await page.context().route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === appOrigin && route.request().method() === 'GET') {
      await route.continue();
      return;
    }
    if (url.origin === API_ORIGIN) {
      await api(route);
      return;
    }
    await route.abort('blockedbyclient');
  });
}

async function dismissCookies(page: Page): Promise<void> {
  const banner = page.getByRole('region', { name: 'Cookies & storage' });
  if (await banner.isVisible()) {
    await banner.getByRole('button', { name: 'Only necessary' }).click();
  }
}

test.describe('critical customer journeys', () => {
  test('registration surfaces an email provider failure without claiming delivery', async ({
    page,
    baseURL,
  }) => {
    await isolate(page, new URL(baseURL ?? '').origin, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/auth/me') return failure(route, 401, 'session required');
      if (path === '/auth/google/status') return response(route, { enabled: false });
      if (path === '/auth/register') {
        return response(
          route,
          {
            accountId: 'account-e2e',
            email: EMAIL,
            emailVerified: false,
            emailVerification: { status: 'provider-error' },
          },
          201,
        );
      }
      if (path === '/profiles') return response(route, []);
      return failure(route, 404, `unexpected API request: ${path}`);
    });

    await page.goto('/login?lang=en');
    await dismissCookies(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Create an account' }).click();
    await dialog.getByRole('textbox', { name: 'Email' }).fill(EMAIL);
    await dialog.locator('input[name="password"]').fill('valid-password');
    await dialog.getByRole('button', { name: 'Create account' }).click();

    await expect(
      page.getByText('The confirmation email could not be delivered. Try again later.'),
    ).toBeVisible();
    await expect(page.getByText(`we sent a link to ${EMAIL}`, { exact: false })).toHaveCount(0);
    await page.screenshot({ path: '.agent-tmp/email-provider-failure.png', fullPage: true });
  });

  test('retries a temporary session bootstrap failure and returns to a usable home screen', async ({
    page,
    baseURL,
  }) => {
    let sessionReads = 0;
    await isolate(page, new URL(baseURL ?? '').origin, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/auth/me') {
        sessionReads += 1;
        return sessionReads === 1
          ? failure(route, 503, 'FluxRadar is temporarily unavailable. Try again in a moment.')
          : failure(route, 401, 'session required');
      }
      return failure(route, 404, `unexpected API request: ${path}`);
    });

    await page.goto('/');
    // The home page is public, so a failed session read no longer replaces it
    // with a full-screen "unavailable" window: the page stays usable and a
    // notice with a retry sits above it.
    await expect(
      page.getByText('Your session could not be checked. This public page is available.'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?lang=en');
    await expect(page.locator('.home__account-bar')).toHaveCount(0);
    await expect(page.locator('.menubar')).not.toContainText(/My sites|Reports|Integrations/);
    // The consent bar is a bottom strip a first-time visitor answers first; this
    // test dismisses it so it cannot cover the notice's control.
    await dismissCookies(page);
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(
      page.getByText('Your session could not be checked. This public page is available.'),
    ).toHaveCount(0);
    await expect(
      page.getByRole('heading', {
        name: 'Does ChatGPT recommend your business or your competitors?',
      }),
    ).toBeVisible();
    expect(sessionReads).toBeGreaterThanOrEqual(2);
  });
  // The link in a purchase or sign-in email. A spent one must say so where the
  // visitor can sign in, and the token must not stay in the address bar.
  test('a sign-in link that no longer works opens the sign-in dialog and says why', async ({
    page,
    baseURL,
  }) => {
    const calls: string[] = [];
    await isolate(page, new URL(baseURL ?? '').origin, async (route) => {
      const path = new URL(route.request().url()).pathname;
      calls.push(`${route.request().method()} ${path}`);
      if (path === '/auth/sign-in-link/consume')
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            data: null,
            error: { code: 'SIGN_IN_LINK_INVALID', message: 'used' },
          }),
        });
      if (path === '/auth/me') return failure(route, 401, 'session required');
      return failure(route, 404, `unexpected API request: ${path}`);
    });

    await page.goto('/scans/paid-scan?sign_in_token=used-token-value-123');
    await expect(
      page.getByText(/That sign-in link has expired or has already been used/),
    ).toBeVisible();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(new URL(page.url()).search).not.toContain('sign_in_token');
    // The link is spent before the session is read (other widgets' calls aside).
    expect(calls.filter((call) => call.includes('/auth/')).slice(0, 2)).toEqual([
      'POST /auth/sign-in-link/consume',
      'GET /auth/me',
    ]);
  });

  // The ad's promise, "a report from $39, no subscription": a visitor buys Basic
  // from the pricing cards with a site and an email, and no registration form.
  for (const entry of ['/', '/example-report']) {
    test('a visitor buys Basic with a fresh site and email from ' + entry, async ({
      page,
      baseURL,
    }, testInfo) => {
      const profile = {
        id: 'profile-e2e',
        name: 'shop.example.com',
        domain: 'https://shop.example.com',
      };
      const checkoutUrl = 'https://checkout.creem.example/ch_e2e';
      const writes: string[] = [];
      await isolate(page, new URL(baseURL ?? '').origin, async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (request.method() !== 'GET') writes.push(`${request.method()} ${path}`);
        if (path === '/auth/me') return failure(route, 401, 'session required');
        if (path === '/billing/prices')
          return response(route, {
            plans: [
              { plan: 'Basic', priceUsd: 39, currency: 'USD', available: true },
              { plan: 'Complete', priceUsd: 87, currency: 'USD', available: true },
            ],
          });
        if (path === '/auth/guest')
          return response(
            route,
            { accountId: 'guest-e2e', email: EMAIL, emailVerified: false, internalFreeAccess: false },
            201,
          );
        if (path === '/profiles/resolve') {
          expect(request.postDataJSON()).toEqual({ domain: profile.domain });
          return response(route, { profile, created: true }, 201);
        }
        if (path.endsWith('/reachability'))
          return response(route, {
            state: 'reachable',
            checkedAt: new Date().toISOString(),
            canPurchase: true,
          });
        if (path === '/profiles/suggestions')
          return response(route, { offerings: 'Handmade ceramic mugs for cafes' });
        if (path === `/profiles/${profile.id}`)
          return response(route, { ...profile, scanConfigVersion: 1 });
        if (path === '/billing/checkout-session')
          return response(
            route,
            {
              reference: 'frcs_e2e',
              sessionId: 'ch_e2e',
              checkoutUrl,
              plan: 'Basic',
              amount: 3900,
              currency: 'USD',
              mode: 'test',
              expiresAt: null,
            },
            201,
          );
        return response(route, null);
      });

      await page.goto(entry);
      await dismissCookies(page);
      const button = entry === '/' ? 'Start with Basic' : 'Get my Basic report · $39';
      await page.getByRole('button', { name: button, exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Basic report' });
      await expect(
        dialog.getByText('$39 for one report on one site. No subscription.'),
      ).toBeVisible();
      await expect(dialog.getByLabel('Your website')).toHaveValue('');
      await expect(dialog).not.toContainText('bloom-nails.example');
      await dialog.getByLabel('Your website').fill('shop.example.com');
      await dialog.getByLabel('Email for the report').fill(EMAIL);
      await dialog.getByRole('button', { name: 'Continue' }).click();

      await expect(dialog.getByRole('textbox', { name: /What does your business do/ })).toHaveValue(
        'Handmade ceramic mugs for cafes',
      );
      const pay = dialog.getByRole('button', { name: 'Pay $39 and start' });
      await expect(pay).toBeEnabled();
      await page.screenshot({ path: testInfo.outputPath('express-basic-confirm.png') });
      const leaving = page.waitForRequest(checkoutUrl);
      await pay.click();
      await leaving;
      expect(writes).toEqual([
        'POST /auth/guest',
        'POST /profiles/resolve',
        'POST /profiles/profile-e2e/reachability',
        'POST /profiles/suggestions',
        'PATCH /profiles/profile-e2e',
        'POST /billing/checkout-session',
      ]);
    });
  }

  test('a signed-in owner buys Basic from a Free report for the saved site', async ({
    page,
    baseURL,
  }) => {
    const profile = {
      id: 'profile-e2e',
      name: 'Shop',
      domain: 'https://shop.example.com',
      offerings: 'Handmade mugs',
    };
    const scan = {
      id: 'free-e2e',
      profileId: profile.id,
      domain: profile.domain,
      plan: 'Free',
      status: 'Completed',
      createdAt: '2026-12-10T00:00:00Z',
      scope: { includeSubdomains: false },
      progress: { completedModules: 1, totalModules: 1 },
      modules: [],
    };
    await isolate(page, new URL(baseURL ?? '').origin, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/auth/me')
        return response(route, { accountId: 'owner-e2e', email: EMAIL, emailVerified: true });
      if (path === '/profiles') return response(route, [profile]);
      if (path === '/scans/free-e2e') return response(route, scan);
      if (path.endsWith('/dashboard'))
        return response(route, {
          scan,
          overall: {
            score: 40,
            scoreMax: 40,
            verdict: 'normal',
            weightedCoverage: 1,
            moduleWeights: [],
          },
          modules: [],
          geoObservations: [],
        });
      if (path.endsWith('/issues/summary')) return response(route, { totalOpen: 0, groups: [] });
      if (path.endsWith('/issues')) return response(route, []);
      if (path === '/billing/prices')
        return response(route, { plans: [{ plan: 'Basic', available: true, priceUsd: 39 }] });
      if (path.endsWith('/reachability'))
        return response(route, {
          state: 'reachable',
          checkedAt: new Date().toISOString(),
          canPurchase: true,
        });
      if (path === '/profiles/profile-e2e') return response(route, profile);
      if (path === '/billing/checkout-session')
        return response(
          route,
          {
            reference: 'frcs_e2e',
            sessionId: 'ch_e2e',
            checkoutUrl: 'https://checkout.creem.example/ch_e2e',
            plan: 'Basic',
            amount: 3900,
            currency: 'USD',
            mode: 'test',
            expiresAt: null,
          },
          201,
        );
      return response(route, null);
    });
    await page.goto('/scans/free-e2e');
    await dismissCookies(page);
    await page.getByRole('button', { name: 'Basic · $39 one-time' }).click();
    const dialog = page.getByRole('dialog', { name: 'Basic report' });
    await expect(dialog.getByRole('textbox', { name: /What does your business do/ })).toHaveValue(
      profile.offerings,
    );
    await expect(dialog.getByLabel('Your website')).toHaveCount(0);
    await expect(dialog.getByLabel('Email for the report')).toHaveCount(0);
    await expect(dialog.getByText('AI ACTION PLAN · ON REQUEST')).toBeVisible();
    const checkout = page.waitForRequest(
      (req) =>
        req.method() === 'POST' && new URL(req.url()).pathname === '/billing/checkout-session',
    );
    await dialog.getByRole('button', { name: 'Pay $39 and start' }).click();
    expect((await checkout).postDataJSON()).toMatchObject({
      siteProfileId: profile.id,
      plan: 'Basic',
    });
    await expect(dialog).toHaveCount(0);
  });
});

for (const viewport of [{ width: 375, height: 812 }, { width: 1440, height: 900 }]) {
  for (const path of ['/pricing', '/geo-audit', '/example-report']) {
    test(`free check returns focus to its opener on ${path} at ${viewport.width}px`, async ({
      page,
      baseURL,
    }) => {
      await page.setViewportSize(viewport);
      await isolate(page, new URL(baseURL ?? '').origin, async (route) =>
        failure(route, 401, 'Session required'),
      );
      const entry = path + '?from=offer#details';
      await page.goto(entry);
      await dismissCookies(page);
      const name = path === '/pricing' ? 'Email me a free check link' : 'Check my site for free';
      const opener = page.getByRole('button', { name, exact: true });
      const dialog = page.getByRole('dialog', { name: 'Email me the free check' });
      await opener.click();
      await dialog.getByLabel('Email', { exact: true }).focus();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(entry);
      await expect(opener).toBeFocused();

      await page.keyboard.press('Enter');
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(entry);
      await expect(opener).toBeFocused();
    });
  }

  test(`failed free check keeps keyboard focus in the dialog at ${viewport.width}px`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize(viewport);
    await isolate(page, new URL(baseURL ?? '').origin, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/auth/me') return failure(route, 401, 'Session required');
      if (path === '/auth/free-check-link') return failure(route, 500, 'Delivery failed');
      return failure(route, 404, path);
    });
    await page.goto('/');
    await dismissCookies(page);
    await page.getByLabel('Your website address').fill('shop.example.com');
    await page.getByRole('button', { name: 'Check my site for free' }).click();
    const dialog = page.getByRole('dialog');
    const email = dialog.getByLabel('Email', { exact: true });
    const send = dialog.getByRole('button', { name: 'Email me the free check' });
    const close = dialog.getByRole('button', { name: 'Close', exact: true });
    await email.fill(EMAIL);
    await page.keyboard.press('Tab');
    await expect(send).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('alert')).toContainText('Could not request the link');
    await expect(email).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(send).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(send).toBeFocused();

    await send.blur();
    await expect(page.locator('body')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await close.blur();
    await expect(page.locator('body')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(send).toBeFocused();
  });
}

for (const entry of ['/', '/geo-audit']) {
  test('email link starts the requested free check once from ' + entry, async ({ page, baseURL }) => {
    const profile = { id: 'email-profile', domain: 'https://shop.example.com', name: 'Shop' };
    const account = { accountId: 'email-guest', email: EMAIL, emailVerified: true };
    const startedAt = new Date().toISOString();
    const scan = {
      id: 'email-scan',
      profileId: profile.id,
      domain: profile.domain,
      plan: 'Free',
      status: 'Running',
      scope: { includeSubdomains: false, maxPages: 1 },
      progress: { completedModules: 0, totalModules: 1, scannedUrls: 1, discoveredUrls: 1 },
      modules: [
        {
          module: 'SEO',
          status: 'Pending',
          statusReason: null,
          coverage: null,
          score: null,
          applicableChecks: null,
          completedApplicableChecks: null,
          usableOutput: false,
        },
      ],
      statusReason: null,
      rulesetVersion: 'rules-v1',
      startedAt,
      completedAt: null,
      createdAt: startedAt,
    };
    let signedIn = false;
    let consumed = false;
    let starts = 0;
    let requests = 0;
    await isolate(page, new URL(baseURL ?? '').origin, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/auth/free-check-link') {
        requests++;
        expect(route.request().postDataJSON()).toEqual({
          email: EMAIL,
          site: profile.domain,
          language: 'en',
        });
        return response(route, { status: 'accepted' }, 202);
      }
      if (path === '/auth/sign-in-link/consume') {
        if (consumed) return failure(route, 409, 'Used link');
        consumed = true;
        signedIn = true;
        return response(route, account);
      }
      if (path === '/auth/me')
        return signedIn ? response(route, account) : failure(route, 401, 'Session required');
      if (path === '/profiles') return response(route, []);
      if (path === '/profiles/resolve') return response(route, { profile, created: true });
      if (path.endsWith('/reachability'))
        return response(route, { state: 'reachable', checkedAt: null, canPurchase: true });
      if (path.endsWith('/free-check')) {
        starts++;
        return response(route, scan, 201);
      }
      if (path === '/scans/email-scan') return response(route, scan);
      return failure(route, 404, path);
    });
    await page.goto(entry);
    await dismissCookies(page);
    await page.getByLabel('Your website address').fill('Shop.Example.com/pricing');
    await page.getByRole('button', { name: 'Check my site for free' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Create account' })).toHaveCount(0);
    await expect(dialog).toContainText(profile.domain);
    await dialog.getByLabel('Email', { exact: true }).fill(EMAIL);
    await dialog.getByRole('button', { name: 'Email me the free check' }).click();
    await expect(dialog.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Resend link/ })).toBeDisabled();
    expect(starts).toBe(0);
    const link =
      '/?sign_in_token=one-use-email-token-123&free_check_site=' +
      encodeURIComponent(profile.domain) +
      '&lang=en';
    await page.goto(link);
    await expect(page).toHaveURL(/\/scans\/email-scan/);
    await expect(page.getByRole('progressbar')).toBeVisible();
    await expect(page.getByText('Reading the pages of your site')).toBeVisible();
    signedIn = false;
    await page.goto(link);
    await expect(dialog.getByRole('alert')).toContainText('was already used');
    await expect(dialog).toContainText(profile.domain);
    expect(starts).toBe(1);
    expect(requests).toBe(1);
  });
}

test('Ukrainian mobile guest can use the keyboard menu and start a homepage check', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await isolate(page, new URL(baseURL ?? '').origin, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/auth/me') return failure(route, 401, 'Session required');
    if (path === '/auth/free-check-link') {
      expect(route.request().postDataJSON()).toEqual({
        email: EMAIL, site: 'https://shop.example.com', language: 'uk',
      });
      return response(route, { status: 'accepted' }, 202);
    }
    return response(route, null);
  });
  await page.goto('/uk/geo-audit');
  await page.getByRole('button', { name: 'Лише необхідне', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Кого ChatGPT і Claude радять у вашій сфері?');
  const toggle = page.getByRole('button', { name: 'Відкрити меню' });
  await toggle.press('Enter');
  const signIn = page.getByRole('link', { name: 'Увійти' });
  await expect(signIn).toBeVisible();
  await expect(signIn).toHaveAttribute('href', '/login?lang=uk');
  await expect(page.locator('.menubar')).not.toContainText(/Мої сайти|Звіти|Інтеграції/);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(signIn).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(signIn).toBeHidden();
  await page.getByLabel('Адреса вашого сайту').fill('shop.example.com');
  await page.getByRole('button', { name: 'Перевірити сайт безкоштовно' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email', { exact: true }).fill(EMAIL);
  await dialog.getByRole('button', { name: 'Надіслати посилання на перевірку' }).click();
  await expect(dialog.getByRole('heading', { name: 'Перевірте пошту' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
