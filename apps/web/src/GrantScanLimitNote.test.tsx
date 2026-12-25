import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Dashboard, Scan } from './api';
import { GrantScanLimitNote } from './GrantScanLimitNote';
import type { Language } from './i18n';
import { PrintReport } from './PrintReport';
import { reportsCopy } from './monitoring/reports-copy';
import { ResultsScreen } from './Report';

function dashboardOf(grantRequestLimit?: number | null): Dashboard {
  const scan = {
    id: 'scan-grant',
    profileId: 'profile-1',
    plan: 'Complete',
    domain: 'https://example.com',
    status: 'Completed',
    statusReason: null,
    scope: { includeSubdomains: false },
    rulesetVersion: 'rules-1',
    progress: { completedModules: 1, totalModules: 1 },
    startedAt: '2027-01-10T00:00:00Z',
    completedAt: '2027-01-10T00:01:00Z',
    createdAt: '2027-01-10T00:00:00Z',
    modules: [],
    ...(grantRequestLimit === undefined ? {} : { grantRequestLimit }),
  } as unknown as Scan;
  return {
    scan,
    overall: {
      verdict: 'ok',
      score: 90,
      weightedCoverage: 1,
      moduleWeights: [{ module: 'SEO', tariffWeight: 1, effectiveWeight: 1 }],
    },
    modules: [
      {
        module: 'SEO',
        status: 'Completed',
        statusReason: null,
        usableOutput: true,
        coverage: 1,
        score: 90,
        applicableChecks: 1,
        completedApplicableChecks: 1,
      },
    ],
    geoObservations: [],
  } as unknown as Dashboard;
}

function envelope(data: unknown, extra: object = {}): Response {
  return new Response(JSON.stringify({ success: true, data, error: null, ...extra }), {
    headers: { 'content-type': 'application/json' },
  });
}

function stubApi(dashboard: Dashboard): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown) => {
      const path = String(input);
      if (path.includes('/account/branding') || path.includes('/action-plan')) {
        return Promise.resolve(envelope(null));
      }
      if (path.includes('/comparison')) return Promise.resolve(envelope(null));
      if (path.includes('/issues/summary')) {
        return Promise.resolve(envelope({ total: 0, open: 0, bySeverity: {}, groups: [] }));
      }
      if (path.includes('/issues')) {
        return Promise.resolve(envelope([], { meta: { total: 0, page: 1, limit: 100 } }));
      }
      return Promise.resolve(envelope(dashboard));
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the reduced-limit label of a subscription scan on the web report (D-C66)', () => {
  it('draws the report’s own sentence about the limit, in every language', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      const { container, unmount } = render(
        <GrantScanLimitNote scan={{ grantRequestLimit: 50 }} language={language} />,
      );
      expect(container.textContent).toBe(reportsCopy[language].reportLimitNote(50));
      unmount();
    }
    expect(reportsCopy.en.reportLimitNote(50)).toBe(
      'This monthly scan used up to 50 assistant requests, fewer than a one-time scan.',
    );
  });

  it.each([[null], [undefined]])('draws nothing for a one-time scan (%s)', (limit) => {
    const { container } = render(
      <GrantScanLimitNote scan={{ grantRequestLimit: limit }} language="en" />,
    );
    expect(container.textContent).toBe('');
  });

  it('shows on the report screen beside the plan, and only for a grant scan', async () => {
    const language: Language = 'en';
    stubApi(dashboardOf(100));
    const grant = dashboardOf(100);
    render(
      <ResultsScreen
        scan={grant.scan}
        language={language}
        onScan={() => {}}
        onIssues={() => {}}
        onReports={() => {}}
        onError={() => {}}
      />,
    );
    const note = await screen.findByText(reportsCopy.en.reportLimitNote(100));
    // Under the plan line, in the header group, not pages below it among the section cards.
    expect(note.closest('[role="group"]')?.textContent).toContain('Plan');
    expect(note.closest('.report-meta')).toBeNull();
    expect(note.previousElementSibling?.className).toBe('report-meta');
    cleanup();

    const oneTime = dashboardOf(null);
    stubApi(oneTime);
    render(
      <ResultsScreen
        scan={oneTime.scan}
        language={language}
        onScan={() => {}}
        onIssues={() => {}}
        onReports={() => {}}
        onError={() => {}}
      />,
    );
    await screen.findByText('Site audit report');
    expect(screen.queryByText(/assistant requests/)).toBeNull();
  });

  it('shows on the printed cover too, in the document language', async () => {
    stubApi(dashboardOf(50));
    render(
      <PrintReport
        scanId="scan-grant"
        language="uk"
        onBack={() => {}}
        onError={(value) => {
          throw new Error(value);
        }}
      />,
    );
    await waitFor(() => expect(document.querySelector('.print-document')).not.toBeNull());
    const cover = document.querySelector('.print-cover') as HTMLElement;
    expect(cover.textContent).toContain(reportsCopy.uk.reportLimitNote(50));
  });
});
