import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Language } from './i18n';
import { PricingPage } from './PricingPage';
import { resetPublicPrices } from './public-prices';
import type { MonitoringOffers, MonitoringTierOffer } from './use-monitoring-offers';

const SAMPLE_PATH = '../api/src/billing-http/fixtures/prices-monitoring.sample.json';
const sample = JSON.parse(readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8')) as {
  readonly subscriptions: MonitoringOffers;
};
const offers = sample.subscriptions;

function withTiers(change: (tier: MonitoringTierOffer) => Partial<MonitoringTierOffer>) {
  return { ...offers, tiers: offers.tiers.map((tier) => ({ ...tier, ...change(tier) })) };
}

function stubPrices(subscriptions: MonitoringOffers | null) {
  const fetchMock = vi.fn(async () =>
    Response.json({ success: true, data: { ...sample, subscriptions }, error: null }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function showPricing(subscriptions: MonitoringOffers | null, language: Language = 'en') {
  const fetchMock = stubPrices(subscriptions);
  const page = render(
    <PricingPage
      language={language}
      signedIn={false}
      onLanguageChange={vi.fn()}
      planActions={{ onChoosePlan: vi.fn() }}
    />,
  );
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  // The offer is applied a microtask after the response is read.
  await new Promise((done) => setTimeout(done, 0));
  return page;
}

const block = () => document.querySelector<HTMLElement>('.monitoring-offer');
const offerText = () => (block()?.textContent ?? '').replaceAll('\u00a0', ' ');

async function findBlock() {
  await waitFor(() => expect(block()).not.toBeNull());
  return within(block()!);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetPublicPrices();
});

describe('the monitoring block on the pricing page', () => {
  it('draws nothing and leaves the one-time cards alone when monitoring is off', async () => {
    await showPricing(null, 'uk');
    expect(block()).toBeNull();
    expect(screen.getByText('орієнтовно ≈1 760 грн')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('NBU');
  });

  it('shows the three tiers with the prices, limits and coverage of the offer', async () => {
    await showPricing(offers);
    const view = await findBlock();
    expect(view.getByRole('heading', { name: 'AI visibility monitoring' })).toBeInTheDocument();
    for (const name of ['Monitor', 'Pro', 'Agency']) {
      expect(view.getByRole('heading', { level: 3, name })).toBeInTheDocument();
    }
    for (const price of ['$29', '$79', '$249']) {
      expect(view.getByText(price)).toBeInTheDocument();
    }
    expect(offerText()).toContain('Sites: 10');
    expect(offerText()).toContain('Tracked questions: 300');
    expect(offerText()).toContain('Claude with web search, priority questions: 25');
    expect(offerText()).toContain('the remaining questions (50)');
    expect(offerText()).toContain('A full Basic scan');
    expect(offerText()).toContain('Monthly PDF report with your branding');
    expect(offerText()).toContain('Extra site: $15 per month');
    expect(view.getByRole('link', { name: 'Choose Pro' })).toHaveAttribute(
      'href',
      '/monitoring/subscription?lang=en',
    );
    expect(view.getByRole('link', { name: 'How monitoring works' })).toHaveAttribute(
      'href',
      '/monitoring/ai-visibility?lang=en',
    );
  });

  it('switches to yearly prices and says 2 months free only for ten times the month', async () => {
    await showPricing(offers);
    const view = await findBlock();
    expect(view.queryByText('2 months free')).toBeNull();
    fireEvent.click(view.getByRole('radio', { name: 'Yearly' }));
    expect(view.getByText('$290')).toBeInTheDocument();
    expect(view.getByText('about $24.17 per month')).toBeInTheDocument();
    expect(view.getAllByText('2 months free')).toHaveLength(3);
    expect(offerText()).toContain('Extra site: $150 per year');
  });

  it('says nothing about free months when the yearly price is not ten months', async () => {
    await showPricing(withTiers((tier) => ({ priceAnnualCents: tier.priceMonthlyCents * 11 })));
    const view = await findBlock();
    fireEvent.click(view.getByRole('radio', { name: 'Yearly' }));
    expect(view.queryByText('2 months free')).toBeNull();
  });

  it('hides the tiers and periods that cannot be bought', async () => {
    await showPricing(
      withTiers((tier) => ({ availableMonthly: tier.tier === 'Monitor', availableAnnual: false })),
    );
    const view = await findBlock();
    expect(view.getByRole('heading', { level: 3, name: 'Monitor' })).toBeInTheDocument();
    expect(view.queryByRole('heading', { level: 3, name: 'Agency' })).toBeNull();
    expect(view.queryByRole('radio', { name: 'Yearly' })).toBeNull();
  });

  it('draws nothing when no tier can be bought', async () => {
    await showPricing(withTiers(() => ({ availableMonthly: false, availableAnnual: false })));
    expect(block()).toBeNull();
  });

  it('gives both approximate currencies with their source and date', async () => {
    await showPricing(offers);
    await findBlock();
    expect(offerText()).toContain('≈ ₴1,220 (NBU, 28 Dec 2026) · ≈ zł105 (NBP, 24 Dec 2026)');
  });

  it('writes the approximations the Ukrainian way', async () => {
    await showPricing(offers, 'uk');
    await findBlock();
    expect(offerText()).toContain('≈ 1 220 грн (NBU, 28.12.2026) · ≈ 105 zł (NBP, 24.12.2026)');
  });

  it('keeps only the zloty figure when there is no hryvnia rate', async () => {
    await showPricing({ ...offers, fx: { uah: null, pln: offers.fx!.pln } });
    await findBlock();
    expect(offerText()).toContain('≈ zł105 (NBP, 24 Dec 2026)');
    expect(offerText()).not.toContain('NBU');
  });

  it.each([null, undefined])('keeps only the USD note when fx is %s', async (fx) => {
    await showPricing({ ...offers, fx });
    await findBlock();
    expect(offerText()).not.toContain('≈ ₴');
    expect(offerText()).not.toContain('zł');
    expect(offerText()).toContain('Prices are set in USD.');
  });

  it('dates the one-time hryvnia estimates while the offer is shown', async () => {
    await showPricing(offers, 'uk');
    await findBlock();
    expect(screen.getByText('орієнтовно ≈1 760 грн (NBU, 23.12.2026)')).toBeInTheDocument();
  });

  it('never promises a charge currency or a trial', async () => {
    await showPricing(offers);
    await findBlock();
    expect(offerText()).not.toMatch(/charged in|trial/i);
  });

  it('offers the free snapshot only when the server says it is available', async () => {
    await showPricing(offers);
    const view = await findBlock();
    expect(view.getByRole('link', { name: 'Get a free snapshot' })).toHaveAttribute(
      'href',
      '/monitoring/snapshot?lang=en',
    );
    cleanup();
    resetPublicPrices();
    await showPricing({ ...offers, snapshotAvailable: undefined });
    await findBlock();
    expect(screen.queryByRole('link', { name: 'Get a free snapshot' })).toBeNull();
  });

  it('takes the Agency extra-site price from the offer', async () => {
    await showPricing({ ...offers, extraSite: { ...offers.extraSite, priceMonthlyCents: 1700 } });
    await findBlock();
    expect(offerText()).toContain('Extra site: $17 per month');
  });
});
