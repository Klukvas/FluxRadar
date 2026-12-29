import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { dashboardCopy } from './dashboard-copy';
import { MethodNote } from './MethodNote';
import { methodNoteCopy } from './method-note-copy';
import { SiteDashboard } from './SiteDashboard';

const sample: unknown = JSON.parse(
  readFileSync(
    resolve(process.cwd(), '../api/src/monitoring/dashboard/fixtures/site-dashboard.sample.json'),
    'utf8',
  ),
);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(['en', 'uk', 'ru'] as const)('the method line in %s', (language) => {
  it('states the method and links to the full one', () => {
    const { container } = render(<MethodNote language={language} />);
    expect(container.textContent).toContain(methodNoteCopy[language].statement);
    expect(screen.getByRole('link', { name: methodNoteCopy[language].link })).toHaveAttribute(
      'href',
      `/monitoring/ai-visibility?lang=${language}#method`,
    );
  });
});

describe.each(['en', 'uk', 'ru'] as const)('the method line on the dashboard in %s', (language) => {
  it('sits under the heading', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ success: true, data: sample, error: null })),
    );
    render(<SiteDashboard language={language} siteId="site_sample_1" />);
    await screen.findByText(dashboardCopy[language].headlineTitle);
    const link = screen.getByRole('link', { name: methodNoteCopy[language].link });
    expect(link).toHaveAttribute('href', `/monitoring/ai-visibility?lang=${language}#method`);
    expect(link.parentElement).toHaveTextContent(methodNoteCopy[language].statement);
  });
});
