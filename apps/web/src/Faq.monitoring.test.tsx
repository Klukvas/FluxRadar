// "Is this a subscription?" on /faq: the one-time answer until the public prices say that
// monitoring is on sale, then the pricing page's answer, pointing at that page for the terms.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { copy, type Language } from './i18n';
import { pricingPageCopy } from './pricing-page-copy';
import { publicPagePath } from './public-page-routing';
import { readPageLoadPrices, resetPublicPrices } from './public-prices';
import type { MonitoringOffers } from './use-monitoring-offers';

const SAMPLE_PATH = '../api/src/billing-http/fixtures/prices-monitoring.sample.json';
const sample = JSON.parse(readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8')) as {
  readonly subscriptions: MonitoringOffers;
};
const offers = sample.subscriptions;
/** How the last paragraph ends on /faq, and on /pricing where the terms are on the same page. */
const TERMS_POINTER = {
  en: {
    faq: 'under “Payment terms” on the Pricing page.',
    pricing: 'under “Payment terms” in the monitoring block.',
  },
  uk: { faq: '«Умовах оплати» на сторінці цін.', pricing: '«Умовах оплати» в блоці моніторингу.' },
  ru: {
    faq: '«Условиях оплаты» на странице цен.',
    pricing: '«Условиях оплаты» в блоке мониторинга.',
  },
};
const nothingToBuy: MonitoringOffers = {
  ...offers,
  tiers: offers.tiers.map((tier) => ({
    ...tier,
    availableMonthly: false,
    availableAnnual: false,
  })),
};

type PricesAnswer = () => Promise<Response>;

const pricesWith =
  (subscriptions: MonitoringOffers | null): PricesAnswer =>
  async () =>
    Response.json({ success: true, data: { ...sample, subscriptions }, error: null });

const pricesAnswering500: PricesAnswer = async () =>
  Response.json(
    { success: false, data: null, error: { code: 'INTERNAL', message: 'No' } },
    { status: 500 },
  );

const pricesUnreachable: PricesAnswer = () => Promise.reject(new TypeError('Failed to fetch'));

/**
 * Loads a page and returns once it has taken in the answer about prices. The answer is held
 * until this function has joined the page's own read, after the page did, so that "nothing
 * changed" cannot pass only because nothing had arrived yet.
 */
async function visit(page: 'faq' | 'pricing', language: Language, prices: PricesAnswer) {
  window.history.replaceState(null, '', publicPagePath(page, language));
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  const fetchMock = vi.fn(async (input: string) => {
    if (new URL(input).pathname !== '/billing/prices') {
      return Response.json(
        { success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'No' } },
        { status: 401 },
      );
    }
    await held;
    return prices();
  });
  const priceReads = () =>
    fetchMock.mock.calls.filter(([url]) => new URL(url).pathname === '/billing/prices').length;
  vi.stubGlobal('fetch', fetchMock);
  render(<App initialLanguage={language} />);
  expect(priceReads()).toBe(1);
  const read = readPageLoadPrices();
  await act(async () => {
    release();
    await read.catch(() => undefined);
  });
  // The structured data is written a microtask after the answer is drawn.
  await act(async () => {});
  expect(priceReads()).toBe(1);
  return { read };
}

const subscriptionCopy = (language: Language) => pricingPageCopy[language].monitoringSubscription;

const oneTimeEntry = (language: Language) =>
  copy[language].faq.sections
    .find((section) => section.id === 'buying')!
    .entries.find((entry) => entry.question === subscriptionCopy(language).question);

const soldAnswer = (language: Language) => [
  subscriptionCopy(language).answer[0]!,
  subscriptionCopy(language).faqLastParagraph,
];

const visibleAnswer = (language: Language) =>
  [
    ...screen
      .getByRole('heading', { name: subscriptionCopy(language).question })
      .parentElement!.querySelectorAll('p'),
  ].map((paragraph) => paragraph.textContent);

/** The same question in the page's FAQPage markup, of which there is exactly one block. */
function structuredAnswer(language: Language): string | undefined {
  const scripts = document.head.querySelectorAll('script[type="application/ld+json"]');
  const pages = [...scripts]
    .map(
      (script) =>
        JSON.parse(script.textContent ?? '{}') as {
          readonly '@type'?: string;
          readonly mainEntity?: readonly {
            readonly name: string;
            readonly acceptedAnswer: { readonly text: string };
          }[];
        },
    )
    .filter((data) => data['@type'] === 'FAQPage');
  expect(pages).toHaveLength(1);
  return pages[0]?.mainEntity?.find((item) => item.name === subscriptionCopy(language).question)
    ?.acceptedAnswer.text;
}

function expectAnswer(language: Language, paragraphs: readonly string[]): void {
  expect(visibleAnswer(language)).toEqual(paragraphs);
  expect(structuredAnswer(language)).toBe(paragraphs.join(' '));
}

afterEach(() => {
  cleanup();
  resetPublicPrices();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe.each(['en', 'uk', 'ru'] as const)(
  'the subscription question on /faq in %s',
  (language) => {
    it('asks it in the words the pricing page replaces', () => {
      expect(oneTimeEntry(language)).toBeDefined();
    });

    it('words the last paragraph as the pricing one, up to where the terms are', () => {
      const { answer, faqLastParagraph } = subscriptionCopy(language);
      const pricingLast = answer[answer.length - 1]!;
      const { faq, pricing } = TERMS_POINTER[language];
      expect(faqLastParagraph.endsWith(faq)).toBe(true);
      expect(pricingLast.endsWith(pricing)).toBe(true);
      expect(faqLastParagraph.slice(0, -faq.length)).toBe(pricingLast.slice(0, -pricing.length));
    });

    it.each([
      ['monitoring is off', null],
      ['no tier can be bought', nothingToBuy],
    ])('keeps the one-time answer while %s', async (_, subscriptions) => {
      const { read } = await visit('faq', language, pricesWith(subscriptions));
      await expect(read).resolves.toMatchObject({ subscriptions });
      expectAnswer(language, oneTimeEntry(language)!.answer);
    });

    it.each([
      ['the prices endpoint answers 500', pricesAnswering500],
      ['the prices request cannot be sent', pricesUnreachable],
    ])('keeps the one-time answer when %s', async (_, prices) => {
      const { read } = await visit('faq', language, prices);
      await expect(read).rejects.toThrow();
      expectAnswer(language, oneTimeEntry(language)!.answer);
    });

    it('covers the subscription once monitoring is sold', async () => {
      await visit('faq', language, pricesWith(offers));
      expectAnswer(language, soldAnswer(language));
    });

    it('leaves the pricing page pointing at its own monitoring block', async () => {
      await visit('pricing', language, pricesWith(offers));
      const question = () => screen.getByText(subscriptionCopy(language).question).parentElement!;
      await waitFor(() => expect(question()).toHaveTextContent(TERMS_POINTER[language].pricing));
      expect(question()).not.toHaveTextContent(TERMS_POINTER[language].faq);
    });
  },
);

describe('switching language on /faq while monitoring is sold', () => {
  // The page stays mounted, so the shell's one-time structured data must not be the last write.
  it('keeps the sold answer, on screen and in the structured data', async () => {
    await visit('faq', 'en', pricesWith(offers));
    expectAnswer('en', soldAnswer('en'));

    await act(async () => {
      window.history.pushState(null, '', publicPagePath('faq', 'uk'));
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await act(async () => {});

    expectAnswer('uk', soldAnswer('uk'));
  });
});
