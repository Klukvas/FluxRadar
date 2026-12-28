import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  '/scans': [],
  '/billing/prices': {
    plans: [],
    monitoringEnabled: true,
    subscriptions: { ...offers, snapshotAvailable: true },
  },
  '/monitoring/subscription': { terms, subscription: null, openCheckout: null },
  '/monitoring/snapshot': { emailVerified: true, accountClaimed: false, snapshot: null },
};

const tourHeading = copy.en.tour.steps['workspace-tabs'].title;

const pathOf = (input: RequestInfo | URL) => new URL(String(input)).pathname;

function respond(input: RequestInfo | URL): Response {
  return Response.json({ success: true, data: RESPONSES[pathOf(input)] ?? null, error: null });
}

beforeEach(() => {
  resetMonitoringEnabledCache();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => respond(input)),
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

it.each(['/', '/pricing', '/reports'])(
  'leaves a visitor who went on to %s while the boot was waiting there',
  async (address) => {
    let finishBoot = () => {};
    const held = new Promise<void>((resolve) => {
      finishBoot = resolve;
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (pathOf(input) === '/profiles') await held;
      return respond(input);
    });
    vi.stubGlobal('fetch', fetchMock);
    open('/monitoring/snapshot');
    await waitFor(() =>
      expect(fetchMock.mock.calls.map(([input]) => pathOf(input))).toContain('/profiles'),
    );

    // What the Back button does: the address changes, then the app is told.
    act(() => {
      window.history.pushState(null, '', address);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await act(async () => {
      finishBoot();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(currentAddress()).toBe(address);
  },
);

it.each(['/', '/reports'])('still opens the tour on My sites from %s', async (address) => {
  open(address);

  expect(await screen.findByRole('heading', { name: tourHeading })).toBeInTheDocument();
  expect(currentAddress()).toBe('/profiles');
});
