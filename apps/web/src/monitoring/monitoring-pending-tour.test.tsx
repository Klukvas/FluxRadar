import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../App';
import { copy } from '../i18n';
import { resetMonitoringEnabledCache } from './monitoring-api';
import { subscriptionCopy } from './subscription-copy';
import { offers, terms } from './subscription-test-support';
import { visibilitySnapshotCopy } from './visibility-snapshot-copy';

// A new account still has its product tour to see. A monitoring address it opens itself
// (the free snapshot link, the return from the subscription checkout) is kept, and the
// tour waits for My sites. Every other address still opens the tour there at once.

const pendingAccount = {
  accountId: 'account-1',
  email: 'operator@example.com',
  emailVerified: true,
  onboarding: { status: 'pending' },
};

const RESPONSES: Readonly<Record<string, unknown>> = {
  '/auth/me': pendingAccount,
  '/profiles': [],
  '/billing/prices': {
    plans: [],
    monitoringEnabled: true,
    subscriptions: { ...offers, snapshotAvailable: true },
  },
  '/monitoring/subscription': { terms, subscription: null, openCheckout: null },
  '/monitoring/snapshot': { emailVerified: true, accountClaimed: false, snapshot: null },
};

const tourHeading = copy.en.tour.steps['workspace-tabs'].title;

beforeEach(() => {
  resetMonitoringEnabledCache();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const data = RESPONSES[new URL(String(input)).pathname] ?? null;
      return Response.json({ success: true, data, error: null });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

function open(address: string): void {
  window.history.replaceState(null, '', address);
  render(<App />);
}

const currentAddress = () => window.location.pathname + window.location.search;

describe('a monitoring address opened while the tour is pending', () => {
  it('stays on the free snapshot page', async () => {
    open('/monitoring/snapshot');

    expect(
      await screen.findByRole('heading', { name: visibilitySnapshotCopy.en.pageTitle }),
    ).toBeInTheDocument();
    expect(currentAddress()).toBe('/monitoring/snapshot');
    expect(screen.queryByRole('heading', { name: tourHeading })).not.toBeInTheDocument();
  });

  it('stays on the return from the subscription checkout', async () => {
    open('/monitoring/subscription?checkout=return');

    expect(
      await screen.findByRole('heading', { name: subscriptionCopy.en.pageTitle }),
    ).toBeInTheDocument();
    expect(currentAddress()).toBe('/monitoring/subscription?checkout=return');
  });

  it('shows the tour once the visitor goes on to My sites', async () => {
    open('/monitoring/snapshot');
    await screen.findByRole('heading', { name: visibilitySnapshotCopy.en.pageTitle });

    fireEvent.click(screen.getAllByRole('button', { name: copy.en.nav.profiles })[0]!);

    expect(await screen.findByRole('heading', { name: tourHeading })).toBeInTheDocument();
  });
});

it.each(['/', '/reports'])('still opens the tour on My sites from %s', async (address) => {
  open(address);

  expect(await screen.findByRole('heading', { name: tourHeading })).toBeInTheDocument();
  expect(currentAddress()).toBe('/profiles');
});
