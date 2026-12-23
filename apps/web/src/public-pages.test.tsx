import { aboutCopy } from './about-copy';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { geoAuditCopy } from './geo-audit-copy';
import { pricingPageCopy } from './pricing-page-copy';
import { App } from './App';
import { copy } from './i18n';
import { PUBLIC_LOCALES } from './public-page-routing';
import { pageMetadata, pageStructuredData, publicPageUrl } from './seo';

// The public pages are all served from one `index.html`, so what separates them
// for a search engine — title, description, canonical, alternates — is decided
// at runtime. These tests pin that, and the Ukrainian and Russian rendering of
// the two long public documents.

function envelope<T>(data: T, status = 200): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function failure(status: number, message: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code: 'TEST_ERROR', message } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

function stubApi(handler: (path: string) => Response): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((input: RequestInfo | URL) =>
    Promise.resolve(handler(new URL(String(input)).pathname)),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const signedOut = (path: string): Response =>
  path === '/auth/me' ? failure(401, 'session required') : envelope(null);

function canonical(): string | null {
  return document.head.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null;
}

function alternates(): Record<string, string> {
  const links = document.head.querySelectorAll('link[rel="alternate"]');
  return Object.fromEntries(
    Array.from(links, (link) => [
      link.getAttribute('hreflang') ?? '',
      link.getAttribute('href') ?? '',
    ]),
  );
}

function metaContent(selector: string): string | null {
  return document.head.querySelector(selector)?.getAttribute('content') ?? null;
}

function structuredData(): unknown[] {
  return Array.from(
    document.head.querySelectorAll('script[type="application/ld+json"][data-fluxradar-seo]'),
    (script) => JSON.parse(script.textContent ?? 'null'),
  );
}

function switchLanguageTo(label: string): void {
  fireEvent.click(screen.getByRole('combobox', { name: 'Language' }));
  fireEvent.click(screen.getByRole('option', { name: label }));
}

function switchLanguageToUkrainian(): void {
  switchLanguageTo('Українська');
}

function switchLanguageToRussian(): void {
  switchLanguageTo('Русский');
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  for (const managed of document.head.querySelectorAll('[data-fluxradar-seo]')) managed.remove();
});

describe('public page metadata', () => {
  it('identifies FluxRadar with its logo and social profile in the home template', () => {
    const template = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
    const doc = new DOMParser().parseFromString(template, 'text/html');
    const nodes = Array.from(doc.querySelectorAll('script[type="application/ld+json"]')).flatMap(
      (script) => JSON.parse(script.textContent ?? '{}')['@graph'] ?? [],
    );
    const organization = nodes.find((node) => node['@type'] === 'Organization');
    expect(organization).toMatchObject({
      '@id': 'https://fluxradar.net/#organization',
      url: 'https://fluxradar.net/',
      parentOrganization: { name: 'FluxLab', url: 'https://flux-lab.dev' },
      name: 'FluxRadar',
      logo: { url: 'https://fluxradar.net/logo.png' },
      sameAs: ['https://www.instagram.com/fluxradar_ua/'],
    });
    expect(nodes.find((node) => node['@type'] === 'WebSite')?.publisher).toEqual({
      '@id': organization['@id'],
    });
  });
  it('gives every public page its own URL in every locale', () => {
    expect(publicPageUrl('home', 'en')).toBe('https://fluxradar.net/');
    expect(publicPageUrl('home', 'uk')).toBe('https://fluxradar.net/uk');
    expect(publicPageUrl('home', 'ru')).toBe('https://fluxradar.net/ru');
    expect(publicPageUrl('faq', 'en')).toBe('https://fluxradar.net/faq');
    expect(publicPageUrl('faq', 'uk')).toBe('https://fluxradar.net/uk/faq');
    expect(publicPageUrl('faq', 'ru')).toBe('https://fluxradar.net/ru/faq');
    // No two locales may share a URL, or one would overwrite the other's file.
    const urls = PUBLIC_LOCALES.map((language) => publicPageUrl('checks', language));
    expect(new Set(urls).size).toBe(PUBLIC_LOCALES.length);
  });

  it('gives each public page a distinct title and description in every locale', () => {
    for (const language of PUBLIC_LOCALES) {
      const titles = (
        [
          'home',
          'faq',
          'checks',
          'bot',
          'exampleReport',
          'pricing',
          'about',
          'geoAudit',
          'privacy',
          'terms',
          'cookies',
        ] as const
      ).map((page) => pageMetadata(page, language).title);
      expect(new Set(titles).size).toBe(titles.length);
      for (const title of titles) expect(title.length).toBeGreaterThan(10);
    }
  });

  it('gives the crawler page its own indexable URL in both languages', () => {
    // The user agent every request carries points here, so the address has to
    // resolve to a page a stranger can read and a crawler can index.
    expect(publicPageUrl('bot', 'en')).toBe('https://fluxradar.net/bot');
    expect(publicPageUrl('bot', 'uk')).toBe('https://fluxradar.net/uk/bot');
    expect(pageMetadata('bot', 'en').indexable).toBe(true);
  });

  it('lists every public page in the sitemap, in every locale', () => {
    // A page that exists but is not listed is a page nobody finds. The list is
    // a file rather than generated code, so nothing else would catch a page
    // added to the app and forgotten here.
    const sitemap = readFileSync(resolve(__dirname, '../public/sitemap.xml'), 'utf8');
    for (const page of [
      'home',
      'faq',
      'checks',
      'bot',
      'exampleReport',
      'pricing',
      'about',
      'geoAudit',
      'privacy',
      'terms',
      'cookies',
    ] as const) {
      for (const language of PUBLIC_LOCALES) {
        expect(sitemap).toContain(`<loc>${publicPageUrl(page, language)}</loc>`);
      }
    }
  });

  it('keeps signed-in screens out of the index instead of describing them as the home page', () => {
    const workspace = pageMetadata('workspace', 'en');
    expect(workspace.indexable).toBe(false);
    expect(workspace.canonical).toBeNull();
    expect(workspace.alternates).toEqual({});
  });

  it('declares every locale and an x-default for every public page', () => {
    expect(pageMetadata('checks', 'uk').alternates).toEqual({
      en: 'https://fluxradar.net/checks',
      uk: 'https://fluxradar.net/uk/checks',
      ru: 'https://fluxradar.net/ru/checks',
      'x-default': 'https://fluxradar.net/checks',
    });
    // Every locale's document declares the same set, so whichever one a
    // crawler reaches first leads it to the other two.
    for (const language of PUBLIC_LOCALES) {
      expect(pageMetadata('checks', language).alternates).toEqual(
        pageMetadata('checks', 'uk').alternates,
      );
    }
  });

  it('publishes FAQ structured data that matches the questions on the page', () => {
    const data = pageStructuredData('faq', 'en') as {
      '@type': string;
      mainEntity: { name: string; acceptedAnswer: { text: string } }[];
    };
    expect(data['@type']).toBe('FAQPage');
    const visible = copy.en.faq.sections.flatMap((section) => section.entries);
    expect(data.mainEntity).toHaveLength(visible.length);
    expect(data.mainEntity[0]?.name).toBe(visible[0]?.question);
    expect(data.mainEntity[0]?.acceptedAnswer.text).toContain(visible[0]?.answer[0]);
  });

  // The home description is what search results quote; it once said "three
  // reports" while a third package was still listed.
  it('describes the home page as two one-time reports in both languages', () => {
    expect(copy.en.seo.home.description).toMatch(/Two one-time reports, no subscription\.$/);
    expect(copy.uk.seo.home.description).toMatch(/Два разові звіти, без підписки\.$/);
    expect(copy.ru.seo.home.description).toMatch(/Два разовых отчёта, без подписки\.$/);
    for (const language of PUBLIC_LOCALES) {
      expect(copy[language].seo.home.description).not.toMatch(/three |три |трьох |трёх /i);
    }
  });

  it('publishes only the two products it actually sells, at the printed prices', () => {
    const data = pageStructuredData('home', 'en') as {
      '@graph': { name: string; offers: { price: string; priceCurrency: string } }[];
    };
    expect(data['@graph']).toHaveLength(2);
    expect(data['@graph'].map((product) => product.offers.price)).toEqual(['39', '87']);
    expect(data['@graph'].every((product) => product.offers.priceCurrency === 'USD')).toBe(true);
  });

  it('declares no structured data on pages that show none of it', () => {
    expect(pageStructuredData('privacy', 'en')).toBeNull();
    expect(pageStructuredData('terms', 'uk')).toBeNull();
    expect(pageStructuredData('checks', 'en')).toBeNull();
    expect(pageStructuredData('bot', 'en')).toBeNull();
  });
});

describe('public page metadata in the rendered app', () => {
  // Regression: every public route used to inherit the home page's canonical
  // from index.html, telling crawlers they were all the same document.
  it('gives the FAQ its own canonical, title and alternates', async () => {
    window.history.replaceState(null, '', '/faq');
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: copy.en.faq.title });

    expect(canonical()).toBe('https://fluxradar.net/faq');
    expect(document.title).toBe(copy.en.seo.faq.title);
    expect(metaContent('meta[name="description"]')).toBe(copy.en.seo.faq.description);
    expect(metaContent('meta[property="og:url"]')).toBe('https://fluxradar.net/faq');
    expect(alternates()).toEqual({
      en: 'https://fluxradar.net/faq',
      uk: 'https://fluxradar.net/uk/faq',
      ru: 'https://fluxradar.net/ru/faq',
      'x-default': 'https://fluxradar.net/faq',
    });
    expect(structuredData()).toHaveLength(1);
  });

  it('gives the coverage document its own canonical, not the home page one', async () => {
    window.history.replaceState(null, '', '/checks');
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: 'Audit coverage' });

    expect(canonical()).toBe('https://fluxradar.net/checks');
    expect(document.title).toBe(copy.en.seo.checks.title);
  });

  it('opens in Ukrainian from /uk/faq and points the canonical at that URL', async () => {
    window.history.replaceState(null, '', '/uk/faq');
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: copy.uk.faq.title });

    expect(document.documentElement.lang).toBe('uk');
    expect(canonical()).toBe('https://fluxradar.net/uk/faq');
    expect(document.title).toBe(copy.uk.seo.faq.title);
    expect(metaContent('meta[property="og:locale"]')).toBe('uk_UA');
  });

  it.each([
    ['/about', aboutCopy, 'uk', 'Українська'],
    ['/pricing', pricingPageCopy, 'uk', 'Українська'],
    ['/geo-audit', geoAuditCopy, 'ru', 'Русский'],
  ] as const)('keeps %s open when switching languages', async (path, titles, language, label) => {
    window.history.replaceState(null, '', path);
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: titles.en.title });

    switchLanguageTo(label);

    await screen.findByRole('heading', { level: 1, name: titles[language].title });
    expect(window.location.pathname).toBe(`/${language}${path}`);
    expect(canonical()).toBe(`https://fluxradar.net/${language}${path}`);
  });

  it('follows the language switch on the home page', async () => {
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', {
      name: 'Does ChatGPT recommend your business or your competitors?',
    });
    expect(canonical()).toBe('https://fluxradar.net/');

    switchLanguageToUkrainian();

    expect(document.title).toBe(copy.uk.seo.home.title);
    expect(canonical()).toBe('https://fluxradar.net/uk');
  });
});

describe('audit coverage page in Ukrainian', () => {
  it('renders the whole document in Ukrainian, not only the header', async () => {
    window.history.replaceState(null, '', '/checks');
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: 'Audit coverage' });

    switchLanguageToUkrainian();

    expect(await screen.findByRole('heading', { name: 'Обсяг аудиту' })).toBeInTheDocument();
    for (const section of copy.uk.checks.sections) {
      expect(screen.getByRole('heading', { name: section.title })).toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: copy.uk.checks.back })).toHaveAttribute('href', '/uk');
    expect(screen.queryByRole('heading', { name: 'Audit coverage' })).not.toBeInTheDocument();
  });

  it('keeps every index entry pointing at a section that exists', async () => {
    window.history.replaceState(null, '', '/checks');
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: 'Audit coverage' });

    const index = screen.getByRole('navigation', { name: copy.en.checks.contents });
    const anchors = Array.from(index.querySelectorAll('a'));
    expect(anchors.length).toBe(copy.en.checks.sections.length + 1);
    for (const anchor of anchors) {
      const id = anchor.getAttribute('href')?.slice(1) ?? '';
      expect(document.getElementById(id)).not.toBeNull();
    }
  });

  it('still names the standards it measures against without claiming certification', async () => {
    window.history.replaceState(null, '', '/checks');
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: 'Audit coverage' });
    switchLanguageToUkrainian();

    expect(
      await screen.findByRole('heading', {
        name: 'Доступність — WCAG 2.2 AA / EN 301 549 / Section 508',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Чого FluxRadar не сертифікує' }),
    ).toBeInTheDocument();
  });
});

describe('audit coverage page in Russian', () => {
  it('opens in Russian from /ru/checks with its own canonical and locale', async () => {
    window.history.replaceState(null, '', '/ru/checks');
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: copy.ru.checks.title });

    expect(document.documentElement.lang).toBe('ru');
    expect(canonical()).toBe('https://fluxradar.net/ru/checks');
    expect(document.title).toBe(copy.ru.seo.checks.title);
    expect(metaContent('meta[property="og:locale"]')).toBe('ru_RU');
    for (const section of copy.ru.checks.sections) {
      expect(screen.getByRole('heading', { name: section.title })).toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: copy.ru.checks.back })).toHaveAttribute('href', '/ru');
    expect(screen.queryByRole('heading', { name: 'Audit coverage' })).not.toBeInTheDocument();
  });

  it('follows the language switch on the home page into Russian', async () => {
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: copy.en.home.hero.title });

    switchLanguageToRussian();

    expect(document.title).toBe(copy.ru.seo.home.title);
    expect(canonical()).toBe('https://fluxradar.net/ru');
    expect(metaContent('meta[property="og:locale"]')).toBe('ru_RU');
  });
});

describe('legal pages', () => {
  it('renders the document chrome in Ukrainian and says which language binds', async () => {
    window.history.replaceState(null, '', '/privacy');
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: 'Privacy policy' });

    switchLanguageToUkrainian();

    expect(
      await screen.findByRole('heading', { name: 'Політика приватності' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.uk.legal.back })).toHaveAttribute('href', '/uk');
    expect(screen.getByText(copy.uk.legal.languageNotice)).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: copy.uk.legal.contentsLabel }),
    ).toBeInTheDocument();
  });

  it('marks English as an informational translation', async () => {
    window.history.replaceState(null, '', '/terms');
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: 'Terms of service' });

    expect(screen.getByText(copy.en.legal.languageNotice)).toBeInTheDocument();
  });

  it('points every document-map entry at a section on the page', async () => {
    window.history.replaceState(null, '', '/privacy');
    stubApi(signedOut);
    render(<App />);
    await screen.findByRole('heading', { name: 'Privacy policy' });

    const index = screen.getByRole('navigation', { name: copy.en.legal.contentsLabel });
    const anchors = Array.from(index.querySelectorAll('a[href^="#"]'));
    expect(anchors).toHaveLength(copy.en.legal.privacy.sections.length);
    for (const anchor of anchors) {
      expect(document.getElementById(anchor.getAttribute('href')?.slice(1) ?? '')).not.toBeNull();
    }
  });
});
