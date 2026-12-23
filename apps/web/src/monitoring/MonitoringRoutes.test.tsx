import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModel } from '../app-model';
import { MonitoringRoutes } from './MonitoringRoutes';
import { resetMonitoringEnabledCache } from './monitoring-api';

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

    expect(await screen.findByRole('button', { name: 'Open subscription' })).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('opens the subscription screen from the no-subscription action', async () => {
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
    render(<MonitoringRoutes app={appModel()} />);

    (await screen.findByRole('button', { name: 'Open subscription' })).click();

    await waitFor(() => expect(window.location.pathname).toBe('/monitoring/subscription'));
    expect(await screen.findByText('Coming soon')).toBeTruthy();
  });
});
