import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    // The header, the pricing block and the closing section all lead to the snapshot.
    const snapshotLinks = screen.getAllByRole('link', { name: copy.snapshotLink });
    expect(snapshotLinks.map((link) => link.getAttribute('href'))).toEqual(
      Array.from({ length: 3 }, () => '/monitoring/snapshot?lang=en'),
    );
    expect(snapshotLinks[0]?.closest('header')).not.toBeNull();
    const plans = screen.getByRole('link', { name: copy.seePlans });
    expect(plans.closest('header')).not.toBeNull();
    const target = document.querySelector(plans.getAttribute('href') ?? '');
    expect(target).toHaveTextContent(monitoringPricingCopy.en.heading);
    expect(screen.getByRole('heading', { name: copy.chainTitle }).nextElementSibling).toHaveClass(
      'monitoring-landing__grid--chain',
    );
    expect(screen.getByRole('link', { name: 'Choose Agency' })).toHaveAttribute(
      'href',
      '/monitoring/subscription?lang=en',
    );
    expect(screen.queryByRole('link', { name: monitoringPricingCopy.en.howItWorks })).toBeNull();
    expect(document.body.textContent).toContain(
      'A monthly PDF report on these plans: Pro and Agency.',
    );
    await waitFor(() => expect(document.title).toBe(copy.documentTitle));
  });

  it('is written in the language of the address', async () => {
    stubApi(sample.subscriptions);
    visit('/monitoring/ai-visibility?lang=uk');
    expect(await heading(monitoringLandingCopy.uk.title)).toBeInTheDocument();
  });

  it.each([
    ['en', 'A monthly PDF report on these plans: Pro and Agency.'],
    ['uk', 'Щомісячний PDF-звіт на тарифах: Pro і Agency.'],
    ['ru', 'Ежемесячный PDF-отчёт на тарифах: Pro и Agency.'],
  ] as const)('joins the plans with a report as a sentence reads, in %s', async (lang, line) => {
    stubApi(sample.subscriptions);
    visit(`/monitoring/ai-visibility?lang=${lang}`);
    await heading(monitoringLandingCopy[lang].title);
    expect(document.body.textContent).toContain(line);
  });

  // The shell writes its own title again when the language changes; the landing's must win.
  it('keeps its own title after the language is changed', async () => {
    stubApi(sample.subscriptions);
    visit('/monitoring/ai-visibility?lang=en');
    await heading(monitoringLandingCopy.en.title);
    await waitFor(() => expect(document.title).toBe(monitoringLandingCopy.en.documentTitle));
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name: 'Українська' }));
    await heading(monitoringLandingCopy.uk.title);
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(document.title).toBe(monitoringLandingCopy.uk.documentTitle);
  });

  it('is the not-found screen while monitoring is off', async () => {
    stubApi(null);
    visit('/monitoring/ai-visibility?lang=en');
    expect(await screen.findByText(siteChromeCopy.en.notFound.body)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: monitoringLandingCopy.en.title })).toBeNull();
    expect(screen.queryByText(monitoringPricingCopy.en.heading)).toBeNull();
  });

  /** What takes focus from here on, in order. */
  function recordFocus() {
    const focused: EventTarget[] = [];
    const record = (event: Event) => {
      if (event.target !== null) focused.push(event.target);
    };
    document.addEventListener('focus', record, true);
    return { focused, stop: () => document.removeEventListener('focus', record, true) };
  }

  /** Presses Retry on the failed page and reports what takes focus afterwards. */
  async function retryAfterFailure(next: MonitoringOffers | 'down') {
    stubApi('down');
    visit('/monitoring/ai-visibility?lang=en');
    const alert = await screen.findByRole('alert');
    const button = screen.getByRole('button', { name: monitoringLandingCopy.en.retry });
    button.focus();
    stubApi(next);
    const record = recordFocus();
    fireEvent.click(button);
    expect(button).not.toBeInTheDocument();
    return { alert, record };
  }

  it('offers a retry when the prices cannot be read', async () => {
    stubApi('down');
    visit('/monitoring/ai-visibility?lang=en');
    expect(await screen.findByRole('alert')).toHaveTextContent(monitoringLandingCopy.en.loadFailed);
    expect(screen.getByRole('button', { name: monitoringLandingCopy.en.retry })).toBeVisible();
  });

  it('moves focus once, to the title, when the retry works', async () => {
    const { record } = await retryAfterFailure(sample.subscriptions);
    const title = await heading(monitoringLandingCopy.en.title);
    await waitFor(() => expect(document.activeElement).toBe(title));
    record.stop();
    // The alert that was on screen at the click is never focused again on the way.
    expect(record.focused).toEqual([title]);
  });

  it('moves focus once, to the new message, when the retry fails as well', async () => {
    const { alert, record } = await retryAfterFailure('down');
    await waitFor(() => expect(screen.getByRole('alert')).not.toBe(alert));
    const again = screen.getByRole('alert');
    // The test DOM focuses anything, a browser only what can take it.
    expect(again).toHaveAttribute('tabindex', '-1');
    await waitFor(() => expect(document.activeElement).toBe(again));
    record.stop();
    expect(record.focused).toHaveLength(1);
    expect(record.focused[0]).toBe(again);
  });

  it('leaves focus alone when the first read works', async () => {
    stubApi(sample.subscriptions);
    visit('/monitoring/ai-visibility?lang=en');
    await heading(monitoringLandingCopy.en.title);
    expect(document.activeElement).toBe(document.body);
  });

  it('offers no snapshot when the server does not', async () => {
    stubApi({ ...sample.subscriptions, snapshotAvailable: false });
    visit('/monitoring/ai-visibility?lang=en');
    const copy = monitoringLandingCopy.en;
    await heading(copy.title);
    expect(screen.queryByRole('link', { name: copy.snapshotLink })).toBeNull();
    expect(screen.queryByRole('heading', { name: copy.snapshotTitle })).toBeNull();
    expect(screen.getByRole('link', { name: copy.seePlans })).toBeInTheDocument();
  });

  it.each([
    ['there is no session', 401],
    ['the visitor is signed in', 200],
  ])('keeps its title when, after the prices, it turns out that %s', async (_case, status) => {
    let answerSession: () => void = () => undefined;
    const session = new Promise<void>((resolve) => (answerSession = resolve));
    const account = { id: 'a1', email: 'owner@clinic.example', emailVerified: true };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const { pathname } = new URL(input);
        if (pathname === '/billing/prices') {
          return Response.json({ success: true, data: sample, error: null });
        }
        await session;
        const signedIn = status === 200 && pathname === '/auth/me';
        return Response.json(
          {
            success: signedIn,
            data: signedIn ? account : null,
            error: signedIn ? null : { code: 'UNAUTHORIZED', message: 'No session' },
          },
          { status: signedIn ? 200 : 401 },
        );
      }),
    );
    visit('/monitoring/ai-visibility?lang=en');
    const { documentTitle, title } = monitoringLandingCopy.en;
    await heading(title);
    await waitFor(() => expect(document.title).toBe(documentTitle));
    await act(async () => answerSession());
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(document.title).toBe(documentTitle);
  });
});

// The green ring belongs to dark surfaces; every panel these styles add is light, the retry
// window's body included, so the shared selection ring is the one to use there.
it('draws no green focus ring in the monitoring styles', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-public.css'), 'utf8');
  expect(css).not.toContain('--term-green');
});

// The test DOM lays nothing out, so the rules that stop a price from breaking are read.
it.each([
  ['.monitoring-offer__price .home__price', 'white-space: nowrap;'],
  ['.monitoring-offer__amount', 'white-space: nowrap;'],
  ['.monitoring-offer__approx-part', 'display: inline-block;'],
])('keeps a price in one piece with %s', (selector, declaration) => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-public.css'), 'utf8');
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}');
  const rule = rules.find((text) => text.split('{')[0]?.trim() === selector);
  expect(rule?.split('{')[1]).toContain(declaration);
});
