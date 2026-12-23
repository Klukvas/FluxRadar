import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModel } from '../app-model';
import { MonitoringRoutes } from './MonitoringRoutes';
import { resetMonitoringEnabledCache } from './monitoring-api';
import { subscriptionCopy } from './subscription-copy';

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function appModel(navigate = vi.fn()): AppModel {
  return { language: 'en', profiles: [], navigate } as unknown as AppModel;
}

beforeEach(() => resetMonitoringEnabledCache());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('MonitoringRoutes behind the monitoring flag', () => {
  it('sends a direct visit to the workspace home when monitoring is off', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => envelope({ plans: [], monitoringEnabled: false, subscriptions: null })),
    );
    window.history.replaceState(null, '', '/monitoring');
    const navigate = vi.fn();

    render(<MonitoringRoutes app={appModel(navigate)} />);

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('desktop'));
    // The /monitoring entry itself is gone from the history, so Back cannot return to it.
    expect(window.location.pathname).not.toBe('/monitoring');
  });

  it('never calls the monitoring API while it is off', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      new URL(url).pathname === '/billing/prices'
        ? envelope({ plans: [], monitoringEnabled: false })
        : envelope({}),
    );
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/monitoring');

    render(<MonitoringRoutes app={appModel()} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    const paths = fetchMock.mock.calls.map(([url]) => new URL(url).pathname);
    expect(paths.every((path) => path === '/billing/prices')).toBe(true);
  });

  it('draws the sites screen once the server says monitoring is on', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new URL(url).pathname === '/billing/prices'
          ? envelope({ plans: [], monitoringEnabled: true })
          : envelope({
              access: { state: 'none', reason: 'no-subscription', accessEndsAt: null },
              limits: null,
              sites: [],
            }),
      ),
    );
    window.history.replaceState(null, '', '/monitoring');
    const navigate = vi.fn();

    render(<MonitoringRoutes app={appModel(navigate)} />);

    expect(await screen.findByRole('link', { name: 'Open subscription' })).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('opens the subscription screen from the no-subscription action', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/billing/prices') return envelope({ plans: [], monitoringEnabled: true });
      if (path === '/monitoring/subscription') {
        return envelope({
          terms: { renewalTermsVersion: 'monitoring-renewal-terms-v1', noticeVersion: 'notice-v1' },
          subscription: null,
          openCheckout: null,
        });
      }
      return envelope({
        access: { state: 'none', reason: 'no-subscription', accessEndsAt: null },
        limits: null,
        sites: [],
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/monitoring');
    render(<MonitoringRoutes app={appModel()} />);

    fireEvent.click(await screen.findByRole('link', { name: 'Open subscription' }));

    await waitFor(() => expect(window.location.pathname).toBe('/monitoring/subscription'));
    // The real screen: it loads the subscription and offers instead of showing a placeholder.
    expect(await screen.findByText(subscriptionCopy.en.introNew)).toBeTruthy();
    expect(screen.queryByText('Coming soon')).toBeNull();
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => new URL(url).pathname === '/monitoring/subscription'),
      ).toBe(true),
    );
  });
});

describe('a direct load of a monitoring address (a link in an email)', () => {
  const subscriptionView = {
    terms: { renewalTermsVersion: 'monitoring-renewal-terms-v1', noticeVersion: 'notice-v1' },
    subscription: null,
    openCheckout: null,
  };

  function failure(status: number): Response {
    return new Response(
      JSON.stringify({ success: false, data: null, error: { code: 'X', message: 'server text' } }),
      { status, headers: { 'content-type': 'application/json' } },
    );
  }

  it('does not bounce a subscriber to the workspace when the prices cannot be read', async () => {
    let pricesWork = false;
    const fetchMock = vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/billing/prices') {
        return pricesWork ? envelope({ plans: [], monitoringEnabled: true }) : failure(502);
      }
      return envelope(subscriptionView);
    });
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/monitoring/subscription');
    const navigate = vi.fn();

    render(<MonitoringRoutes app={appModel(navigate)} />);

    // A retry, not a redirect; the address stays.
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('could not be loaded');
    expect(navigate).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/monitoring/subscription');

    // The failure was not remembered: the retry reads again and the screen draws.
    pricesWork = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(subscriptionCopy.en.introNew)).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/monitoring/subscription');
  });

  it('still sends a visitor away when the server says monitoring is off', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => envelope({ plans: [], monitoringEnabled: false })),
    );
    window.history.replaceState(null, '', '/monitoring/subscription');
    const navigate = vi.fn();
    render(<MonitoringRoutes app={appModel(navigate)} />);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('desktop'));
  });

  it('goes to the screen the address names, and stays on it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new URL(url).pathname === '/billing/prices'
          ? envelope({ plans: [], monitoringEnabled: true })
          : envelope(subscriptionView),
      ),
    );
    window.history.replaceState(null, '', '/monitoring/subscription?checkout=return');
    render(<MonitoringRoutes app={appModel()} />);
    expect(await screen.findByText(subscriptionCopy.en.introNew)).toBeTruthy();
    expect(window.location.pathname).toBe('/monitoring/subscription');
  });
});
