import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { App } from '../App';
import { subscriptionCopy } from './subscription-copy';
import { resetMonitoringEnabledCache } from './monitoring-api';
import { offers, terms } from './subscription-test-support';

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
  window.history.replaceState(null, '', '/');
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
