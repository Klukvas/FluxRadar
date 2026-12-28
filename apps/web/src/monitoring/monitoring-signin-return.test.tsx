import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Fragment, StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { App } from '../App';
import { subscriptionCopy } from './subscription-copy';
import { resetMonitoringEnabledCache } from './monitoring-api';
import { offers, terms } from './subscription-test-support';
import { visibilitySnapshotCopy } from './visibility-snapshot-copy';

// A link in an email goes straight to a monitoring address. Signed out, the visitor is
// asked to sign in and then lands on that very address, not on the monitoring home.

const account = { accountId: 'account-1', email: 'operator@example.com' };

function envelope<T>(data: T, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function failure(status: number, message: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code: 'TEST_ERROR', message } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

beforeEach(() => resetMonitoringEnabledCache());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

it.each([
  ['/monitoring/snapshot', 'booted once', visibilitySnapshotCopy.en.pageTitle, Fragment],
  [
    '/monitoring/subscription?checkout=return',
    'booted once',
    subscriptionCopy.en.pageTitle,
    Fragment,
  ],
  // A development build boots twice, and the second run finds the Google return spent.
  ['/monitoring/snapshot', 'booted twice', visibilitySnapshotCopy.en.pageTitle, StrictMode],
])('returns a Google sign-in to %s (%s)', async (address, _boot, heading, Boot) => {
  let authenticated = false;
  const responses: Readonly<Record<string, unknown>> = {
    '/auth/google/status': { enabled: true },
    // A fragment, so that leaving for Google stays inside jsdom.
    '/auth/google/start': { url: '#google' },
    '/billing/prices': {
      plans: [],
      monitoringEnabled: true,
      subscriptions: { ...offers, snapshotAvailable: true },
    },
    '/monitoring/subscription': { terms, subscription: null, openCheckout: null },
    '/monitoring/snapshot': { emailVerified: true, accountClaimed: false, snapshot: null },
    '/profiles': [],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path === '/auth/me')
        return authenticated
          ? envelope({ ...account, onboarding: { status: 'pending' } })
          : failure(401, 'no session');
      return envelope(responses[path] ?? null);
    }),
  );
  window.history.replaceState(null, '', address);
  render(<App />);
  const google = await screen.findByRole('button', { name: /Google/ });
  await waitFor(() => expect(google).toBeEnabled());
  fireEvent.click(google);
  await waitFor(() => expect(window.location.hash).toBe('#google'));

  // Google sends the browser to /profiles, which loads the app anew.
  cleanup();
  authenticated = true;
  window.history.replaceState(null, '', '/profiles?google_auth=success');
  render(
    <Boot>
      <App />
    </Boot>,
  );

  await screen.findByRole('heading', { name: heading });
  // A second boot run may still be on its way; let it finish before looking.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
  expect(window.location.pathname + window.location.search).toBe(address);
});

it('returns a signed-out visitor to the subscription address after signing in', async () => {
  let authenticated = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path === '/auth/me')
        return authenticated ? envelope(account) : failure(401, 'no session');
      if (path === '/auth/login') {
        authenticated = true;
        return envelope(account);
      }
      if (path === '/billing/prices') {
        return envelope({ plans: [], monitoringEnabled: true, subscriptions: offers });
      }
      if (path === '/monitoring/subscription') {
        return envelope({ terms, subscription: null, openCheckout: null });
      }
      if (path === '/profiles') return envelope([]);
      return envelope(null);
    }),
  );
  window.history.replaceState(null, '', '/monitoring/subscription');
  render(<App />);
  await screen.findByRole('dialog');

  fireEvent.change(screen.getByLabelText('Email'), { target: { value: account.email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password-1234' } });
  fireEvent.click(
    screen
      .getAllByRole('button', { name: 'Sign in' })
      .filter((button) => button.getAttribute('type') === 'submit')[0]!,
  );

  expect(
    await screen.findByRole('heading', { name: subscriptionCopy.en.pageTitle }),
  ).toBeInTheDocument();
  expect(window.location.pathname).toBe('/monitoring/subscription');
});
