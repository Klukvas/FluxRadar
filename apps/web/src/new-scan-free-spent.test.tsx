// The free check is once per account. When it is spent, the plan step says so
// on the Free card and starts on a paid plan, instead of letting the owner fill
// the form in and learn it from a refusal after Run.

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SiteProfile } from './api';
import { checkedPlan, planRadio } from './new-scan-test-support';
import { NewScanScreen } from './NewScanScreen';
import type { Plan } from './plan-modules';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function envelope<T>(data: T): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function stubServer(checkoutReady = Promise.resolve()): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input));
      if (pathname === '/billing/checkout-config') {
        return checkoutReady.then(() =>
          envelope({
            provider: 'creem',
            available: true,
            mode: 'live',
            unavailableReason: null,
            plans: ['Basic', 'Complete'].map((plan) => ({ plan, available: true })),
          }),
        );
      }
      return Promise.resolve(envelope(null));
    }),
  );
}

const profile = { id: 'profile-1', name: 'Site', domain: 'https://example.com' } as SiteProfile;

function screenWith(freeCheckUsed: boolean, initialPlan: Plan | null = null) {
  return (
    <NewScanScreen
      accountId="account-1"
      profiles={[profile]}
      selectedProfile={profile}
      internalFreeAccess={false}
      freeCheckUsed={freeCheckUsed}
      language="en"
      initialPlan={initialPlan}
      onCreated={() => undefined}
      onCheckoutStarted={() => undefined}
      onProfilesChanged={() => Promise.resolve()}
      onClose={() => undefined}
      onError={() => undefined}
      onCreateProfile={() => undefined}
    />
  );
}

describe('the Free plan card once the free check is used', () => {
  it('keeps the requested Complete plan when Free is spent', async () => {
    stubServer();
    render(screenWith(true, 'Complete'));

    await waitFor(() => expect(checkedPlan()).toBe('Complete'));
    expect(planRadio('Free')).toBeDisabled();
  });

  it('keeps Complete when checkout becomes available after the form opens', async () => {
    let releaseCheckout!: () => void;
    const checkoutReady = new Promise<void>((resolve) => {
      releaseCheckout = resolve;
    });
    stubServer(checkoutReady);
    render(screenWith(true, 'Complete'));

    await waitFor(() => expect(checkedPlan()).toBe('Free'));
    releaseCheckout();
    await waitFor(() => expect(checkedPlan()).toBe('Complete'));
    expect(planRadio('Free')).toBeDisabled();
  });

  it('disables Free, says why, and starts on a paid plan', async () => {
    stubServer();
    render(screenWith(true));

    await waitFor(() => expect(checkedPlan()).toBe('Basic'));
    expect(planRadio('Free')).toBeDisabled();
    expect(screen.getByText(/Already used on this account/)).toBeInTheDocument();
  });

  it('leaves Free selectable while the check is still unused', async () => {
    stubServer();
    render(screenWith(false));

    await waitFor(() => expect(checkedPlan()).toBe('Free'));
    expect(planRadio('Free')).toBeEnabled();
    expect(screen.queryByText(/Already used on this account/)).toBeNull();
  });
});
