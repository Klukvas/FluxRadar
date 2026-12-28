import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { monitoringLandingCopy } from './monitoring-landing-copy';
import { monitoringMethodologyCopy } from './monitoring-methodology-copy';
import { monitoringPricingCopy } from './monitoring-pricing-copy';
import { resetPublicPrices } from './public-prices';
import { siteChromeCopy } from './site-chrome-copy';
import type { MonitoringOffers } from './use-monitoring-offers';

const SAMPLE_PATH = '../api/src/billing-http/fixtures/prices-monitoring.sample.json';
const sample = JSON.parse(readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8')) as {
  readonly subscriptions: MonitoringOffers;
};

/** A signed-out visitor: the prices answer, the session does not exist. */
function stubApi(subscriptions: MonitoringOffers | null | 'down') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (new URL(input).pathname !== '/billing/prices') {
        return Response.json(
          { success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'No session' } },
          { status: 401 },
        );
      }
      if (subscriptions === 'down') return new Response(null, { status: 503 });
      return Response.json({ success: true, data: { ...sample, subscriptions }, error: null });
    }),
  );
}

function visit(path: string) {
  window.history.replaceState(null, '', path);
  render(<App />);
}

const heading = (name: string) => screen.findByRole('heading', { name });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetPublicPrices();
  window.history.replaceState(null, '', '/');
});

describe('the monitoring landing', () => {
  it('shows the offer, the method and the free snapshot to a signed-out visitor', async () => {
    stubApi(sample.subscriptions);
    visit('/monitoring/ai-visibility?lang=en');
    const copy = monitoringLandingCopy.en;
    expect(await heading(copy.title)).toBeInTheDocument();
    for (const name of [copy.chainTitle, copy.featuresTitle, copy.audienceTitle]) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('heading', { name: monitoringPricingCopy.en.heading })).toBeVisible();
    expect(document.getElementById('method')).toHaveTextContent(
      monitoringMethodologyCopy.en.heading,
    );
    // The pricing block and the closing section both lead to the snapshot.
    const snapshotLinks = screen.getAllByRole('link', { name: copy.snapshotLink });
    expect(snapshotLinks.map((link) => link.getAttribute('href'))).toEqual([
      '/monitoring/snapshot?lang=en',
      '/monitoring/snapshot?lang=en',
    ]);
    expect(screen.getByRole('link', { name: 'Choose Agency' })).toHaveAttribute(
      'href',
      '/monitoring/subscription?lang=en',
    );
    expect(screen.queryByRole('link', { name: monitoringPricingCopy.en.howItWorks })).toBeNull();
    expect(document.body.textContent).toContain(
      'A monthly PDF report on these plans: Pro, Agency.',
    );
    await waitFor(() => expect(document.title).toBe(copy.documentTitle));
  });

  it('is written in the language of the address', async () => {
    stubApi(sample.subscriptions);
    visit('/monitoring/ai-visibility?lang=uk');
    expect(await heading(monitoringLandingCopy.uk.title)).toBeInTheDocument();
  });

  it('is the not-found screen while monitoring is off', async () => {
    stubApi(null);
    visit('/monitoring/ai-visibility?lang=en');
    expect(await screen.findByText(siteChromeCopy.en.notFound.body)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: monitoringLandingCopy.en.title })).toBeNull();
    expect(screen.queryByText(monitoringPricingCopy.en.heading)).toBeNull();
  });

  it('offers a retry when the prices cannot be read', async () => {
    stubApi('down');
    visit('/monitoring/ai-visibility?lang=en');
    expect(await screen.findByRole('alert')).toHaveTextContent(monitoringLandingCopy.en.loadFailed);
    stubApi(sample.subscriptions);
    screen.getByRole('button', { name: monitoringLandingCopy.en.retry }).click();
    expect(await heading(monitoringLandingCopy.en.title)).toBeInTheDocument();
  });
});
