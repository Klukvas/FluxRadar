import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { monitoringViewFor } from './MonitoringRoutes';
import { readInitialRoute } from '../app-routes';
import { resetMonitoringEnabledCache, useMonitoringEnabled } from './monitoring-api';

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function Probe() {
  return <span data-testid="flag">{String(useMonitoringEnabled())}</span>;
}

beforeEach(() => resetMonitoringEnabledCache());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('the monitoring navigation flag', () => {
  it('stays off when the prices do not mention monitoring', async () => {
    const fetchMock = vi.fn(async () => envelope({ plans: [] }));
    vi.stubGlobal('fetch', fetchMock);
    render(<Probe />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.getByTestId('flag').textContent).toBe('false');
  });

  it('stays off when the server says monitoring is disabled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => envelope({ plans: [], monitoringEnabled: false, subscriptions: null })),
    );
    render(<Probe />);
    await act(async () => {});
    expect(screen.getByTestId('flag').textContent).toBe('false');
  });

  it('stays off when the prices cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    render(<Probe />);
    await act(async () => {});
    expect(screen.getByTestId('flag').textContent).toBe('false');
  });

  it('turns on only when the server says so, and asks once', async () => {
    const fetchMock = vi.fn(async () => envelope({ plans: [], monitoringEnabled: true }));
    vi.stubGlobal('fetch', fetchMock);
    render(
      <>
        <Probe />
        <Probe />
      </>,
    );
    await waitFor(() => expect(screen.getAllByTestId('flag')[0]?.textContent).toBe('true'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('the monitoring addresses', () => {
  it.each([
    ['/monitoring', { kind: 'sites' }],
    ['/monitoring/', { kind: 'sites' }],
    ['/monitoring/unknown', { kind: 'sites' }],
    ['/monitoring/subscription', { kind: 'subscription' }],
    ['/monitoring/sites/abc', { kind: 'site', siteId: 'abc' }],
    ['/monitoring/sites/abc/questions', { kind: 'questions', siteId: 'abc' }],
  ])('%s opens the matching screen', (path, view) => {
    expect(monitoringViewFor(path)).toEqual(view);
  });

  it.each(['/monitoring', '/monitoring/sites/abc'])(
    '%s is the monitoring screen of the app',
    (path) => {
      window.history.replaceState(null, '', path);
      expect(readInitialRoute().screen).toBe('monitoring');
    },
  );
});

describe('touch targets on the monitoring screens', () => {
  it('sets a 44px minimum for buttons and fields, above the shared 24px and 40px rules', () => {
    const css = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../styles/monitoring-base.css'),
      'utf8',
    );
    expect(css).toMatch(
      /\.monitoring-window \.button,\s*\.monitoring-window \.control\s*\{\s*min-height: 44px;/,
    );
    expect(css).toMatch(/\.monitoring-window \.button\s*\{\s*min-width: 44px;/);
    // The header entry is sized on touch devices only, and only this entry.
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*\.desktop__account-link--monitoring \{[^}]*min-height: 44px;/,
    );
  });
});
