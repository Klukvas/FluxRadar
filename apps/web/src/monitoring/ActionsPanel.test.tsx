import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ActionItemView, ActionsListResponse } from './actions-api';
import { actionsCopy, formatActionDay } from './actions-copy';
import { draftCopy } from './DraftDialog';
import { ActionsPanel } from './ActionsPanel';
import { formatWindowRange } from './dashboard-api';
import { dashboardCopy } from './dashboard-copy';

// The API's own sample is the payload the real list route sends; the panel is tested against it.
const SAMPLE_PATH = '../api/src/monitoring/actions/fixtures/actions-list.sample.json';
const sample = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as ActionsListResponse;
const en = actionsCopy.en;
const uk = actionsCopy.uk;

function envelope(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: status < 400, data, error: null }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function refusal(status: number, code: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code, message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

interface Call {
  readonly method: string;
  readonly path: string;
}

/** Answers the list with `list` and every write with `onWrite`; records what was asked. */
function stubApi(list: unknown, onWrite?: (call: Call) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = { method: init?.method ?? 'GET', path: new URL(url).pathname };
      calls.push(call);
      if (call.method === 'GET') return envelope(list);
      return onWrite?.(call) ?? refusal(500, 'X');
    }),
  );
  return calls;
}

function withList(overrides: Partial<ActionsListResponse>): ActionsListResponse {
  return { ...sample, ...overrides };
}

function withItem(id: string, overrides: Partial<ActionItemView>): ActionItemView {
  const item = sample.items.find((candidate) => candidate.id === id);
  if (item === undefined) throw new Error(`no sample item ${id}`);
  return { ...item, ...overrides };
}

function itemRow(title: string | RegExp): HTMLElement {
  return screen.getByText(title).closest('li') as HTMLElement;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the data state (sample payload)', () => {
  it('draws the anchor and the open items under their severity', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(en.severityHeading('critical', 2));
    const heading = screen.getByRole('heading', { name: en.title });
    expect(heading.id).toBe('monitoring-actions');
    // Four items are open and three are in view: the fourth waits behind "Show more".
    expect(screen.getAllByText(en.severityHeading('warning', 1))).toHaveLength(2);
    expect(screen.queryByText(en.severityHeading('info', 0))).toBeNull();
    const criticalGroup = screen.getByText(en.severityHeading('critical', 2)).closest('div');
    const titles = within(criticalGroup as HTMLElement)
      .getAllByRole('listitem')
      .map((row) => row.querySelector('.actions__title')?.textContent);
    // Opened on 18 Jan (robots.txt) before opened on 12 Jan (scan issue): the newer one first.
    expect(titles).toEqual([
      'Your robots.txt blocks assistant crawlers',
      'Search engines blocked by robots.txt',
    ]);
  });

  it('shows source with its date, the open-since line and the evidence of a directory', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    const directory = (await screen.findByText('Appear on Doc.ua')).closest('li') as HTMLElement;
    const day = formatActionDay('2027-01-18T09:05:00.000Z', 'Europe/Kyiv', 'en');
    expect(day).toBe('18 Jan 2027');
    expect(within(directory).getByText(`Source: AI answers, ${day}`)).toBeTruthy();
    expect(within(directory).getByText(`Open since ${day}`)).toBeTruthy();
    expect(within(directory).getByText('Cited in 7 answers in the last 4 weeks')).toBeTruthy();
  });

  it('words the evidence with each language plural and shows no number without evidence', async () => {
    stubApi(
      withList({
        items: [
          withItem('act_directory', { evidence: { citations: 1, weeks: 4 } }),
          withItem('act_robots', {}),
        ],
      }),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Cited in 1 answer in the last 4 weeks');
    expect(en.evidence(21)).toBe('Cited in 21 answers in the last 4 weeks');
    expect(uk.evidence(1)).toBe('Цитується у 1 відповіді за останні 4 тижні');
    expect(uk.evidence(7)).toBe('Цитується у 7 відповідях за останні 4 тижні');
    expect(actionsCopy.ru.evidence(21)).toBe('Цитируется в 21 ответе за последние 4 недели');
    const robots = itemRow(/Your robots\.txt blocks assistant crawlers/);
    expect(within(robots).queryByText(/Cited in/)).toBeNull();
  });

  it('points a scan issue to the monthly scan report in words, with no link (B1)', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    const scan = await screen.findByText('Search engines blocked by robots.txt');
    const row = scan.closest('li') as HTMLElement;
    // /scans/<id>/issues is the API's JSON route, not a page of the app: no <a> may point at it.
    expect(row.querySelector('a')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    const pointer = within(row).getByText(en.scanPointer(dashboardCopy.en.reportsLink));
    expect(pointer.getAttribute('data-scan-id')).toBe('scan_jan');
    expect(within(row).getByText('Page: /')).toBeTruthy();
  });

  it('names the "Monthly reports" control of the page in words, in every language (L3)', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      const label = dashboardCopy[language].reportsLink;
      const sentence = actionsCopy[language].scanPointer(label);
      expect(sentence).toContain(language === 'en' ? `“${label}”` : `«${label}»`);
      // A sentence, not a link-shaped label: it says where the report is and ends in a full stop.
      expect(sentence.endsWith('.')).toBe(true);
    }
    // Only the quoted header label names the reports; the sentence itself does not say "monthly".
    expect(actionsCopy.ru.scanPointer('X')).not.toMatch(/месячн/);
    expect(actionsCopy.ru.scanPointer('X')).toBe(
      'Эта проблема описана в отчёте сканирования. Откройте «X» вверху страницы.',
    );
    expect(actionsCopy.en.scanPointer('X')).not.toMatch(/monthly/i);
  });

  it('keeps no scan id from an address that is not a scan issue address', async () => {
    stubApi(
      withList({
        items: [withItem('act_scan', { link: 'https://elsewhere.example/scans/x/issues' })],
      }),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Search engines blocked by robots.txt');
    expect(screen.queryByText(en.scanPointer(dashboardCopy.en.reportsLink))).toBeNull();
    expect(document.querySelector('[data-scan-id]')).toBeNull();
  });

  it('shows the cited-answers line only while the item is open (N5)', async () => {
    stubApi(
      withList({
        items: [
          withItem('act_directory', { status: 'done', evidence: { citations: 7, weeks: 4 } }),
        ],
      }),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Appear on Doc.ua');
    expect(screen.queryByText(/Cited in/)).toBeNull();
  });

  it('folds done, dismissed and fixed items behind a closed disclosure', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    const summary = await screen.findByText(en.closedSummary(2));
    const details = summary.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).getByText('Consider adding an llms.txt file')).toBeTruthy();
    expect(within(details).getByText('Your TLS certificate expires soon')).toBeTruthy();
    fireEvent.click(summary);
    expect(details.open).toBe(true);
  });

  it('says a fixed item was fixed, in the past tense, and offers no button for it', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    const cert = (await screen.findByText('Your TLS certificate expires soon')).closest(
      'li',
    ) as HTMLElement;
    const day = formatActionDay('2027-01-11T09:00:00.000Z', 'Europe/Kyiv', 'en');
    expect(within(cert).getByText(`Fixed: the check on ${day} no longer found this`)).toBeTruthy();
    expect(
      within(cert).getByText('The certificate was close to its expiry date when it was checked.'),
    ).toBeTruthy();
    expect(within(cert).queryByRole('button')).toBeNull();
  });

  it('shows the impact with n and dates, side by side and never as a cause', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    const llms = (await screen.findByText('Consider adding an llms.txt file')).closest(
      'li',
    ) as HTMLElement;
    const baselineWindow = formatWindowRange({ fromWeek: '2026-W50', toWeek: '2027-W02' }, 'en');
    const afterWindow = formatWindowRange({ fromWeek: '2027-W03', toWeek: '2027-W04' }, 'en');
    expect(within(llms).getByText(en.impactTitle)).toBeTruthy();
    expect(
      within(llms).getByText(`Before: 25% of answers named your site (n = 24, ${baselineWindow})`),
    ).toBeTruthy();
    expect(
      within(llms).getByText(
        `After 2 weeks: 38% of answers named your site (n = 16, ${afterWindow})`,
      ),
    ).toBeTruthy();
    expect(within(llms).getByText(en.impactNote)).toBeTruthy();
  });

  it('says the after numbers are not there yet when fewer than two weeks have passed', async () => {
    const llms = withItem('act_llms', {});
    stubApi(withList({ items: [{ ...llms, impact: { ...llms.impact!, after: null } }] }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(en.impactPending);
  });

  it('says an answer-dependent done item has not been seen in answers yet', async () => {
    stubApi(
      withList({
        items: [
          withItem('act_directory', {
            status: 'done',
            doneAt: '2027-01-11T10:00:00.000Z',
            openSince: null,
            notSeenInAnswersSince: '2027-01-11T10:00:00.000Z',
          }),
        ],
      }),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Not yet seen in answers since 11 Jan 2027');
    // A closed item never says the business "was not seen there".
    expect(screen.queryByText(/your business was not seen there/)).toBeNull();
  });
});

describe('what the panel may show in a title (D-C84)', () => {
  it('names the host the answers chose in the title and in the description', async () => {
    stubApi(
      withList({
        items: [
          withItem('act_directory', {
            params: {
              directoryKey: 'h',
              directoryName: 'chosen-host.example',
              domain: 'chosen-host.example',
              origin: 'found-in-answers',
              citations: 3,
            },
          }),
        ],
      }),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    const title = await screen.findByText(
      'Appear on chosen-host.example, which the answers often cite',
    );
    const row = title.closest('li') as HTMLElement;
    expect(
      within(row).getByText(/chosen-host\.example is a directory for your market/),
    ).toBeTruthy();
  });
});

describe('health items about one page', () => {
  const about = (id: string, path: string): ActionItemView => ({
    ...withItem('act_directory', {}),
    id,
    kind: 'fix-health',
    params: { findingKind: 'structured-data-missing', url: `https://smile.example${path}` },
    evidence: null,
    draftKinds: ['schema'],
  });

  it('shows each page, and names it on the buttons and in the draft dialog', async () => {
    stubApi(
      withList({
        items: [about('act_a', '/services'), about('act_b', '/prices')],
        writable: true,
        draftsAvailable: true,
      }),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Page: /services');
    expect(screen.getByText('Page: /prices')).toBeTruthy();
    const name = 'A page lost its structured data (/services)';
    expect(screen.getByRole('button', { name: en.commandFor('done', name) })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: en.draftButtonFor('schema', name) }));
    expect(screen.getByText(draftCopy.en.forItem(name))).toBeTruthy();
  });

  it.each([
    ['uk', 'Сторінка: /ціни'],
    ['ru', 'Страница: /ціни'],
  ] as const)('labels the page in %s, reading an encoded path', async (language, line) => {
    stubApi(withList({ items: [about('act_a', '/%D1%86%D1%96%D0%BD%D0%B8')] }));
    render(<ActionsPanel language={language} siteId="site_1" />);
    expect(await screen.findByText(line)).toBeTruthy();
  });
});

describe('pages that read alike', () => {
  const item = (id: string, overrides: Partial<ActionItemView>): ActionItemView => ({
    ...withItem('act_directory', {}),
    id,
    evidence: null,
    draftKinds: [],
    ...overrides,
  });
  const lost = (id: string, path: string) =>
    item(id, {
      kind: 'fix-health',
      params: { findingKind: 'structured-data-missing', url: `https://smile.example${path}` },
    });
  const scanned = (id: string, path: string) =>
    item(id, {
      kind: 'fix-scan-issue',
      params: { scanId: 's1', ruleId: 'SEO-TECH-015', targetUrl: `https://smile.example${path}` },
    });

  function show(items: readonly ActionItemView[]) {
    stubApi(withList({ items: [...items], writable: true }));
    render(<ActionsPanel language="en" siteId="site_1" />);
  }

  /** What a screen reader adds to each "done" button's name. */
  function buttonDescriptions(): readonly (string | null | undefined)[] {
    return screen
      .getAllByRole('button', { name: /^Done: / })
      .map(
        (button) =>
          document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent,
      );
  }

  const inDistrict = (district: string) =>
    `/services/dental-implants/kyiv-${district}-district/full-arch-restoration-in-one-day`;

  it('shows the whole path on each card and, when names are not cut, only names it', async () => {
    show([lost('a', inDistrict('obolon')), lost('b', inDistrict('podil'))]);
    const lines = [`Page: ${inDistrict('obolon')}`, `Page: ${inDistrict('podil')}`];
    for (const line of lines) expect(await screen.findByText(line)).toBeTruthy();
    const names = screen
      .getAllByRole('button', { name: /^Done: / })
      .map((button) => button.getAttribute('aria-label') ?? '');
    expect(names[0]).toContain(`(${inDistrict('obolon')})`);
    expect(names[1]).toContain(`(${inDistrict('podil')})`);
    expect(buttonDescriptions()).toEqual([undefined, undefined]);
  });

  it('keeps the description whole where the button names are cut alike', async () => {
    const long = (district: string) => `/${'a'.repeat(90)}/${district}/${'b'.repeat(90)}`;
    show([lost('a', long('obolon')), lost('b', long('podil'))]);
    await screen.findByText(`Page: ${long('obolon')}`);
    const names = screen
      .getAllByRole('button', { name: /^Done: / })
      .map((button) => button.getAttribute('aria-label'));
    expect(names[0]).toBe(names[1]);
    expect(buttonDescriptions()).toEqual([`Page: ${long('obolon')}`, `Page: ${long('podil')}`]);
  });

  const LONG_PATH = `/blog/${'a'.repeat(150)}`;

  it.each([
    ['open', 4],
    ['done', 3],
    ['dismissed', 2],
  ] as const)(
    'describes every button of a %s item when its name is cut, and none when it is not',
    async (status, buttonCount) => {
      for (const path of [LONG_PATH, '/prices']) {
        stubApi(
          withList({
            items: [
              {
                ...scanned('a', path),
                status,
                link: '/scans/scan_jan/issues',
                draftKinds: ['faq'],
              },
            ],
            writable: true,
            draftsAvailable: true,
            draftsLeftThisMonth: 2,
          }),
        );
        render(<ActionsPanel language="en" siteId="site_1" onOpenScan={vi.fn()} />);
        await screen.findByText(`Page: ${path}`);
        const buttons = [...document.querySelectorAll('li.actions__item button')];
        expect(buttons).toHaveLength(buttonCount);
        for (const button of buttons) {
          const id = button.getAttribute('aria-describedby');
          expect(id === null ? null : document.getElementById(id)?.textContent).toBe(
            path === LONG_PATH ? `Page: ${path}` : null,
          );
        }
        cleanup();
      }
    },
  );

  it('tells two pages of one scan rule apart, by path and not by full address', async () => {
    show([scanned('a', '/services'), scanned('b', '/prices')]);
    await screen.findByText('Page: /services');
    expect(screen.getByText('Page: /prices')).toBeTruthy();
    const names = screen
      .getAllByRole('button', { name: /^Done: / })
      .map((button) => button.getAttribute('aria-label') ?? '');
    expect(names[0]).toContain('(/services)');
    expect(names[1]).toContain('(/prices)');
  });

  it('leaves the query string out', async () => {
    show([lost('a', '/p?token=SECRET-VALUE')]);
    await screen.findByText('Page: /p');
    expect(document.body.innerHTML).not.toContain('SECRET-VALUE');
  });

  it('shows the query when two items share a path and only it tells them apart', async () => {
    show([scanned('a', '/list?page=1'), scanned('b', '/list?page=2'), scanned('c', '/x?y=1')]);
    await screen.findByText('Page: /list?page=1');
    expect(screen.getByText('Page: /list?page=2')).toBeTruthy();
    expect(screen.getByText('Page: /x')).toBeTruthy();
  });

  it('describes no button of an item that is about no page', async () => {
    show([item('a', { kind: 'add-llms-txt', params: {} })]);
    const button = await screen.findByRole('button', { name: /^Done: / });
    expect(button.hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('the empty state', () => {
  it('keeps the anchor and says there is nothing to fix, with no buttons', async () => {
    stubApi(withList({ items: [] }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(en.emptyTitle);
    expect(screen.getByRole('heading', { name: en.title }).id).toBe('monitoring-actions');
    expect(screen.getByText(en.emptyBody)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.querySelector('details')).toBeNull();
  });

  it('keeps the anchor while loading and when the list cannot be loaded', async () => {
    stubApi({ not: 'a list' });
    render(<ActionsPanel language="en" siteId="site_1" />);
    expect(screen.getByRole('heading', { name: en.title }).id).toBe('monitoring-actions');
    expect(screen.getByText(en.loading)).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toContain(en.loadFailed);
    expect(screen.getByRole('heading', { name: en.title }).id).toBe('monitoring-actions');
    expect(screen.getByRole('button', { name: en.retry })).toBeTruthy();
  });

  it('loads again after Try again', async () => {
    const calls = stubApi({ not: 'a list' });
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(await screen.findByRole('button', { name: en.retry }));
    await waitFor(() => expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2));
  });
});

describe('long Ukrainian titles at 360 px', () => {
  const longQuestion = `Скільки коштує ${'встановлення-дентальних-імплантів-'.repeat(8)} у Києві?`;

  it('shortens the question to 120 characters and gives the item a Ukrainian line each', async () => {
    stubApi(
      withList({
        items: [withItem('act_question', { params: { questionId: 'q', question: longQuestion } })],
      }),
    );
    render(<ActionsPanel language="uk" siteId="site_1" />);
    const title = await screen.findByText(/^Додайте сторінку, що відповідає на запитання: Скільки/);
    expect(title.textContent?.endsWith('…')).toBe(true);
    expect((title.textContent ?? '').length).toBeLessThan(200);
    const row = title.closest('li') as HTMLElement;
    expect(within(row).getByText(uk.source('questions', '18 січ. 2027 р.'))).toBeTruthy();
    expect(within(row).getByRole('button', { name: new RegExp(`^${uk.done}:`) })).toBeTruthy();
  });

  it('lets every long word wrap, every flex child shrink, and every control reach 44 px', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-actions.css'), 'utf8');
    expect(css).toMatch(/\.actions \{[^}]*overflow-wrap: anywhere;/);
    expect(css).toMatch(/\.actions__item \{[^}]*min-width: 0;/);
    expect(css).toMatch(/\.actions__buttons \{[^}]*flex-wrap: wrap;/);
    expect(css).toMatch(/\.actions__buttons \.button \{[^}]*white-space: normal;/);
    expect(css).toMatch(/\.actions__closed > summary \{[^}]*min-height: 44px;/);
    expect(css).toMatch(/\.actions-draft__text \{[^}]*min-width: 0;/);
    const base = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-base.css'), 'utf8');
    expect(base).toMatch(/\.monitoring-window \.button,[^{]*\{[^}]*min-height: 44px;/);
  });

  it('lets a status chip wrap inside any dashboard panel (it was clipped at 360 px)', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-dashboard.css'), 'utf8');
    const rule = /\.dash-panel \.status-chip \{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/white-space: normal;/);
    expect(rule![1]).toMatch(/max-width: 100%;/);
    expect(rule![1]).toMatch(/overflow-wrap: anywhere;/);
  });
});

describe('writable = false', () => {
  it('hides Done, Dismiss, Reopen and the draft buttons, and keeps the items readable', async () => {
    stubApi(withList({ writable: false }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Your robots.txt blocks assistant crawlers');
    expect(screen.queryByRole('button', { name: /^(Done|Dismiss|Reopen|Draft)/ })).toBeNull();
    // Nothing is a control, and the scan issue is read as text.
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByText(en.scanPointer(dashboardCopy.en.reportsLink))).toBeTruthy();
  });

  it('says in one sentence above the list why there are no buttons (L6)', async () => {
    stubApi(withList({ writable: false }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const note = await screen.findByText(en.readOnlyNote);
    expect(note.compareDocumentPosition(document.querySelector('ul') as HTMLElement)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(en.readOnlyNote).toMatch(/active subscription/);
    for (const language of ['uk', 'ru'] as const) {
      expect(actionsCopy[language].readOnlyNote.length).toBeGreaterThan(20);
    }
  });

  it('says nothing about it when the list can be changed or is empty', async () => {
    stubApi(sample);
    const { unmount } = render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Your robots.txt blocks assistant crawlers');
    expect(screen.queryByText(en.readOnlyNote)).toBeNull();
    unmount();
    stubApi(withList({ writable: false, items: [] }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(en.emptyTitle);
    expect(screen.queryByText(en.readOnlyNote)).toBeNull();
  });

  it('shows the buttons when it is writable', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText('Your robots.txt blocks assistant crawlers');
    expect(
      screen.getByRole('button', {
        name: en.commandFor('done', 'Your robots.txt blocks assistant crawlers'),
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', {
        name: en.commandFor('dismiss', 'Your robots.txt blocks assistant crawlers'),
      }),
    ).toBeTruthy();
    // A done item can be reopened, a fixed one cannot.
    expect(
      screen.getByRole('button', {
        name: en.commandFor('reopen', 'Consider adding an llms.txt file'),
      }),
    ).toBeTruthy();
  });
});

describe('Done, Dismiss and Reopen', () => {
  const robotsTitle = 'Your robots.txt blocks assistant crawlers';

  it('marks done on the server, moves the item behind the disclosure and focuses its status line', async () => {
    const calls = stubApi(sample, () =>
      envelope(
        withItem('act_robots', {
          status: 'done',
          openSince: null,
          doneAt: '2027-01-19T10:00:00.000Z',
        }),
      ),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('done', robotsTitle) }),
    );
    await waitFor(() => expect(document.activeElement?.id).toBe('action-status-act_robots'));
    expect(calls.at(-1)).toEqual({
      method: 'POST',
      path: '/monitoring/sites/site_1/actions/act_robots/done',
    });
    const status = document.activeElement as HTMLElement;
    expect(status.textContent).toBe('Marked done on 19 Jan 2027');
    const details = status.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(true);
    expect(screen.getByText(en.severityHeading('critical', 1))).toBeTruthy();
    await waitFor(() =>
      expect(document.querySelector('p.sr-only[aria-live="polite"]')?.textContent).toBe(
        `Marked done: ${robotsTitle}`,
      ),
    );
  });

  it('clears the live region before it says the same sentence again (N7)', async () => {
    // The answer keeps the item open, so the same button says the same sentence twice.
    stubApi(sample, () => envelope(withItem('act_robots', {})));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const region = document.querySelector('p.sr-only[aria-live="polite"]') as HTMLElement;
    const seen: string[] = [];
    new MutationObserver(() => seen.push(region.textContent ?? '')).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    const done = () => screen.findByRole('button', { name: en.commandFor('done', robotsTitle) });
    const said = `Marked done: ${robotsTitle}`;
    fireEvent.click(await done());
    await waitFor(() => expect(region.textContent).toBe(said));
    fireEvent.click(await done());
    await waitFor(() => expect(seen.filter((text) => text === said)).toHaveLength(2));
    expect(seen).toContain('');
    expect(seen.indexOf('', seen.indexOf(said))).toBeGreaterThan(seen.indexOf(said));
  });

  it('dismisses and focuses the status line, which reads "Dismissed"', async () => {
    const calls = stubApi(sample, () =>
      envelope(withItem('act_robots', { status: 'dismissed', openSince: null })),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('dismiss', robotsTitle) }),
    );
    await waitFor(() => expect(document.activeElement?.id).toBe('action-status-act_robots'));
    expect(calls.at(-1)?.path).toBe('/monitoring/sites/site_1/actions/act_robots/dismiss');
    expect(document.activeElement?.textContent).toBe('Dismissed');
  });

  it('reopens a done item and focuses its status line in the open group', async () => {
    const calls = stubApi(sample, () =>
      envelope(
        withItem('act_llms', {
          status: 'open',
          doneAt: null,
          openSince: '2027-01-19T10:00:00.000Z',
          impact: null,
        }),
      ),
    );
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', {
        name: en.commandFor('reopen', 'Consider adding an llms.txt file'),
      }),
    );
    await waitFor(() => expect(document.activeElement?.id).toBe('action-status-act_llms'));
    expect(calls.at(-1)?.path).toBe('/monitoring/sites/site_1/actions/act_llms/reopen');
    // Five open items now: the reopened one ranks last, so it sits in the opened "Show more" fold.
    const fold = document.activeElement?.closest('details') as HTMLDetailsElement;
    expect(fold.classList.contains('actions__more')).toBe(true);
    expect(fold.open).toBe(true);
    expect(document.activeElement?.textContent).toBe('Open since 19 Jan 2027');
  });

  it('keeps the item where it was, says why and loads the list once more on a conflict (N3)', async () => {
    const calls = stubApi(sample, () => refusal(409, 'ACTION_STATUS_CONFLICT'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    const button = await screen.findByRole('button', { name: en.commandFor('done', robotsTitle) });
    fireEvent.click(button);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.errors.ACTION_STATUS_CONFLICT);
    expect(en.errors.ACTION_STATUS_CONFLICT).toMatch(/reloaded/);
    await waitFor(() => expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2));
    await waitFor(() => expect(document.activeElement?.id).toBe('action-done-act_robots'));
    expect(alert.closest('li')?.querySelector('.actions__title')?.textContent).toBe(robotsTitle);
    fireEvent.click(within(alert).getByRole('button', { name: en.dismissError }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2);
  });

  it('says the item is gone and loads the list once more on a 404 (N3)', async () => {
    const calls = stubApi(sample, () => refusal(404, 'NOT_FOUND'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('dismiss', robotsTitle) }),
    );
    expect((await screen.findByRole('alert')).textContent).toContain(en.errors.NOT_FOUND);
    await waitFor(() => expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2));
  });

  it('treats a 404 with any other code as the item being gone and loads the list again', async () => {
    const calls = stubApi(sample, () => refusal(404, 'SOMETHING_ELSE'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('dismiss', robotsTitle) }),
    );
    expect((await screen.findByRole('alert')).textContent).toContain(en.errors.NOT_FOUND);
    await waitFor(() => expect(calls.filter((call) => call.method === 'GET')).toHaveLength(2));
  });

  it('says to wait on a 429 and does not load the list again (N3)', async () => {
    const calls = stubApi(sample, () => refusal(429, 'RATE_LIMITED'));
    render(<ActionsPanel language="en" siteId="site_1" />);
    fireEvent.click(
      await screen.findByRole('button', { name: en.commandFor('done', robotsTitle) }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.errors.RATE_LIMITED);
    expect(alert.textContent).not.toContain(en.genericError);
    expect(calls.filter((call) => call.method === 'GET')).toHaveLength(1);
  });

  it('has a real sentence for every refusal in every language (N3)', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      for (const code of ['ACTION_STATUS_CONFLICT', 'NOT_FOUND', 'RATE_LIMITED']) {
        expect(actionsCopy[language].errors[code]?.length ?? 0).toBeGreaterThan(10);
      }
    }
  });
});

describe('drafts', () => {
  const questionTitle = 'Add a page that answers: How much do dental implants cost in Kyiv?';

  it('offers a draft button only for the kinds of the item', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(questionTitle);
    expect(
      screen.getByRole('button', { name: en.draftButtonFor('faq', questionTitle) }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: en.draftButtonFor('schema', questionTitle) }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: new RegExp(`llms.txt: ${questionTitle}`) }),
    ).toBeNull();
    expect(
      screen.getByRole('button', {
        name: en.draftButtonFor('llms-txt', 'Consider adding an llms.txt file'),
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Draft / })).toHaveLength(3);
  });

  it('works unchanged with drafts cut: no draft button, everything else the same', async () => {
    stubApi(withList({ draftsAvailable: false }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(questionTitle);
    expect(screen.queryAllByRole('button', { name: /^Draft / })).toHaveLength(0);
    expect(screen.getByRole('button', { name: en.commandFor('done', questionTitle) })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: en.commandFor('dismiss', questionTitle) }),
    ).toBeTruthy();
  });

  it('drops the FAQ button when no FAQ draft is left, and keeps the free kinds', async () => {
    stubApi(withList({ draftsLeftThisMonth: 0 }));
    render(<ActionsPanel language="en" siteId="site_1" />);
    await screen.findByText(questionTitle);
    expect(
      screen.queryByRole('button', { name: en.draftButtonFor('faq', questionTitle) }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: en.draftButtonFor('schema', questionTitle) }),
    ).toBeTruthy();
  });

  it('opens the dialog from its button and returns focus to that button on close', async () => {
    stubApi(sample);
    render(<ActionsPanel language="en" siteId="site_1" />);
    const trigger = await screen.findByRole('button', {
      name: en.draftButtonFor('schema', questionTitle),
    });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Draft: check every fact before publishing')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
