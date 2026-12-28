import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Dashboard, Scan } from './api';
import { GrantScanLimitNote, ONE_TIME_REQUEST_LIMITS } from './GrantScanLimitNote';
import type { Language } from './i18n';
import { PrintReport } from './PrintReport';
import { reportsCopy } from './monitoring/reports-copy';
import { ResultsScreen } from './Report';

function dashboardOf(
  grantRequestLimit?: number | null,
  plan: 'Basic' | 'Complete' = 'Complete',
  whiteLabel = false,
): Dashboard {
  const scan = {
    id: 'scan-grant',
    profileId: 'profile-1',
    plan,
    whiteLabel,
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

const BRANDING = {
  enabled: true,
  displayName: 'Studio Blue',
  accentColor: null,
  contactLine: null,
  logo: null,
  updatedAt: '2027-01-01T00:00:00Z',
};

function stubApi(dashboard: Dashboard, branding: typeof BRANDING | null = null): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown) => {
      const path = String(input);
      if (path.includes('/account/branding')) return Promise.resolve(envelope(branding));
      if (path.includes('/action-plan')) return Promise.resolve(envelope(null));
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
  it('says the words of the reports list, and nothing about a difference at the one-time limit', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      const { container, unmount } = render(
        <GrantScanLimitNote scan={{ plan: 'Basic', grantRequestLimit: 50 }} language={language} />,
      );
      expect(container.textContent).toBe(reportsCopy[language].requestLimit(50));
      unmount();
    }
    expect(reportsCopy.en.reportLimitNote(50, false)).toBe(
      'Subscription monthly scan: up to 50 assistant requests; we ask for a single search in each',
    );
  });

  it('says what we ask of the search in the Ukrainian and Russian label', () => {
    expect(reportsCopy.uk.requestLimit(50)).toBe(
      'Місячне сканування за підпискою: до 50 запитів до асистентів (у кожному ми просимо один пошук)',
    );
    expect(reportsCopy.ru.requestLimit(50)).toBe(
      'Месячное сканирование по подписке: до 50 запросов к ассистентам (в каждом мы запрашиваем один поиск)',
    );
  });

  it.each([
    ['en', 'a lower ceiling than a one-time scan'],
    ['uk', ' — це нижча межа, ніж у разового сканування'],
    ['ru', ' — это меньший предел, чем у разового сканирования'],
  ] as const)('adds that a lower limit is a lower ceiling (%s)', (language, comparison) => {
    const { container } = render(
      <GrantScanLimitNote scan={{ plan: 'Basic', grantRequestLimit: 49 }} language={language} />,
    );
    expect(container.textContent).toContain(reportsCopy[language].requestLimit(49));
    expect(container.textContent).toContain(comparison);
  });

  it('compares with the one-time limits of the tariff table', () => {
    const tariffs = readFileSync(
      resolve(process.cwd(), '../../packages/contracts/src/tariffs.ts'),
      'utf8',
    );
    for (const [plan, limit] of Object.entries(ONE_TIME_REQUEST_LIMITS)) {
      const row = new RegExp(`\\n  ${plan}: \\{[\\s\\S]*?aiRequestLimit: (\\d+),`).exec(tariffs);
      expect(Number(row?.[1])).toBe(limit);
    }
    expect(Object.keys(ONE_TIME_REQUEST_LIMITS)).toEqual(['Basic', 'Complete']);
  });

  it.each([[null], [undefined]])('draws nothing for a one-time scan (%s)', (limit) => {
    const { container } = render(
      <GrantScanLimitNote scan={{ plan: 'Complete', grantRequestLimit: limit }} language="en" />,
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
    const note = await screen.findByText(reportsCopy.en.reportLimitNote(100, true));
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

  it.each([
    ['Basic', 50, false],
    ['Basic', 40, true],
    ['Complete', 100, true],
  ] as const)(
    'shows the same words on the printed cover, in the document language (%s, %i)',
    async (plan, limit, isBelowOneTime) => {
      stubApi(dashboardOf(limit, plan));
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
      const note = document.querySelector('.print-cover [data-grant-scan-limit]');
      expect(note?.textContent).toBe(reportsCopy.uk.reportLimitNote(limit, isBelowOneTime));
    },
  );

  it('never compares with a one-time scan on a branded printed cover', async () => {
    // An Agency month: the grant is white label.
    stubApi(dashboardOf(100, 'Complete', true), BRANDING);
    render(
      <PrintReport
        scanId="scan-grant"
        language="en"
        onBack={() => {}}
        onError={(value) => {
          throw new Error(value);
        }}
      />,
    );
    await waitFor(() => expect(document.querySelector('.print-cover--branded')).not.toBeNull());
    const note = document.querySelector('.print-cover [data-grant-scan-limit]');
    expect(note?.textContent).toBe(reportsCopy.en.requestLimit(100));
  });

  it('prints a Pro month plain, with the comparison, although branding is enabled', async () => {
    // A Pro grant runs a Complete scan, but its grant is not white label (D-C75c).
    stubApi(dashboardOf(100, 'Complete', false), BRANDING);
    render(
      <PrintReport
        scanId="scan-grant"
        language="en"
        onBack={() => {}}
        onError={(value) => {
          throw new Error(value);
        }}
      />,
    );
    await waitFor(() => expect(document.querySelector('.print-document')).not.toBeNull());
    expect(document.querySelector('.print-cover--branded')).toBeNull();
    expect(document.querySelector('.print-cover')?.textContent).toContain('FluxRadar');
    expect(document.querySelector('.print-cover')?.textContent).not.toContain('Studio Blue');
    const note = document.querySelector('.print-cover [data-grant-scan-limit]');
    expect(note?.textContent).toBe(reportsCopy.en.reportLimitNote(100, true));
  });
});
