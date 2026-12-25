import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SiteProfile } from '../api';
import { MonitoredSitesScreen } from './MonitoredSitesScreen';
import type { MonitoringSitesResponse } from './monitoring-api';
import { sitesCopy } from './sites-copy';

// The Agency site limit, split out of MonitoredSitesScreen.test.tsx to keep that file short.

const shop = { id: 'p-shop', name: 'Shop', domain: 'https://shop.example' } as SiteProfile;
const HOST = 'shop.example';

function response(overrides: Partial<MonitoringSitesResponse> = {}): MonitoringSitesResponse {
  return {
    access: { state: 'active', reason: null, accessEndsAt: '2027-02-01T00:00:00.000Z' },
    limits: {
      tier: 'Pro',
      siteLimit: 3,
      activeSites: 1,
      activationsUsed: 1,
      activationsAllowed: 2,
      questionLimit: 20,
      competitorLimit: 5,
    },
    sites: [
      {
        id: 'ms-1',
        siteProfileId: shop.id,
        name: 'Shop',
        domain: shop.domain,
        status: 'active',
        pausedReason: null,
        marketLanguage: 'en',
        activatedAt: '2027-01-02T10:00:00.000Z',
        pausedAt: null,
      },
    ],
    ...overrides,
  };
}

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function stubApi(handler: () => Response): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => handler()),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the Agency site limit', () => {
  const agencyLimits = (activeSites: number) => ({
    tier: 'Agency',
    siteLimit: 10,
    activeSites,
    activationsUsed: activeSites,
    activationsAllowed: 12,
    questionLimit: 100,
    competitorLimit: 10,
  });

  it('links Agency at the limit to the subscription screen to add extra sites', async () => {
    stubApi(() => envelope(response({ limits: agencyLimits(10) })));
    render(<MonitoredSitesScreen language="en" profiles={[shop]} />);
    const link = await screen.findByRole('link', { name: sitesCopy.en.extraSitesLink });
    expect(link.getAttribute('href')).toBe('/monitoring/subscription#subscription-extra-sites');
    expect(screen.getByText(sitesCopy.en.siteLimitReached)).toBeTruthy();
    expect(link.classList.contains('button')).toBe(true);
  });

  it('shows no such link to Agency with a free place', async () => {
    stubApi(() => envelope(response({ limits: agencyLimits(9) })));
    render(<MonitoredSitesScreen language="en" profiles={[shop]} />);
    await screen.findByText(HOST);
    expect(screen.queryByRole('link', { name: sitesCopy.en.extraSitesLink })).toBeNull();
  });

  it('shows no such link to a plan that cannot buy extra sites, even at its limit', async () => {
    stubApi(() =>
      envelope(response({ limits: { ...agencyLimits(3), tier: 'Pro', siteLimit: 3 } })),
    );
    render(<MonitoredSitesScreen language="en" profiles={[shop]} />);
    await screen.findByText(HOST);
    expect(screen.queryByRole('link', { name: sitesCopy.en.extraSitesLink })).toBeNull();
  });

  it('shows no such link while the payment is overdue: nothing can be bought then', async () => {
    stubApi(() =>
      envelope(
        response({
          access: { state: 'grace', reason: null, accessEndsAt: '2027-02-01T00:00:00.000Z' },
          limits: agencyLimits(10),
        }),
      ),
    );
    render(<MonitoredSitesScreen language="en" profiles={[shop]} />);
    await screen.findByText(HOST);
    expect(screen.queryByRole('link', { name: sitesCopy.en.extraSitesLink })).toBeNull();
  });

  it.each(['uk', 'ru'] as const)('words the link in %s', async (language) => {
    stubApi(() => envelope(response({ limits: agencyLimits(10) })));
    render(<MonitoredSitesScreen language={language} profiles={[shop]} />);
    expect(
      await screen.findByRole('link', { name: sitesCopy[language].extraSitesLink }),
    ).toBeTruthy();
  });
});

describe('the site limit sentence', () => {
  const sentences = {
    en: "You're using every site your plan includes.",
    uk: 'Ви додали всі сайти, що входять у ваш тариф.',
    ru: 'Вы добавили все сайты, которые входят в ваш тариф.',
  } as const;

  it.each(['en', 'uk', 'ru'] as const)('says it plainly in %s', async (language) => {
    stubApi(() =>
      envelope(
        response({
          limits: {
            tier: 'Agency',
            siteLimit: 10,
            activeSites: 10,
            activationsUsed: 10,
            activationsAllowed: 12,
            questionLimit: 100,
            competitorLimit: 10,
          },
        }),
      ),
    );
    render(<MonitoredSitesScreen language={language} profiles={[shop]} />);
    expect(await screen.findByText(sentences[language])).toBeTruthy();
  });
});
