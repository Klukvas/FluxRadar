// The parts of the dashboard that came from the notifications package: the open alerts it
// shows, and the directories a site only links to. The rest is in SiteDashboard.test.tsx.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type SiteDashboardResponse } from './dashboard-api';
import { dashboardCopy } from './dashboard-copy';
import { SiteDashboard } from './SiteDashboard';

const sample = JSON.parse(
  readFileSync(
    resolve(process.cwd(), '../api/src/monitoring/dashboard/fixtures/site-dashboard.sample.json'),
    'utf8',
  ),
) as SiteDashboardResponse;

const en = dashboardCopy.en;

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function with_(overrides: Partial<SiteDashboardResponse>): SiteDashboardResponse {
  return { ...sample, ...overrides };
}

async function renderSample(data: SiteDashboardResponse) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => envelope(data)),
  );
  render(<SiteDashboard language="en" siteId="site_sample_1" />);
  await screen.findByText(en.headlineTitle, undefined, { timeout: 3000 });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the site dashboard: directories and alerts', () => {
  it('does not link a site address that is not https', async () => {
    const [first, ...others] = sample.localDirectories;
    await renderSample(
      with_({
        localDirectories: [
          {
            ...(first as NonNullable<typeof first>),
            presence: 'linked-from-site',
            evidenceUrl: null,
            siteLinkUrl: 'javascript:alert(1)',
          },
          ...others,
        ],
      }),
    );
    const linked = document.querySelector('[data-presence="linked-from-site"]') as HTMLElement;
    expect(
      within(linked).queryByRole('link', { name: /See the page your site links to/ }),
    ).toBeNull();
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it('shows the open alerts of the site in the dashboard, and only the open ones', async () => {
    const alerts = JSON.parse(
      readFileSync(
        resolve(process.cwd(), '../api/src/monitoring/alerts/fixtures/alerts-list.sample.json'),
        'utf8',
      ),
    ) as unknown;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new URL(url).pathname === '/monitoring/alerts' ? envelope(alerts) : envelope(sample),
      ),
    );
    render(<SiteDashboard language="en" siteId="site_sample_1" />);
    const panel = await screen.findByRole('region', { name: 'Open alerts' });
    expect(await within(panel).findAllByRole('listitem')).toHaveLength(3);
    expect(within(panel).getByText(/Our weekly check was blocked \(HTTP 403\)/)).toBeTruthy();
  });
});
