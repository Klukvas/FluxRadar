import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { copy, type Language } from './i18n';
import { paymentTrustCopy } from './payment-trust';
import { PricingPage } from './PricingPage';
import { pricingPageCopy } from './pricing-page-copy';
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
/** The approximations under the first price, one string per currency. */
const approximations = () =>
  [
    ...document
      .querySelector('.monitoring-offer__approx')!
      .querySelectorAll('.monitoring-offer__approx-part'),
  ].map((part) => (part.textContent ?? '').replaceAll('\u00a0', ' '));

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
    for (const price of ['$29 USD', '$79 USD', '$249 USD']) {
      expect(view.getByText(price)).toBeInTheDocument();
    }
    expect(offerText()).toContain('Sites: 10');
    expect(offerText()).toContain('Tracked questions: 300');
    expect(offerText()).toContain('Claude with web search, priority questions: 25');
    expect(offerText()).toContain('the remaining questions (50)');
    expect(offerText()).toContain(
      'A monthly Basic scan of each site, with its own limit of AI assistant requests',
    );
    expect(offerText()).toContain('Monthly PDF report with your branding');
    expect(offerText()).toContain('Extra site: $15 USD per month');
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
    expect(view.getByText('$290 USD')).toBeInTheDocument();
    expect(offerText()).toContain('about $24.17 USD per month');
    expect(view.getAllByText('2 months free')).toHaveLength(3);
    expect(offerText()).toContain('Extra site: $150 USD per year');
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
    expect(approximations()).toEqual([
      '≈ ₴1,220 (NBU, 28 Dec 2026)',
      '≈ PLN 105 (NBP, 24 Dec 2026)',
    ]);
    expect(offerText()).not.toContain('·');
  });

  it('writes the approximations the Ukrainian way', async () => {
    await showPricing(offers, 'uk');
    await findBlock();
    expect(approximations()).toEqual([
      '≈ 1 220 грн (НБУ, 28.12.2026)',
      '≈ 105 zł (НБП, 24.12.2026)',
    ]);
  });

  it('keeps only the zloty figure when there is no hryvnia rate', async () => {
    await showPricing({ ...offers, fx: { uah: null, pln: offers.fx!.pln } });
    await findBlock();
    expect(offerText()).toContain('≈ PLN 105 (NBP, 24 Dec 2026)');
    expect(offerText()).not.toContain('NBU');
  });

  it.each([null, undefined])('keeps only the USD note when fx is %s', async (fx) => {
    await showPricing({ ...offers, fx });
    await findBlock();
    expect(offerText()).not.toContain('≈ ₴');
    expect(offerText()).not.toContain('PLN');
    expect(offerText()).toContain('Prices are set in USD.');
  });

  it('dates the one-time hryvnia estimates while the offer is shown', async () => {
    await showPricing(offers, 'uk');
    await findBlock();
    expect(screen.getByText('орієнтовно ≈1 760 грн (НБУ, 23.12.2026)')).toBeInTheDocument();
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
    expect(offerText()).toContain('Extra site: $17 USD per month');
  });

  // Figures no configuration of ours has: a price or a limit written into the component
  // instead of read from the offer shows up here.
  it('takes every figure on every card from the offer', async () => {
    const figures = {
      Monitor: [3_300, 33_100, 4, 27, 17, 0, 0, 7],
      Pro: [8_800, 88_300, 6, 140, 60, 80, 13, 8],
      Agency: [26_100, 261_700, 14, 420, 130, 290, 45, 9],
    } as const;
    const odd = withTiers((tier) => {
      const [month, year, sites, questions, weekly, rotation, claude, competitors] =
        figures[tier.tier];
      return {
        priceMonthlyCents: month,
        priceAnnualCents: year,
        siteLimit: sites,
        questionLimit: questions,
        weeklyQuestions: weekly,
        monthlyRotationQuestions: rotation,
        claudeQuestions: claude,
        competitorLimit: competitors,
      };
    });
    await showPricing({
      ...odd,
      fx: null,
      extraSite: { ...odd.extraSite, priceMonthlyCents: 1_700, priceAnnualCents: 17_100 },
    });
    await findBlock();
    const cards = [...document.querySelectorAll('.monitoring-offer__card')].map((card) =>
      [...card.querySelectorAll('h3, .monitoring-offer__price, li, .home__plan-limits, a')].map(
        (line) => (line.textContent ?? '').replaceAll('\u00a0', ' '),
      ),
    );
    const weekly = (count: number) =>
      `Every week: ChatGPT and Perplexity with web search, Gemini from model knowledge with no search. Questions each week: ${count}`;
    const scan = (plan: string) =>
      `A monthly ${plan} scan of each site, with its own limit of AI assistant requests`;
    expect(cards).toEqual([
      [
        'Monitor',
        '$33 USD per month',
        'Sites: 4',
        'Tracked questions: 27',
        weekly(17),
        'Competitors per site: up to 7',
        scan('Basic'),
        'No PDF report',
        'Choose Monitor',
      ],
      [
        'Pro',
        '$88 USD per month',
        'Sites: 6',
        'Tracked questions: 140',
        weekly(60),
        'Every month: the remaining questions (80)',
        'Every month: Claude with web search, priority questions: 13',
        'Competitors per site: up to 8',
        scan('Complete'),
        'Monthly PDF report',
        'Choose Pro',
      ],
      [
        'Agency',
        '$261 USD per month',
        'Sites: 14',
        'Tracked questions: 420',
        weekly(130),
        'Every month: the remaining questions (290)',
        'Every month: Claude with web search, priority questions: 45',
        'Competitors per site: up to 9',
        scan('Complete'),
        'Monthly PDF report with your branding',
        'Extra site: $17 USD per month',
        'Choose Agency',
      ],
    ]);
    fireEvent.click(screen.getByRole('radio', { name: 'Yearly' }));
    expect(offerText()).toContain('$331 USD per year');
    expect(offerText()).toContain('about $27.58 USD per month');
    expect(offerText()).toContain('$2,617 USD per year');
    expect(offerText()).toContain('Extra site: $171 USD per year');
  });

  it('draws no hryvnia line or bare zloty date when only the zloty rate is missing', async () => {
    await showPricing({ ...offers, fx: { uah: offers.fx!.uah, pln: null } });
    await findBlock();
    expect(offerText()).toContain('≈ ₴1,220 (NBU, 28 Dec 2026)');
    expect(offerText()).not.toContain('PLN');
    expect(offerText()).not.toContain('NBP');
    expect(approximations()).toHaveLength(1);
  });

  it('offers no switch when there is only one period to choose', async () => {
    await showPricing(withTiers(() => ({ availableAnnual: false })));
    const view = await findBlock();
    expect(view.queryByRole('radiogroup')).toBeNull();
    expect(view.getByText('$29 USD')).toBeInTheDocument();
  });

  it('puts the yearly approximation directly under the price', async () => {
    await showPricing(offers);
    const view = await findBlock();
    fireEvent.click(view.getByRole('radio', { name: 'Yearly' }));
    for (const price of document.querySelectorAll('.monitoring-offer__price')) {
      expect(price.nextElementSibling).toHaveClass('monitoring-offer__approx');
    }
  });

  it.each([
    ['while the offer is shown', offers, 'орієнтовно ≈1 760 грн (НБУ, 23.12.2026)'],
    ['with monitoring off', null, 'орієнтовно ≈1 760 грн'],
  ])('writes the estimate in the Basic dialog %s', async (_when, subscriptions, estimate) => {
    stubPrices(subscriptions);
    render(
      <PricingPage
        language="uk"
        signedIn={false}
        onLanguageChange={vi.fn()}
        planActions={{ onChoosePlan: vi.fn(), onGuestAccount: vi.fn() }}
      />,
    );
    await waitFor(() => expect(block() === null).toBe(subscriptions === null));
    await new Promise((done) => setTimeout(done, 0));
    fireEvent.click(screen.getByRole('button', { name: copy.uk.pricing.chooseBasic }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByText(estimate)).toBeInTheDocument();
  });

  it.each(['uk', 'ru'] as const)('never speaks of a trial in %s', async (language) => {
    await showPricing(offers, language);
    await findBlock();
    expect(offerText()).not.toMatch(/пробн|trial/i);
  });
});

// A no-break space is drawn double width in this font, so the line break is stopped by CSS.
it.each([
  ['en', 'Yearly', 'Monthly', '$24.17 USD'],
  ['ru', 'Годовая оплата', 'Помесячная оплата', '$24,17 USD'],
] as const)(
  'keeps an amount inside a sentence whole in %s',
  async (language, year, month, about) => {
    await showPricing(offers, language);
    await findBlock();
    const amounts = () =>
      [...document.querySelectorAll('.monitoring-offer__amount')].map((node) => node.textContent);
    fireEvent.click(screen.getByRole('radio', { name: year }));
    expect(amounts()).toContain(about);
    expect(amounts()).toContain('$150 USD');
    fireEvent.click(screen.getByRole('radio', { name: month }));
    expect(amounts()).toEqual(['$15 USD']);
    expect(block()!.textContent).not.toContain('\u00a0USD');
  },
);

// Written out here: Gemini is asked without search, and a change of the copy that says
// otherwise, or drops the scan's own limit, has to show.
it.each([
  [
    'uk',
    'Щотижня: ChatGPT і Perplexity з пошуком в інтернеті, Gemini зі знань моделі без пошуку. Запитань щотижня: 25',
    'Щомісяця перевірка Basic кожного сайту з власним лімітом запитів до ШІ-асистентів',
  ],
  [
    'ru',
    'Каждую неделю: ChatGPT и Perplexity с поиском в интернете, Gemini из знаний модели без поиска. Вопросов еженедельно: 25',
    'Каждый месяц проверка Basic каждого сайта со своим лимитом запросов к ИИ-ассистентам',
  ],
] as const)('says what is asked each week and month in %s', async (language, weekly, scan) => {
  await showPricing(offers, language);
  await findBlock();
  const lines = [...document.querySelectorAll('.monitoring-offer__card li')].map(
    (line) => line.textContent,
  );
  expect(lines).toContain(weekly);
  expect(lines).toContain(scan);
});

it.each([
  ['uk', 'Помісячна оплата', 'Річна оплата'],
  ['ru', 'Помесячная оплата', 'Годовая оплата'],
] as const)('names the billing periods in %s', async (language, month, year) => {
  await showPricing(offers, language);
  await findBlock();
  expect(screen.getByRole('radio', { name: month })).toBeChecked();
  expect(screen.getByRole('radio', { name: year })).not.toBeChecked();
});

// The API refunds a yearly plan by the days left, not by whole months.
it.each([
  [
    'en',
    'Yearly plans: on request, a pro-rata refund for the unused part of the year; the subscription ends when the refund is made.',
  ],
  [
    'uk',
    'Річні тарифи: на ваш запит — пропорційне повернення за невикористану частину року; підписка завершується, щойно кошти повернуто.',
  ],
  [
    'ru',
    'Годовые тарифы: по запросу — пропорциональный возврат за неиспользованную часть года; подписка заканчивается, как только деньги возвращены.',
  ],
] as const)(
  'states the yearly refund by the unused part of the year in %s',
  async (language, said) => {
    await showPricing(offers, language);
    await findBlock();
    expect(screen.getByText(said, { selector: 'li' })).toBeInTheDocument();
  },
);

describe.each(['en', 'uk', 'ru'] as const)('the pricing page wording in %s', (language) => {
  const page = pricingPageCopy[language];
  const { monitoringSubscription } = page;
  const oneTime = copy[language].faq.sections
    .find((section) => section.id === 'buying')!
    .entries.find((entry) => entry.question === monitoringSubscription.question)!;
  const answerText = () => screen.getByText(monitoringSubscription.question).parentElement!;
  const trust = () => document.querySelector('.payment-trust')!.textContent;

  it('keeps the one-time heading, answer and payment line while monitoring is off', async () => {
    await showPricing(null, language);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(page.title);
    for (const paragraph of oneTime.answer) expect(answerText()).toHaveTextContent(paragraph);
    expect(trust()).toBe(paymentTrustCopy[language]);
  });

  it('covers the subscription in the heading, answer and payment line once offered', async () => {
    await showPricing(offers, language);
    await findBlock();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(page.monitoringTitle);
    expect(screen.getAllByText(monitoringSubscription.question)).toHaveLength(1);
    for (const paragraph of monitoringSubscription.answer) {
      expect(answerText()).toHaveTextContent(paragraph);
    }
    for (const paragraph of oneTime.answer) {
      expect(answerText().textContent).not.toContain(paragraph);
    }
    expect(trust()).toContain(page.reportsPaymentTrust);
    expect(trust()).not.toContain(paymentTrustCopy[language]);
  });

  // The heading is swapped after load: a longer one would push the page down a line.
  it('swaps in a heading no longer than the one it replaces', () => {
    expect(page.monitoringTitle.length).toBeLessThanOrEqual(page.title.length);
  });

  it('says the subscription renews by itself and where its terms are', () => {
    const said = {
      en: [
        'renews automatically until you cancel',
        'keep access until the end of the paid period',
        'under “Payment terms” in the monitoring block',
      ],
      uk: [
        'поновлюється автоматично, доки ви її не скасуєте',
        'доступ зберігається до кінця оплаченого періоду',
        '«Умовах оплати»',
      ],
      ru: [
        'продлевается автоматически, пока вы её не отмените',
        'доступ сохраняется до конца оплаченного периода',
        '«Условиях оплаты»',
      ],
    };
    for (const phrase of said[language]) expect(monitoringSubscription.answer[1]).toContain(phrase);
  });
});

const META = [
  'meta[name="description"]',
  'meta[property="og:title"]',
  'meta[property="og:description"]',
  'meta[name="twitter:title"]',
  'meta[name="twitter:description"]',
];
const metaContents = () =>
  META.map((selector) => document.head.querySelector(selector)?.getAttribute('content'));

/** The real app, so that the shell's own title and description are written as well. */
async function visitPricing(path: string, subscriptions: MonitoringOffers | null) {
  window.history.replaceState(null, '', path);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      new URL(input).pathname === '/billing/prices'
        ? Response.json({ success: true, data: { ...sample, subscriptions }, error: null })
        : Response.json(
            { success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'No' } },
            { status: 401 },
          ),
    ),
  );
  render(<App />);
  await act(() => new Promise((done) => setTimeout(done, 0)));
}

describe('the title and description of the pricing page', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  const expectMonitoringMetadata = (language: Language) => {
    const { monitoringDocumentTitle: title, monitoringDescription: description } =
      pricingPageCopy[language];
    expect(document.title).toBe(title);
    expect(metaContents()).toEqual([description, title, description, title, description]);
  };

  it('describes the English page in these words', async () => {
    await visitPricing('/pricing', offers);
    const said =
      'Compare the one-time Basic and Complete website audits and the AI visibility monitoring subscription: prices, checks, limits and reports.';
    await waitFor(() => expect(metaContents()[0]).toBe(said));
  });

  it.each([
    ['/pricing', 'en'],
    ['/uk/pricing', 'uk'],
    ['/ru/pricing', 'ru'],
  ] as const)('covers monitoring at %s once it is offered', async (path, language) => {
    await visitPricing(path, offers);
    await waitFor(() => expectMonitoringMetadata(language));
  });

  it('stays as the shell wrote it while monitoring is off', async () => {
    await visitPricing('/pricing', null);
    expect(document.title).toBe(copy.en.seo.pricing.title);
    expect(metaContents()[0]).toBe(copy.en.seo.pricing.description);
  });

  it('still covers monitoring after the language is changed', async () => {
    await visitPricing('/pricing', offers);
    await waitFor(() => expectMonitoringMetadata('en'));
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name: 'Українська' }));
    await waitFor(() => expectMonitoringMetadata('uk'));
  });

  it('leaves the title to the sign-up dialog and takes it back after', async () => {
    await visitPricing('/pricing', offers);
    await waitFor(() => expectMonitoringMetadata('en'));
    fireEvent.click(screen.getByRole('button', { name: copy.en.pricing.chooseComplete }));
    await screen.findByRole('dialog');
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(document.title).not.toBe(pricingPageCopy.en.monitoringDocumentTitle);
    window.history.back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expectMonitoringMetadata('en'));
  });
});
