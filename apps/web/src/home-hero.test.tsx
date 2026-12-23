// The home page's first screen, as a small-business owner meets it: a plain
// title, the site form, what happens next and what it costs, and an example
// report beside it. What it must not bring back is the audit-station scenery —
// the terminal, the counters, the running ticker — that read as a tool for
// programmers.

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EXAMPLE_REPORT_PATH } from './app-routes';
import { HomeScreen } from './HomeScreen';
import { heroOfferCopy } from './hero-offer-copy';
import { copy, type Language } from './i18n';
import { BASIC_PRICE } from './tariff-prices';

afterEach(() => {
  cleanup();
});

const LANGUAGES: readonly Language[] = ['en', 'uk'];

function renderHome(language: Language, onStartSite = vi.fn()) {
  render(
    <HomeScreen
      signedIn={false}
      onStartSite={onStartSite}
      onChoosePlan={vi.fn()}
      onOpenWorkspace={vi.fn()}
      language={language}
      onLanguageChange={vi.fn()}
      authOpen={false}
      authAction={null}
      authMode="register"
      authError={null}
      onAuthError={vi.fn()}
      onAuthed={vi.fn(async () => undefined)}
      onCloseAuth={vi.fn()}
    />,
  );
  return onStartSite;
}

function hero(): HTMLElement {
  const title = screen.getByRole('heading', { level: 1 });
  return title.closest('section') as HTMLElement;
}

describe('home hero', () => {
  it.each<[Language, string]>([
    ['ru', 'Кого рекомендует ChatGPT — вас или конкурентов?'],
    ['en', 'Does ChatGPT recommend your business or your competitors?'],
    ['uk', 'Кого радить ChatGPT — вас чи конкурентів?'],
  ])('titles the page in plain words (%s)', (language, title) => {
    renderHome(language);
    const heading = screen.getByRole('heading', { level: 1, name: title });
    expect(heading).toHaveAttribute('id', 'home-title');
    // One sentence, read as written: no typed characters, no hidden copy.
    expect(heading).not.toHaveAttribute('aria-label');
    expect(heading.textContent).toBe(title);
  });

  // The dark panel is what keeps the copy's small text at AA; the platinum
  // example window beside it must not take it.
  it('puts the copy column on the dark panel and leaves the example window light', () => {
    renderHome('en');
    const column = screen.getByRole('heading', { level: 1 }).parentElement as HTMLElement;
    expect(column).toHaveClass('home-hero__panel');
    const window = screen.getByRole('region', { name: 'What you get' });
    expect(window).not.toHaveClass('home-hero__panel');
    expect(window.querySelector('.home-hero__panel')).toBeNull();
  });

  it.each(LANGUAGES)('shows no terminal, counters or ticker (%s)', (language) => {
    renderHome(language);
    const page = document.body;
    expect(page.querySelector('.home__instrument, .terminal, .home__ticker')).toBeNull();
    expect(page.querySelector('.home__proof, .home__account-label')).toBeNull();
    expect(page.querySelector('.home__type-char')).toBeNull();
    // The guest hero starts directly below the menu.
    const firstScreen = `${page.querySelector('.home__account-bar')?.textContent ?? ''} ${hero().textContent ?? ''}`;
    expect(firstScreen).not.toMatch(/AUDIT STATION|СТАНЦІЯ АУДИТУ|FLUXLAB|One URL|Одна адреса/);
  });

  it.each(['en', 'uk', 'ru'] as const)('starts a fresh check from both lower CTAs (%s)', (language) => {
    const start = renderHome(language);
    const home = copy[language].home;
    for (const name of [home.startPublicSite, home.lastCall.cta]) {
      fireEvent.click(screen.getByRole('button', { name }));
    }
    expect(start.mock.calls).toEqual([[null], [null]]);
  });

  it('keeps sign-in in the menu and the hero first for guests', () => {
    renderHome('en');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?lang=en');
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
    expect(document.querySelector('.home__account-bar')).toBeNull();
    expect(screen.getByRole('main').firstElementChild).toBe(hero());
  });

  it.each<[Language, readonly string[]]>([
    ['en', ['No passwords or site access', 'No subscription', 'Report in English or Ukrainian']],
    ['uk', ['Без паролів і доступу до сайту', 'Без підписки', 'Звіт українською']],
  ])('lists what the visitor can rely on (%s)', (language, items) => {
    renderHome(language);
    const lists = within(hero()).getAllByRole('list');
    const trust = lists.find((list) => list.closest('.home-hero__window') === null);
    // Explicit, because Safari drops the semantics of an unstyled list.
    expect(trust).toHaveAttribute('role', 'list');
    const listItems = within(trust as HTMLElement).getAllByRole('listitem');
    // The tick is decoration: drawn for the eye, hidden from a screen reader.
    expect(listItems.map((item) => item.textContent)).toEqual(items.map((item) => `✓${item}`));
    for (const item of listItems) {
      expect(item.querySelector('.home-hero__check')).toHaveAttribute('aria-hidden', 'true');
    }
  });

  // The note names the cheapest paid report's price, read from the same table
  // the tariff cards are, so a price change cannot leave the hero behind.
  it.each(LANGUAGES)('prices the full report from the tariff table (%s)', (language) => {
    renderHome(language);
    const note = within(hero()).getByText(new RegExp(BASIC_PRICE.replace('$', '\\$')));
    expect(note.textContent).not.toContain('{price}');
    expect(copy[language].home.hero.note).toContain('{price}');
    expect(copy[language].home.hero.note).not.toMatch(/\$\d/);
  });

  // The window is a slider of what a report holds now; its first slide is the
  // example report it used to be, word for word, and it is the slide shown
  // until the visitor or the clock moves on.
  it.each<[Language, string, string]>([
    ['en', 'What you get', 'Full example'],
    ['uk', 'Що ви отримаєте', 'Весь приклад'],
  ])('shows the example report as the slider’s first slide (%s)', (language, name, linkName) => {
    renderHome(language);
    const t = copy[language].home.hero.example;
    const window = screen.getByRole('region', { name });
    const tab = within(window).getByRole('tab', { selected: true });
    expect(tab).toHaveTextContent(heroOfferCopy[language].tabs.report);
    const slide = document.getElementById(tab.getAttribute('aria-controls') ?? '') as HTMLElement;
    expect(slide).toHaveAttribute('role', 'tabpanel');
    expect(within(slide).getByText(t.site)).toBeInTheDocument();
    expect(within(slide).getByText(t.meta)).toBeInTheDocument();
    expect(within(slide).getByRole('list')).toHaveAttribute('role', 'list');
    const findings = within(slide).getAllByRole('listitem');
    expect(findings).toHaveLength(3);
    t.findings.forEach((finding, index) => {
      const item = findings[index] as HTMLElement;
      expect(item).toHaveTextContent(finding.chip);
      expect(item).toHaveTextContent(finding.problem);
      expect(item).toHaveTextContent(finding.action);
    });
    expect(findings.map((item) => item.querySelector('.home-hero__chip')?.textContent)).toEqual(
      language === 'en'
        ? ['FIX FIRST', 'WORTH FIXING', 'WORTH FIXING']
        : ['ВИПРАВИТИ ПЕРШИМ', 'ВАРТО ВИПРАВИТИ', 'ВАРТО ВИПРАВИТИ'],
    );
    expect(within(window).getByText(t.disclaimer)).toBeInTheDocument();
    expect(within(window).getByRole('link', { name: new RegExp(linkName) })).toHaveAttribute(
      'href',
      language === 'uk' ? '/uk/example-report' : EXAMPLE_REPORT_PATH,
    );
  });

  it('uses a reserved example domain for the made-up site', () => {
    for (const language of LANGUAGES) {
      expect(copy[language].home.hero.example.site).toMatch(/\.example$/);
    }
  });

  it('starts the check with the address the visitor typed', () => {
    const onStartSite = renderHome('en');
    fireEvent.change(screen.getByRole('textbox', { name: 'Your website address' }), {
      target: { value: 'mysalon.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check my site for free' }));
    expect(onStartSite).toHaveBeenCalledWith('https://mysalon.com');
  });

  it('starts with no site when the field is left empty', () => {
    const onStartSite = renderHome('uk');
    expect(screen.getByRole('textbox', { name: 'Адреса вашого сайту' })).toHaveAttribute(
      'placeholder',
      'наприклад, mysalon.com.ua',
    );
    fireEvent.click(within(hero()).getByRole('button', { name: 'Перевірити сайт безкоштовно' }));
    expect(onStartSite).toHaveBeenCalledWith(null);
  });

  it('refuses an address that is not a public site, without starting', () => {
    const onStartSite = renderHome('en');
    fireEvent.change(screen.getByRole('textbox', { name: 'Your website address' }), {
      target: { value: 'not a site' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check my site for free' }));
    expect(onStartSite).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a public website address');
  });

  it.each<[Language, string]>([
    ['en', 'Prices and what the report includes'],
    ['uk', 'Ціни та що входить у звіт'],
  ])('scrolls to the pricing block from the hero (%s)', (language, name) => {
    renderHome(language);
    expect(within(hero()).getByRole('link', { name: new RegExp(name) })).toHaveAttribute(
      'href',
      '#pricing',
    );
    expect(document.getElementById('pricing')).not.toBeNull();
  });
});
