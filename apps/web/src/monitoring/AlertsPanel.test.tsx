import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openAlertsOf, type AlertsListResponse, type AlertView } from './alerts-api';
import { alertsCopy } from './alerts-copy';
import { AlertsPanel } from './AlertsPanel';

// The API's own sample is the payload the real list route sends; the panel is tested against it.
const SAMPLE_PATH = '../api/src/monitoring/alerts/fixtures/alerts-list.sample.json';
const sample = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as AlertsListResponse;
const en = alertsCopy.en;

function envelope(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: status < 400, data, error: null }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function stubList(answer: () => Response): string[] {
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(url);
      return answer();
    }),
  );
  return urls;
}

function alert(overrides: Partial<AlertView>): AlertView {
  const first = sample.items[0] as AlertView;
  return { ...first, resolvedAt: null, returned: false, ...overrides };
}

async function renderList(list: AlertsListResponse = sample, language: 'en' | 'uk' | 'ru' = 'en') {
  stubList(() => envelope(list));
  render(<AlertsPanel language={language} siteId="site-1" />);
  await screen.findByRole('heading', { name: alertsCopy[language].title });
  await waitFor(() => expect(screen.queryByText(alertsCopy[language].loading)).toBeNull());
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the alerts panel on the sample from the API', () => {
  it('asks for the alerts of the site', async () => {
    const urls = stubList(() => envelope(sample));
    render(<AlertsPanel language="en" siteId="site 1/x" />);
    await screen.findByText(en.intro);
    await waitFor(() => expect(urls).toHaveLength(1));
    expect(new URL(urls[0] ?? '').pathname).toBe('/monitoring/alerts');
    expect(new URL(urls[0] ?? '').searchParams.get('siteId')).toBe('site 1/x');
  });

  it('lists the open alerts only, newest first', async () => {
    await renderList();
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.getAttribute('data-kind'))).toEqual([
      'robots-blocks-ai',
      'certificate-expiring',
      'checker-blocked',
    ]);
    // The closed alert of the sample is not drawn at all.
    expect(screen.queryByText('Your home page got slower to respond')).toBeNull();
  });

  it('never calls a closed alert fixed, or shows any trace of one', async () => {
    await renderList();
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/fixed|resolved|closed|виправлено|исправлено/i);
    expect(text).not.toContain('1450');
  });

  it('draws a retired alert, closed without a re-check, as nothing at all: it was not fixed', async () => {
    await renderList();
    expect(document.body.textContent ?? '').not.toContain('ClaudeBot');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('says "came back" for an alert that returned, and only for that one', async () => {
    await renderList();
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0] as HTMLElement).getByText(en.returned)).toBeTruthy();
    expect(within(rows[1] as HTMLElement).queryByText(en.returned)).toBeNull();
    expect(within(rows[2] as HTMLElement).queryByText(en.returned)).toBeNull();
  });

  it('words a blocked check as our check being blocked, never as the site being down', async () => {
    await renderList();
    const row = document.querySelector('[data-kind="checker-blocked"]') as HTMLElement;
    expect(row.textContent).toContain(
      'Our weekly check was blocked (HTTP 403). Visitors may be fine, but assistant crawlers may be blocked too.',
    );
    expect(row.textContent).not.toMatch(/\bdown\b|unavailable|unreachable|could not be reached/i);
  });

  it('shows the metrics: the days left and the blocked crawlers', async () => {
    await renderList();
    const certificate = document.querySelector('[data-kind="certificate-expiring"]') as HTMLElement;
    expect(certificate.textContent).toContain('expires in 9 days');
    const robots = document.querySelector('[data-kind="robots-blocks-ai"]') as HTMLElement;
    expect(robots.textContent).toContain('GPTBot, PerplexityBot');
  });

  it('shows the severity of each alert in words', async () => {
    await renderList();
    const robots = document.querySelector('[data-kind="robots-blocks-ai"]') as HTMLElement;
    expect(within(robots).getByText(en.severity.critical)).toBeTruthy();
    const certificate = document.querySelector('[data-kind="certificate-expiring"]') as HTMLElement;
    expect(within(certificate).getByText(en.severity.warning)).toBeTruthy();
  });
});

describe('dates', () => {
  it('are shown in the display time zone of the list', async () => {
    // 23:30 UTC on 12 January is already 13 January in Kyiv, and still the 12th in UTC.
    const late = alert({ openedAt: '2027-01-12T23:30:00.000Z' });
    await renderList({ items: [late], displayTimeZone: 'Europe/Kyiv' });
    expect(screen.getByText(en.opened('13 Jan 2027'))).toBeTruthy();
    cleanup();
    await renderList({ items: [late], displayTimeZone: 'UTC' });
    expect(screen.getByText(en.opened('12 Jan 2027'))).toBeTruthy();
  });

  it('fall back to UTC when the zone is not one this browser knows', async () => {
    const late = alert({ openedAt: '2027-01-12T23:30:00.000Z' });
    await renderList({ items: [late], displayTimeZone: 'Mars/Olympus' });
    expect(screen.getByText(en.opened('12 Jan 2027'))).toBeTruthy();
  });
});

describe('what the list holds', () => {
  it('says there are no open alerts when every alert is closed, and does not mention a fix', async () => {
    const closed = alert({ resolvedAt: '2027-01-04T07:00:00.000Z' });
    await renderList({ items: [closed], displayTimeZone: 'UTC' });
    expect(screen.getByText(en.none)).toBeTruthy();
    expect(screen.queryByRole('listitem')).toBeNull();
    expect(document.body.textContent).not.toMatch(/fixed|resolved/i);
  });

  it('shows no alert text as markup', async () => {
    const hostile = alert({
      kind: 'robots-blocks-ai',
      metric: [{ name: 'agents', value: '<img src=x onerror=alert(1)><b>GPTBot</b>' }],
    });
    await renderList({ items: [hostile], displayTimeZone: 'UTC' });
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('b')).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)><b>GPTBot<\/b>/)).toBeTruthy();
  });

  it('gives a kind it does not know a plain title and no invented sentence', async () => {
    const odd = alert({ kind: 'something-new', metric: [] });
    await renderList({ items: [odd], displayTimeZone: 'UTC' });
    expect(screen.getByText('Weekly check alert')).toBeTruthy();
    const row = screen.getByRole('listitem');
    expect(row.querySelectorAll('p')).toHaveLength(1);
  });

  it('puts the newest open alert first even when the API sends them in another order', () => {
    const older = alert({ id: 'a', openedAt: '2027-01-01T00:00:00.000Z' });
    const newer = alert({ id: 'b', openedAt: '2027-01-09T00:00:00.000Z' });
    const closed = alert({
      id: 'c',
      openedAt: '2027-01-10T00:00:00.000Z',
      resolvedAt: '2027-01-11T00:00:00.000Z',
    });
    expect(openAlertsOf([older, closed, newer]).map((entry) => entry.id)).toEqual(['b', 'a']);
  });
});

describe('loading', () => {
  it('says so while the list is on its way', () => {
    stubList(() => new Response('{}'));
    render(<AlertsPanel language="en" siteId="site-1" />);
    expect(screen.getByText(en.loading)).toBeTruthy();
  });

  it('offers a retry when the load fails, and recovers', async () => {
    let works = false;
    stubList(() =>
      works
        ? envelope(sample)
        : new Response(
            JSON.stringify({ success: false, data: null, error: { code: 'X', message: 'm' } }),
            { status: 502, headers: { 'content-type': 'application/json' } },
          ),
    );
    render(<AlertsPanel language="en" siteId="site-1" />);
    const failure = await screen.findByRole('alert');
    expect(failure.textContent).toContain(en.loadFailed);
    works = true;
    fireEvent.click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByText('Your robots.txt blocks assistant crawlers')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['an entry that is not an object', [null]],
    ['an entry without a name', [{ value: 3 }]],
    ['a value that is not text or a number', [{ name: 'agents', value: { nested: true } }]],
    ['a value that is not finite', [{ name: 'ttfbMs', value: null }]],
  ])('does not draw a list whose metric holds %s', async (_label, metric) => {
    stubList(() =>
      envelope({
        items: [{ ...(sample.items[0] as AlertView), metric }],
        displayTimeZone: 'UTC',
      }),
    );
    render(<AlertsPanel language="en" siteId="site-1" />);
    expect((await screen.findByRole('alert')).textContent).toContain(en.loadFailed);
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('does not draw the answer of another endpoint as a list', async () => {
    stubList(() => envelope({ headline: {}, questions: [] }));
    render(<AlertsPanel language="en" siteId="site-1" />);
    expect((await screen.findByRole('alert')).textContent).toContain(en.loadFailed);
  });
});

describe.each(['uk', 'ru'] as const)('the panel in %s', (language) => {
  it('is written in the interface language', async () => {
    await renderList(sample, language);
    const copy = alertsCopy[language];
    expect(screen.getByRole('heading', { name: copy.title })).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText(copy.returned)).toBeTruthy();
    expect(document.body.textContent).not.toContain('Open alerts');
    const blocked = document.querySelector('[data-kind="checker-blocked"]') as HTMLElement;
    expect(blocked.textContent).toContain('HTTP 403');
  });
});

describe('the fold under the first three open alerts', () => {
  const many = (count: number): AlertsListResponse => ({
    ...sample,
    items: Array.from({ length: count }, (_, index) =>
      alert({
        id: `alert-${index}`,
        openedAt: `2026-12-${String(20 - index).padStart(2, '0')}T08:00:00.000Z`,
      }),
    ),
  });

  it('shows three alerts and folds the rest behind "Show N more open alerts"', async () => {
    await renderList(many(5));
    const summary = screen.getByText('Show 2 more open alerts');
    const fold = summary.closest('details') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(document.querySelectorAll('.alerts__list')).toHaveLength(2);
    expect(document.querySelectorAll('.alerts__list')[0]?.children).toHaveLength(3);
    expect(fold.querySelectorAll('.alerts__item')).toHaveLength(2);
  });

  it('has no fold for three alerts or fewer', async () => {
    await renderList(many(3));
    expect(screen.queryByText(/^Show \d+ more/)).toBeNull();
    expect(document.querySelectorAll('.alerts__item')).toHaveLength(3);
  });

  it('opens on a press and keeps the focus on the toggle', async () => {
    await renderList(many(4));
    expect(en.showMoreSummary(1)).toBe('Show 1 more open alert');
    const summary = screen.getByText('Show 1 more open alert');
    summary.focus();
    fireEvent.click(summary);
    expect((summary.closest('details') as HTMLDetailsElement).open).toBe(true);
    expect(document.activeElement).toBe(summary);
  });

  it.each(['uk', 'ru'] as const)('words the fold in %s', async (language) => {
    await renderList(many(4), language);
    expect(screen.getByText(alertsCopy[language].showMoreSummary(1))).toBeTruthy();
    expect(alertsCopy[language].showMoreSummary(1)).not.toBe(en.showMoreSummary(1));
  });

  it('styles the fold toggle with a focus ring and a 44 px target', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-alerts.css'), 'utf8');
    expect(css).toMatch(/\.alerts__more > summary \{[^}]*min-height: 44px;/);
    expect(css).toMatch(
      /\.alerts__more > summary:focus-visible \{[^}]*outline: 2px dotted var\(--selection\);/,
    );
  });
});

describe('the typographic apostrophe', () => {
  it('is used in the Ukrainian strings, never the straight one between letters', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/monitoring/alerts-copy.ts'), 'utf8');
    expect(source).not.toMatch(/[а-яіїєґ]'[а-яіїєґ]/i);
    expect(alertsCopy.uk.returned).toBe('Знову з’явилося');
  });
});
