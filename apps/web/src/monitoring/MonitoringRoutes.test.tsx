import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppModel } from '../app-model';
import { MonitoringRoutes, monitoringViewFor } from './MonitoringRoutes';
import { resetMonitoringEnabledCache } from './monitoring-api';
import { subscriptionCopy } from './subscription-copy';

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function appModel(navigate = vi.fn(), openScanById = vi.fn()): AppModel {
  return { language: 'en', profiles: [], navigate, openScanById } as unknown as AppModel;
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

describe('monitoringViewFor', () => {
  it.each([
    ['/monitoring', { kind: 'sites' }],
    ['/monitoring/', { kind: 'sites' }],
    ['/monitoring/sites', { kind: 'sites' }],
    ['/monitoring/unknown', { kind: 'sites' }],
    ['/monitoring/subscription', { kind: 'subscription' }],
    ['/monitoring/notifications', { kind: 'notifications' }],
    ['/monitoring/notifications/', { kind: 'notifications' }],
    ['/monitoring/notifications/anything', { kind: 'notifications' }],
    ['/monitoring/sites/x/reports', { kind: 'reports', siteId: 'x' }],
    ['/monitoring/sites/x/reports/', { kind: 'reports', siteId: 'x' }],
    ['/monitoring/sites/a%20b/reports', { kind: 'reports', siteId: 'a b' }],
    ['/monitoring/sites/x/reports/2027-01', { kind: 'reports', siteId: 'x' }],
    ['/monitoring/sites/x', { kind: 'site', siteId: 'x' }],
    ['/monitoring/sites/x/', { kind: 'site', siteId: 'x' }],
    ['/monitoring/sites/x/anything', { kind: 'site', siteId: 'x' }],
    ['/monitoring/sites/x/questions', { kind: 'questions', siteId: 'x' }],
    ['/monitoring/sites/x/questions/', { kind: 'questions', siteId: 'x' }],
    ['/monitoring/sites/x/questions/y', { kind: 'question', siteId: 'x', questionId: 'y' }],
    ['/monitoring/sites/x/questions/y/', { kind: 'question', siteId: 'x', questionId: 'y' }],
    // Nothing below a question is a screen of its own: the question stays on screen.
    [
      '/monitoring/sites/x/questions/y/more/parts',
      { kind: 'question', siteId: 'x', questionId: 'y' },
    ],
    [
      '/monitoring/sites/a%20b/questions/c%2Fd',
      { kind: 'question', siteId: 'a b', questionId: 'c/d' },
    ],
  ])('reads %s', (pathname, expected) => {
    expect(monitoringViewFor(pathname)).toEqual(expected);
  });

  it('keeps an id with a broken percent sequence as typed instead of throwing', () => {
    expect(monitoringViewFor('/monitoring/sites/%E0%A4%A/questions/100%')).toEqual({
      kind: 'question',
      siteId: '%E0%A4%A',
      questionId: '100%',
    });
  });
});

describe('the notification and report addresses', () => {
  it('draws the notification settings at /monitoring/notifications', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new URL(url).pathname === '/monitoring/notifications'
          ? envelope({
              timezone: 'UTC',
              notificationLanguage: 'en',
              digestEnabled: true,
              emailAlertsEnabled: true,
              telegramAlertsEnabled: true,
              telegram: { configured: false, status: 'none', username: null },
            })
          : envelope({ plans: [], monitoringEnabled: true }),
      ),
    );
    window.history.replaceState(null, '', '/monitoring/notifications');
    render(<MonitoringRoutes app={appModel()} />);
    expect(await screen.findByRole('button', { name: 'Save' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Notifications' })).toBeTruthy();
  });

  it('draws the reports screen at /monitoring/sites/:siteId/reports', async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        requested.push(path);
        if (path === '/billing/prices') return envelope({ plans: [], monitoringEnabled: true });
        return envelope({
          site: { id: 's1', domain: 'https://shop.example' },
          report: 'pdf',
          firstReportDate: null,
          displayTimeZone: 'UTC',
          items: [],
        });
      }),
    );
    window.history.replaceState(null, '', '/monitoring/sites/s1/reports');
    render(<MonitoringRoutes app={appModel()} />);

    expect(await screen.findByText('No finished month yet')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Monthly reports' })).toBeTruthy();
    expect(requested).toContain('/monitoring/sites/s1/reports');
    expect(screen.queryByText('Coming soon')).toBeNull();
  });
});

describe('the reports screen when the site in the address changes', () => {
  it('starts over for the other site: a refusal shown for the first is gone', async () => {
    const sample = JSON.parse(
      readFileSync(
        resolve(process.cwd(), '../api/src/monitoring/reports/fixtures/reports-list.sample.json'),
        'utf8',
      ),
    ) as { items: { periodKey: string; available: boolean }[] };
    const downloadable = sample.items.find((item) => item.available)?.periodKey ?? '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        if (path === '/billing/prices') return envelope({ plans: [], monitoringEnabled: true });
        if (path.endsWith('.pdf')) {
          return new Response(
            JSON.stringify({ success: false, data: null, error: { code: 'X', message: 'm' } }),
            { status: 500, headers: { 'content-type': 'application/json' } },
          );
        }
        return envelope({ ...sample, site: { id: 'any', domain: 'https://shop.example' } });
      }),
    );
    window.history.replaceState(null, '', '/monitoring/sites/s1/reports');
    render(<MonitoringRoutes app={appModel()} />);
    await screen.findByText('Finished months');
    fireEvent.click(
      within(document.querySelector(`[data-period="${downloadable}"]`) as HTMLElement).getAllByRole(
        'button',
      )[0] as HTMLElement,
    );
    expect(await screen.findByRole('alert')).toBeTruthy();

    act(() => {
      window.history.pushState(null, '', '/monitoring/sites/s2/reports');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByText('Finished months');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a scan issue opened from the dashboard', () => {
  function stubDashboardApi(): void {
    const dashboard = JSON.parse(
      readFileSync(
        resolve(
          process.cwd(),
          '../api/src/monitoring/dashboard/fixtures/site-dashboard.sample.json',
        ),
        'utf8',
      ),
    ) as unknown;
    const actions = JSON.parse(
      readFileSync(
        resolve(process.cwd(), '../api/src/monitoring/actions/fixtures/actions-list.sample.json'),
        'utf8',
      ),
    ) as unknown;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        if (path === '/billing/prices') return envelope({ plans: [], monitoringEnabled: true });
        if (path.endsWith('/actions')) return envelope(actions);
        if (path === '/monitoring/alerts') return envelope({ items: [], displayTimeZone: 'UTC' });
        return envelope(dashboard);
      }),
    );
  }

  const openButtonName = /Open the scan’s issues for: Search engines blocked by robots\.txt/;

  it('pushes the scan address, so Back comes home, and opens the scan on its issues', async () => {
    stubDashboardApi();
    const openScanById = vi.fn();
    window.history.replaceState(null, '', '/monitoring/sites/site_sample_1');
    render(<MonitoringRoutes app={appModel(vi.fn(), openScanById)} />);

    fireEvent.click(await screen.findByRole('button', { name: openButtonName }, { timeout: 3000 }));

    expect(openScanById).toHaveBeenCalledWith('scan_jan', 'issues');
    expect(window.location.pathname).toBe('/scans/scan_jan/issues');
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/monitoring/sites/site_sample_1'));
  });

  it('pushes one history entry and opens the scan once on a double click', async () => {
    stubDashboardApi();
    let finishOpening: () => void = () => undefined;
    const openScanById = vi.fn(
      () =>
        new Promise<void>((resolveOpening) => {
          finishOpening = resolveOpening;
        }),
    );
    window.history.replaceState(null, '', '/monitoring/sites/site_sample_1');
    const entriesBefore = window.history.length;
    render(<MonitoringRoutes app={appModel(vi.fn(), openScanById)} />);

    const button = await screen.findByRole('button', { name: openButtonName }, { timeout: 3000 });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(openScanById).toHaveBeenCalledTimes(1);
    expect(window.history.length).toBe(entriesBefore + 1);
    finishOpening();
    // Once the open ended, the next click is a new attempt; it does not push the same address again.
    await waitFor(() => {
      fireEvent.click(button);
      expect(openScanById).toHaveBeenCalledTimes(2);
    });
    expect(window.history.length).toBe(entriesBefore + 1);
  });
});

describe('the question detail address', () => {
  it('draws the question screen for /monitoring/sites/:siteId/questions/:questionId', async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        requested.push(path);
        if (path === '/billing/prices') return envelope({ plans: [], monitoringEnabled: true });
        return envelope({
          question: {
            id: 'q1',
            text: 'Where do I find a dentist?',
            language: 'en',
            isPriority: false,
            status: 'active',
          },
          displayTimeZone: 'UTC',
          periods: [],
        });
      }),
    );
    window.history.replaceState(null, '', '/monitoring/sites/s%201/questions/q1');

    render(<MonitoringRoutes app={appModel()} />);

    expect(await screen.findByText('Where do I find a dentist?')).toBeTruthy();
    expect(requested).toContain('/monitoring/sites/s%201/questions/q1/results');
    expect(screen.queryByText('Coming soon')).toBeNull();
  });
});
