import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';

// The public /faq page has to answer, in plain language, what every FluxRadar
// check looks at and where the honest limits are. These tests assert on the
// load-bearing claims — the ones a buyer would act on — rather than on whole
// paragraphs, so the copy can be edited without breaking the suite.

function stubApi(handler: (path: string) => Response): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((input: RequestInfo | URL) =>
    Promise.resolve(handler(new URL(String(input)).pathname)),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderFaq(): ReturnType<typeof vi.fn> {
  window.history.replaceState(null, '', '/faq');
  const fetchMock = stubApi(
    () => new Response(JSON.stringify({ success: true, data: null, error: null })),
  );
  render(<App />);
  return fetchMock;
}

function switchLanguageToUkrainian() {
  fireEvent.click(screen.getByRole('combobox', { name: 'Language' }));
  fireEvent.click(screen.getByRole('option', { name: 'Українська' }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('/faq route', () => {
  it('renders the FAQ without waiting on a session, and asks for nothing else', async () => {
    window.history.replaceState(null, '', '/faq');
    // The session request never answers: a public document must not depend on it.
    const fetchMock = vi.fn(() => new Promise<Response>(() => undefined));
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    expect(
      await screen.findByRole('heading', { name: 'Every check, explained in plain language' }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/faq');
    // The only requests are the session read the header follows, the public prices
    // (is monitoring on sale?) and the support launcher asking whether to show
    // itself — none answers here, and the document rendered anyway.
    expect(
      fetchMock.mock.calls.map((call) => new URL(String((call as unknown[])[0])).pathname).sort(),
    ).toEqual(['/auth/me', '/billing/prices', '/support/status']);
  });

  it('links every index entry to a section that exists on the page', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    const index = screen.getByRole('navigation', { name: 'CONTENTS' });
    const anchors = within(index).getAllByRole('link');
    expect(anchors.length).toBeGreaterThanOrEqual(10);
    for (const anchor of anchors) {
      const href = anchor.getAttribute('href') ?? '';
      expect(href.startsWith('#faq-')).toBe(true);
      expect(document.getElementById(href.slice(1))).not.toBeNull();
    }
  });

  it('offers a way back to the home page and the full coverage document', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(screen.getByRole('link', { name: /Back to home/i })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Audit coverage' })).toHaveAttribute('href', '/checks');
  });
});

// Regression: /faq and /blog were the only pages that abbreviated the header.
// Every page now lists the same workspace row. FAQ and the blog live in the
// footer, so a reader moving between pages does not watch the header change.
// The menu is named in the page's language, so a Ukrainian page is found by its
// Ukrainian name.
const SITE_MENU = /^(Site menu|Меню сайту)$/;

describe('/faq header is the platform header', () => {
  const ENGLISH_ROW = ['Home', 'Sign in'];

  function headerNav(): HTMLElement {
    return screen.getByRole('navigation', { name: SITE_MENU });
  }

  /** Every destination the header offers, in the order it offers them. */
  function destinations(nav: HTMLElement): string[] {
    return Array.from(nav.querySelectorAll('.menubar__item')).map(
      (item) => item.textContent?.trim() ?? '',
    );
  }

  it('offers every destination the rest of the site offers, in the same order', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(destinations(headerNav())).toEqual(ENGLISH_ROW);
    expect(within(headerNav()).getByRole('link', { name: 'FluxRadar' })).toHaveAttribute(
      'href',
      '/',
    );
  });

  it('ships the same row as the other public documents', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });
    const faqRow = destinations(headerNav());

    cleanup();
    window.history.replaceState(null, '', '/checks');
    render(<App />);
    await screen.findByRole('heading', { name: 'Audit coverage' });

    expect(destinations(screen.getByRole('navigation', { name: 'Site menu' }))).toEqual(faqRow);
  });

  it('keeps the public destinations as real links, not scripted buttons', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    const nav = headerNav();
    expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(within(nav).queryByRole('link', { name: 'FAQ' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Blog' })).not.toBeInTheDocument();
    const footer = document.querySelector('footer') as HTMLElement;
    expect(within(footer).getByRole('link', { name: 'FAQ' })).toHaveAttribute('href', '/faq');
    expect(within(footer).getByRole('link', { name: 'Field notes' })).toHaveAttribute(
      'href',
      '/blog',
    );
  });

  // public-header-session.test.tsx covers the signed-in workspace links.
  it('omits all workspace destinations for guests', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    const nav = headerNav();
    for (const label of ['My sites', 'Scan', 'Reports', 'Integrations']) {
      expect(within(nav).queryByText(label)).toBeNull();
    }
  });

  it('tells a screen reader that the FAQ is the page that is open', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    const footer = document.querySelector('footer') as HTMLElement;
    expect(within(footer).getByRole('link', { name: 'FAQ' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(headerNav()).getByRole('link', { name: 'Home' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('opens and closes the full-screen menu a narrow viewport gets', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    const sheet = document.getElementById('menubar-links');
    const toggle = screen.getByRole('button', { name: 'Open menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(sheet).not.toHaveClass('is-open');

    fireEvent.click(toggle);
    expect(sheet).toHaveClass('is-open');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // The sheet's own close button, not the burger that opened it: both answer
    // to "Close menu" once the sheet is up.
    const close = document.querySelector('.menubar__close');
    fireEvent.click(close as Element);
    expect(sheet).not.toHaveClass('is-open');
    fireEvent.click(toggle);
    within(headerNav()).getByRole('link', { name: 'Sign in' }).focus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(toggle).toHaveFocus();
    expect(sheet).not.toHaveClass('is-open');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the language switch the rest of the site uses', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    switchLanguageToUkrainian();

    const nav = headerNav();
    expect(destinations(nav)).toEqual(['Головна', 'Увійти']);
    expect(within(nav).getByRole('link', { name: 'Головна' })).toHaveAttribute('href', '/uk');
    const footer = document.querySelector('footer') as HTMLElement;
    expect(within(footer).getByRole('link', { name: 'FAQ' })).toHaveAttribute('href', '/uk/faq');
    expect(within(footer).getByRole('link', { name: 'Нотатки з практики' })).toHaveAttribute(
      'href',
      '/blog',
    );
  });
});

describe('/faq content — what each check does', () => {
  it('explains the SEO module concretely', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    const section = screen.getByRole('heading', {
      name: 'SEO — being found by search engines',
    }).parentElement as HTMLElement;
    expect(within(section).getByText(/Twenty-eight rule-based checks/i)).toBeInTheDocument();
    expect(within(section).getByText(/canonical tags/i)).toBeInTheDocument();
    // The internal-linking checks are part of the count, so the answer names them.
    expect(
      within(section).getByText(/pages the sitemap lists that nothing links to/i),
    ).toBeInTheDocument();
    expect(within(section).getByText(/held by a single internal link/i)).toBeInTheDocument();
    // It must not promise ranking data the scan cannot produce.
    expect(within(section).getByText(/Not from a scan/i)).toBeInTheDocument();
  });

  it('names the AI crawlers and explains the paid provider visibility check', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(screen.getByText(/OAI-SearchBot, Claude-SearchBot, PerplexityBot/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /Basic and Complete include provider-backed AI visibility checks\. FluxRadar first asks/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/asks both Anthropic \(Claude\) and OpenAI \(ChatGPT\)/i),
    ).toBeInTheDocument();
    // The opt-in providers must be described as receiving nothing by default,
    // because that is the promise the pre-purchase notice makes.
    expect(
      screen.getByText(/off by default and receive nothing at all unless you select them/i),
    ).toBeInTheDocument();
  });

  it('describes security as a passive OWASP ASVS profile, not a penetration test', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(
      screen.getByRole('heading', { name: 'Security — the public OWASP ASVS profile' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/no fuzzing, no injection attempt/i)).toBeInTheDocument();
    expect(screen.getByText(/does not claim ASVS compliance on your behalf/i)).toBeInTheDocument();
  });

  it('names the accessibility standards and refuses to claim conformance', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(
      screen.getByRole('heading', {
        name: 'Accessibility — WCAG 2.2, EN 301 549, Section 508',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/EN 301 549 \(the European public-sector requirement\)/),
    ).toBeInTheDocument();
    expect(screen.getByText(/no automated tool can honestly offer that/i)).toBeInTheDocument();
  });

  it('explains structured data and social previews', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(screen.getByText(/machine-readable block \(JSON-LD\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Open Graph and card tags/i)).toBeInTheDocument();
  });

  it('explains the privacy and consent signals without claiming a GDPR audit', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(screen.getByText(/does not click a banner/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Is this a GDPR audit?' })).toBeInTheDocument();
  });

  it('is explicit that Core Web Vitals come from Google data, not from the crawler', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(
      screen.getByRole('heading', { name: 'Do you measure Core Web Vitals?' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Not from our own crawler/i)).toBeInTheDocument();
    expect(screen.getByText(/PageSpeed Insights and field metrics/i)).toBeInTheDocument();
    expect(
      screen.getByText(/reported as unavailable rather than filled in with a guess/i),
    ).toBeInTheDocument();
  });

  it('separates what is public from what needs a connected data source', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(
      screen.getByRole('heading', { name: 'What is public, and what needs a connection' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/needs nothing from you but a public address/i)).toBeInTheDocument();
    // Named in the SEO answer too, so both mentions are expected here.
    expect(screen.getAllByText(/Google Search Console or Bing Webmaster Tools/)).toHaveLength(2);
    expect(screen.getByText(/instead of inventing a number/i)).toBeInTheDocument();
  });

  it('explains the profile, scan and report workflow', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(screen.getByRole('heading', { name: 'What is a profile?' })).toBeInTheDocument();
    expect(screen.getByText(/does not start a scan and does not charge you/i)).toBeInTheDocument();
    expect(screen.getByText(/Basic results are kept for 30 days/i)).toBeInTheDocument();
  });

  it('states the price of both products and that Complete has no add-on', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    expect(screen.getByText(/Basic \(\$39\)/)).toBeInTheDocument();
    expect(screen.getByText(/Complete \(\$87\)/)).toBeInTheDocument();
    expect(
      screen.getByText(/no extra "full audit" item to buy on top of Complete/i),
    ).toBeInTheDocument();
  });
});

describe('/faq content — Ukrainian', () => {
  it('renders the same sections in Ukrainian after switching language', async () => {
    renderFaq();
    await screen.findByRole('heading', { name: 'Every check, explained in plain language' });

    switchLanguageToUkrainian();

    expect(
      screen.getByRole('heading', { name: 'Кожна перевірка простими словами' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Безпека — публічний профіль OWASP ASVS' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Доступність — WCAG 2.2, EN 301 549, Section 508' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Двадцять вісім правил/)).toBeInTheDocument();
    expect(screen.getByText(/Не власним обходом/)).toBeInTheDocument();
    expect(screen.getAllByText(/Google Search Console або Bing Webmaster Tools/)).toHaveLength(2);
    // The Ukrainian page must be a real translation, not English fallback text.
    expect(screen.queryByText(/Twenty-eight rule-based checks/i)).not.toBeInTheDocument();
  });
});
