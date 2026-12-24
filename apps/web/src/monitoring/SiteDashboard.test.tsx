import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  formatDeltaPp,
  type SiteDashboardResponse,
  type VisibilityShareView,
} from './dashboard-api';
import { dashboardCopy, periodText } from './dashboard-copy';
import { SiteDashboard } from './SiteDashboard';

// 5c's sample is the payload the real API sends; the screen is tested against it.
const sample = JSON.parse(
  readFileSync(
    resolve(process.cwd(), '../api/src/monitoring/dashboard/fixtures/site-dashboard.sample.json'),
    'utf8',
  ),
) as SiteDashboardResponse;

const en = dashboardCopy.en;

function envelope(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data, error: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function failure(status: number): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code: 'X', message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

function stubDashboard(respond: () => Response): string[] {
  const paths: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      paths.push(new URL(url).pathname);
      return respond();
    }),
  );
  return paths;
}

function with_(overrides: Partial<SiteDashboardResponse>): SiteDashboardResponse {
  return { ...sample, ...overrides };
}

async function renderSample(
  data: SiteDashboardResponse = sample,
  language: 'en' | 'uk' | 'ru' = 'en',
) {
  stubDashboard(() => envelope(data));
  const view = render(<SiteDashboard language={language} siteId="site_sample_1" />);
  await screen
    .findByText(dashboardCopy[language].headlineTitle, undefined, { timeout: 3000 })
    .catch(() => screen.findByText(dashboardCopy[language].emptyTitle));
  return view;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ENGINE_OF_METRIC: Readonly<Record<string, string>> = {
  headline: 'ChatGPT + Perplexity',
  'share-of-voice': 'ChatGPT + Perplexity',
  chatgpt: 'ChatGPT',
  perplexity: 'Perplexity',
  gemini: 'Gemini',
  claude: 'Claude',
  sources: 'All assistants',
  directories: 'All assistants',
};

function engineOfMetric(metric: string): string {
  const key = metric.replace(/^(monthly|cell)-/, '');
  const engine = ENGINE_OF_METRIC[key];
  if (engine === undefined) throw new Error(`No engine known for metric ${metric}`);
  return engine;
}

describe('the site dashboard on the sample from the API', () => {
  it('asks the dashboard route of the site', async () => {
    const paths = stubDashboard(() => envelope(sample));
    render(<SiteDashboard language="en" siteId="site_sample_1" />);
    await screen.findByText(en.headlineTitle);
    // The alerts and actions panels load their own lists beside the dashboard; the order is theirs.
    await waitFor(() => expect(paths).toHaveLength(3));
    expect([...paths].sort()).toEqual([
      '/monitoring/alerts',
      '/monitoring/sites/site_sample_1/actions',
      '/monitoring/sites/site_sample_1/dashboard',
    ]);
  });

  it('shows the headline with its engines, share, counts and period', async () => {
    await renderSample();
    const headline = document.querySelector('[data-metric="headline"]') as HTMLElement;
    expect(headline.textContent).toContain('ChatGPT + Perplexity');
    expect(headline.textContent).toContain('28 Dec 2026 – 24 Jan 2027, rolling 4 weeks');
    expect(within(headline).getByText('38%')).toBeTruthy();
    expect(within(headline).getByText('Your site was named in 69 of 182 answers.')).toBeTruthy();
  });

  it('folds the reliability notes into plain sentences, with the numbers kept', async () => {
    await renderSample();
    const headline = document.querySelector('[data-metric="headline"]') as HTMLElement;
    const details = headline.querySelector('details.dash-reliability') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).getByText(en.reliabilityTitle).tagName).toBe('SUMMARY');
    expect(within(details).getByText(en.unconfirmed(8))).toBeTruthy();
    expect(within(details).getByText(en.excludedFailed(5))).toBeTruthy();
    expect(within(details).getByText(en.excludedRefused(1))).toBeTruthy();
    expect(within(details).getByText(en.excludedSkipped(8))).toBeTruthy();
    // The sentences stay under the engine and period of the figure they qualify.
    expect(headline.textContent).toContain('ChatGPT + Perplexity');
    expect(headline.textContent).not.toMatch(/Not counted|Not re-checked/);
  });

  it('shows no reliability fold when nothing was left out or unconfirmed', async () => {
    await renderSample(
      with_({
        headline: {
          ...sample.headline,
          unconfirmed: 0,
          excluded: { failed: 0, refused: 0, budgetSkipped: 0 },
        },
      }),
    );
    const headline = document.querySelector('[data-metric="headline"]') as HTMLElement;
    expect(headline.querySelector('details')).toBeNull();
  });

  it('names only the engines the headline pools', async () => {
    const notConsented = sample.engines.map((share) =>
      share.engine === 'perplexity'
        ? { ...share, availability: 'not-consented' as const, share: null }
        : share,
    );
    await renderSample(with_({ engines: notConsented }));
    const headline = document.querySelector('[data-metric="headline"]') as HTMLElement;
    expect(headline.textContent).toContain('ChatGPT ·');
    expect(headline.textContent).not.toContain('Perplexity');
  });

  it('does not name an engine that is not in the plan, and says so when none is measured', async () => {
    const none = sample.engines.map((share) =>
      share.engine === 'gemini' ? share : { ...share, availability: 'not-in-plan' as const },
    );
    await renderSample(with_({ engines: none }));
    const headline = document.querySelector('[data-metric="headline"]') as HTMLElement;
    expect(headline.textContent).toContain(en.noPooledEngines);
    expect(headline.textContent).not.toContain('ChatGPT');
  });

  it('labels every figure with its engine and its period', async () => {
    await renderSample();
    const metrics = Array.from(document.querySelectorAll<HTMLElement>('[data-metric]'));
    // headline, 3 engines, share of voice, Claude monthly, sources, directories, question cells.
    expect(metrics.length).toBeGreaterThanOrEqual(12);
    for (const metric of metrics) {
      const name = metric.getAttribute('data-metric') ?? '';
      expect(metric.textContent, name).toContain(engineOfMetric(name));
      // Every period names its year: a week or month start, or a window's two ends.
      expect(metric.textContent, name).toMatch(/20\d{2}/);
    }
  });

  it('labels Gemini as model knowledge without search and the others as searching', async () => {
    await renderSample();
    const gemini = document.querySelector('[data-engine="gemini"]') as HTMLElement;
    expect(within(gemini).getByText(en.searchModes['model-knowledge'])).toBeTruthy();
    const chatgpt = document.querySelector('[data-engine="chatgpt"]') as HTMLElement;
    expect(within(chatgpt).getByText(en.searchModes['web-search'])).toBeTruthy();
  });

  it('labels a monthly Gemini figure as model knowledge without search, like its weekly card', async () => {
    const gemini = {
      engine: 'gemini' as const,
      searchMode: 'model-knowledge' as const,
      serviceMonth: 'sm-2027-01-10',
      share: 0.2,
      mentioned: 5,
      answered: 25,
      method: 'single-observation' as const,
    };
    await renderSample(with_({ monthly: [...sample.monthly, gemini] }));
    const monthly = document.querySelector('[data-metric="monthly-gemini"]') as HTMLElement;
    expect(within(monthly).getByText(en.searchModes['model-knowledge'])).toBeTruthy();
    const claude = document.querySelector('[data-metric="monthly-claude"]') as HTMLElement;
    expect(within(claude).getByText(en.searchModes['web-search'])).toBeTruthy();
  });

  it('shows no "0 of 0" sentence for a monthly figure or a share of voice with no answers', async () => {
    const [claude] = sample.monthly;
    await renderSample(
      with_({
        monthly: [
          { ...(claude as NonNullable<typeof claude>), share: null, mentioned: 0, answered: 0 },
        ],
        shareOfVoice: {
          ...sample.shareOfVoice,
          share: null,
          brandMentions: 0,
          totalMentions: 0,
          recommendedInstead: [],
        },
      }),
    );
    const voice = document.querySelector('[data-metric="share-of-voice"]') as HTMLElement;
    expect(within(voice).getByText(en.noAnswersYet)).toBeTruthy();
    expect(voice.textContent).not.toMatch(/named 0 times/);
    const monthly = document.querySelector('[data-metric="monthly-claude"]') as HTMLElement;
    expect(within(monthly).getByText(en.noAnswersYet)).toBeTruthy();
    expect(monthly.textContent).not.toMatch(/0 of 0/);
  });

  it('shows the monthly Claude figure as a single observation outside the headline', async () => {
    await renderSample();
    const monthly = document.querySelector('[data-metric="monthly-claude"]') as HTMLElement;
    expect(monthly.textContent).toContain('Claude');
    expect(monthly.textContent).toContain('single observation, month from 10 Jan 2027');
    expect(monthly.textContent).toContain(en.monthlyNote);
    expect(within(monthly).getByText('36%')).toBeTruthy();
  });

  it('says what the trend is, with the change in points where it is known', async () => {
    await renderSample();
    const perplexity = document.querySelector('[data-engine="perplexity"]') as HTMLElement;
    expect(
      within(perplexity).getByText('Up: +12.1 percentage points against 4 weeks earlier'),
    ).toBeTruthy();
    expect(within(perplexity).getByText(/median 2\.5; in the top 3 in 68%/)).toBeTruthy();
  });

  it('shows who is recommended instead, with how often', async () => {
    await renderSample();
    const block = document.querySelector('[data-metric="share-of-voice"]') as HTMLElement;
    expect(within(block).getByText('Dentalux')).toBeTruthy();
    expect(within(block).getByText('Klinika Dobryi Dentyst')).toBeTruthy();
    expect(within(block).getByText('Answers naming it: 41')).toBeTruthy();
    expect(within(block).getAllByText(en.trackedChip)).toHaveLength(2);
    // The figure is the owner's own share, so it is labelled as that.
    expect(within(block).getByText('28%').nextElementSibling?.textContent).toBe(en.ownShareLabel);
    expect(block.textContent).toContain('Your brand was named');
    expect(block.textContent).not.toContain('Share of voice');
  });

  it('shows the sources and which are the own site and a competitor', async () => {
    await renderSample();
    const block = document.querySelector('[data-metric="sources"]') as HTMLElement;
    expect(within(block).getByText('smile-clinic-kyiv.example')).toBeTruthy();
    expect(within(block).getByText(en.ownSiteChip)).toBeTruthy();
    expect(within(block).getByText(en.competitorChip)).toBeTruthy();
    expect(within(block).getByText('Citations: 88. Answers: 52.')).toBeTruthy();
  });

  it('puts "where to appear" above the sources, with a pointer near the top', async () => {
    await renderSample();
    const directories = screen.getByRole('region', { name: en.directoriesTitle });
    const sources = screen.getByRole('region', { name: en.sourcesTitle });
    expect(
      directories.compareDocumentPosition(sources) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const pointer = document.querySelector('.dash-jump') as HTMLElement;
    expect(pointer.textContent).toContain(en.jumpMissing(2));
    const headline = screen.getByRole('region', { name: en.headlineTitle });
    expect(
      pointer.compareDocumentPosition(headline) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(within(pointer).getByRole('link', { name: en.jumpToDirectories }));
    expect(document.activeElement?.id).toBe('dashboard-directories');
  });

  it('points to "where to appear" under a 0% headline, and not otherwise', async () => {
    await renderSample();
    expect(screen.queryByText(en.zeroNextStep)).toBeNull();
    cleanup();
    await renderSample(with_({ headline: { ...sample.headline, share: 0, mentioned: 0 } }));
    const next = screen.getByRole('link', { name: en.zeroNextStep });
    fireEvent.click(next);
    expect(document.activeElement?.id).toBe('dashboard-directories');
  });

  it('shows the local directories with the next step for the ones not found', async () => {
    await renderSample();
    const found = document.querySelector('[data-presence="found-in-answers"]') as HTMLElement;
    const link = within(found).getByRole('link', { name: /See the page cited on Doc\.example/ });
    expect(link.getAttribute('href')).toBe('https://doc.example/clinics/smile-clinic-kyiv');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    const missing = Array.from(document.querySelectorAll('[data-presence="not-found-in-answers"]'));
    expect(missing).toHaveLength(2);
    // The next step is said once for the panel, not under every row.
    expect(screen.getAllByText(en.directoryHowTo)).toHaveLength(1);
    expect(within(missing[0] as HTMLElement).queryByText(en.directoryHowTo)).toBeNull();
  });

  it('shows each place once: its domain as the link, and its name only when it differs', async () => {
    await renderSample();
    const rows = Array.from(document.querySelectorAll('li[data-presence]')) as HTMLElement[];
    const byDomain = (domain: string) =>
      rows.find((row) => within(row).queryByRole('link', { name: new RegExp(domain) }) !== null);
    const clinicGuide = byDomain('clinic-guide.example') as HTMLElement;
    expect(clinicGuide.textContent?.match(/clinic-guide\.example/g)).toHaveLength(1);
    const link = within(clinicGuide).getByRole('link', { name: /clinic-guide\.example/ });
    expect(link.getAttribute('href')).toBe('https://clinic-guide.example/');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    const google = byDomain('google.com') as HTMLElement;
    expect(within(google).getByText('Google Business Profile')).toBeTruthy();
  });

  it('puts "where to appear" before the question list, so the fixes are in the first screens', async () => {
    await renderSample();
    const directories = screen.getByRole('region', { name: en.directoriesTitle });
    const questions = screen.getByRole('region', { name: en.questionsTitle });
    expect(
      directories.compareDocumentPosition(questions) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('does not offer a link for an evidence address that is not https', async () => {
    const [first, ...others] = sample.localDirectories;
    await renderSample(
      with_({
        localDirectories: [
          { ...(first as NonNullable<typeof first>), evidenceUrl: 'http://doc.example/page' },
          ...others,
        ],
      }),
    );
    expect(screen.queryByRole('link', { name: /See the page cited/ })).toBeNull();
  });

  it('does not call a directory the site only links to "found in answers"', async () => {
    const [first, ...others] = sample.localDirectories;
    await renderSample(
      with_({
        localDirectories: [
          {
            ...(first as NonNullable<typeof first>),
            presence: 'linked-from-site',
            evidenceUrl: null,
            siteLinkUrl: 'https://doc.example/clinics/smile-clinic-kyiv',
          },
          ...others,
        ],
      }),
    );
    const linked = document.querySelector('[data-presence="linked-from-site"]') as HTMLElement;
    expect(within(linked).queryByText(en.directoryFound)).toBeNull();
    expect(within(linked).queryByText(en.directoryMissing)).toBeNull();
    expect(within(linked).getByText(en.directoryLinked)).toBeTruthy();
    expect(
      within(linked)
        .getByRole('link', { name: /See the page your site links to/ })
        .getAttribute('href'),
    ).toBe('https://doc.example/clinics/smile-clinic-kyiv');
  });

  it('does not link a site address that is not https', async () => {
    const [first, ...others] = sample.localDirectories;
    await renderSample(
      with_({
        localDirectories: [
          {
            ...(first as NonNullable<typeof first>),
            presence: 'linked-from-site',
            evidenceUrl: null,
            siteLinkUrl: 'javascript:alert(1)',
          },
          ...others,
        ],
      }),
    );
    const linked = document.querySelector('[data-presence="linked-from-site"]') as HTMLElement;
    expect(
      within(linked).queryByRole('link', { name: /See the page your site links to/ }),
    ).toBeNull();
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it('shows the open alerts of the site in the dashboard, and only the open ones', async () => {
    const alerts = JSON.parse(
      readFileSync(
        resolve(process.cwd(), '../api/src/monitoring/alerts/fixtures/alerts-list.sample.json'),
        'utf8',
      ),
    ) as unknown;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new URL(url).pathname === '/monitoring/alerts' ? envelope(alerts) : envelope(sample),
      ),
    );
    render(<SiteDashboard language="en" siteId="site_sample_1" />);
    const panel = await screen.findByRole('region', { name: 'Open alerts' });
    expect(await within(panel).findAllByRole('listitem')).toHaveLength(3);
    expect(within(panel).getByText(/Our weekly check was blocked \(HTTP 403\)/)).toBeTruthy();
  });

  it('says "N of M questions were asked" after a budget stop, and shows usage and limits', async () => {
    await renderSample();
    const notice = screen.getByText(/stopped early: 21 of 25 questions were asked/);
    expect(notice.textContent).toContain('Week 3, from 18 Jan 2027');
    const usage = screen.getByRole('region', { name: en.usageTitle });
    expect(within(usage).getByText('2 of 3')).toBeTruthy();
    expect(within(usage).getByText('41 of 100')).toBeTruthy();
    expect(within(usage).getByText('4 of 5')).toBeTruthy();
    expect(within(usage).getByText('21 of 25', { selector: 'td' })).toBeTruthy();
  });

  it('shows times in the account time zone', async () => {
    await renderSample();
    // 10:00 UTC on 20 January is noon in Kyiv.
    expect(screen.getByText(/Updated 20 Jan 2027,? 12:00 \(Europe\/Kyiv\)/)).toBeTruthy();
  });

  it('lists each question with its latest result per engine and a link to its detail', async () => {
    await renderSample();
    const first = screen.getByRole('link', {
      name: `Answers and sources: ${sample.questions[0]?.text}`,
    });
    expect(first.getAttribute('href')).toBe('/monitoring/sites/site_sample_1/questions/q_sample_1');
    const cell = document.querySelector('[data-metric="cell-chatgpt"]') as HTMLElement;
    expect(cell.textContent).toContain('Named you, position 2');
    expect(cell.textContent).toContain('confirmed by a re-check');
    expect(screen.getByText(en.notAskedYet)).toBeTruthy();
    expect(screen.getByText(en.questionStatuses.paused)).toBeTruthy();
  });

  it('shows a Ukrainian question in full', async () => {
    await renderSample();
    expect(
      screen.getByText(/Яка стоматологічна клініка в Києві має найкращі відгуки/),
    ).toBeTruthy();
  });
});

describe('the trend line in words', () => {
  it('calls a small change "about the same" with the change as context, not "stable +7.5"', async () => {
    await renderSample();
    const headline = document.querySelector('[data-metric="headline"]') as HTMLElement;
    const section = headline.closest('section') as HTMLElement;
    expect(
      within(section).getByText('About the same (+7.5 points; we call a change at 10 points)'),
    ).toBeTruthy();
    expect(section.textContent).not.toMatch(/Stable/);
  });

  it.each(['uk', 'ru'] as const)('says it in %s too', async (language) => {
    await renderSample(sample, language);
    const copy = dashboardCopy[language];
    expect(
      screen.getAllByText(copy.trendStable(formatDeltaPp(7.5, language))).length,
    ).toBeGreaterThan(0);
  });
});

describe('the trend chart on the dashboard', () => {
  it('draws a gap for the week without a finished run, never a point at 0%', async () => {
    await renderSample();
    const gaps = document.querySelectorAll('[data-gap]');
    expect(Array.from(gaps).map((gap) => gap.getAttribute('data-gap'))).toEqual(['2026-W51']);
    // The headline has one lone point before the gap and a line after it: a single polyline.
    const headline = document.querySelector('[data-series="headline"]') as SVGElement;
    expect(headline.querySelectorAll('polyline')).toHaveLength(1);
    expect(headline.querySelectorAll('circle')).toHaveLength(6);
  });

  it('marks the model change and explains it', async () => {
    await renderSample();
    expect(document.querySelector('[data-model-change="gemini"]')).not.toBeNull();
    expect(
      screen.getByText(/Gemini switched from gemini-3\.7-flash to gemini-3\.8-flash in Week 3/),
    ).toBeTruthy();
  });

  it('has a text alternative: a named image and a table with the same weeks', async () => {
    await renderSample();
    expect(screen.getByRole('img', { name: en.chartLabel })).toBeTruthy();
    const table = screen.getByRole('table', { name: en.chartLabel });
    const gapRow = within(table).getByRole('row', { name: /Week 51/ });
    expect(within(gapRow).getAllByText(en.gapCell)).toHaveLength(4);
    expect(within(table).getAllByRole('row')).toHaveLength(8);
  });

  it('labels every table cell with its column, for the stacked phone layout', async () => {
    await renderSample();
    const table = screen.getByRole('table', { name: en.chartLabel });
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent);
    expect(headers).toEqual([
      'Week',
      'ChatGPT + Perplexity',
      'ChatGPT',
      'Perplexity',
      'Gemini',
      'Model change',
    ]);
    for (const row of within(table).getAllByRole('row').slice(1)) {
      const labels = Array.from(row.querySelectorAll('td')).map((cell) =>
        cell.getAttribute('data-label'),
      );
      expect(labels).toEqual(headers.slice(1));
    }
  });

  it('labels every cell of the recent-checks table with its column', async () => {
    await renderSample();
    const table = screen.getByRole('table', { name: en.runsTitle });
    const columns = en.runColumns;
    for (const row of within(table).getAllByRole('row').slice(1)) {
      const labels = Array.from(row.querySelectorAll('td')).map((cell) =>
        cell.getAttribute('data-label'),
      );
      expect(labels).toEqual([columns.status, columns.asked, columns.finished]);
    }
  });

  it('writes a model change without a doubled full stop in every language', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      const copy = dashboardCopy[language];
      const line = copy.modelChangeLine('Gemini', 'a', 'b', periodText(copy, language, '2027-W01'));
      expect(line, language).not.toContain('..');
    }
    expect(
      dashboardCopy.uk.modelChangeLine('Gemini', 'a', 'b', 'Тиждень 1, з 4 січ. 2027 р.'),
    ).toContain('2027 р. Цифри');
  });
});

describe('the states of the dashboard', () => {
  const emptyHeadline: VisibilityShareView = {
    ...sample.headline,
    share: null,
    mentioned: 0,
    answered: 0,
    unconfirmed: 0,
    excluded: { failed: 0, refused: 0, budgetSkipped: 0 },
    window: null,
  };

  it('shows an empty first-week state without a single invented figure', async () => {
    await renderSample(
      with_({
        state: 'empty',
        headline: emptyHeadline,
        engines: [],
        monthly: [],
        trend: [],
        missingWeeks: [],
        modelChanges: [],
        positions: [],
        sources: [],
        localDirectories: [],
        runs: [],
        usage: { ...sample.usage, latestRun: null },
        questions: sample.questions.map((question) => ({ ...question, latest: [] })),
      }),
    );
    expect(screen.getByText(en.emptyTitle)).toBeTruthy();
    expect(screen.getByText(/First results appear after the first weekly check/)).toBeTruthy();
    expect(screen.queryByText(en.headlineTitle)).toBeNull();
    expect(document.querySelector('[data-metric]')).toBeNull();
    expect(screen.queryByRole('img', { name: en.chartLabel })).toBeNull();
    // The customer still sees the questions that will be asked, and the plan limits.
    expect(screen.getByText(sample.questions[0]?.text ?? '')).toBeTruthy();
    expect(screen.getByRole('region', { name: en.usageTitle })).toBeTruthy();
  });

  it('says the window is still filling while collecting', async () => {
    await renderSample(with_({ state: 'collecting' }));
    expect(screen.getByText(en.collecting)).toBeTruthy();
    expect(screen.getByText(en.headlineTitle)).toBeTruthy();
  });

  it('says checks are not running when the site is paused, and keeps the last results', async () => {
    await renderSample(
      with_({ site: { ...sample.site, status: 'paused', pausedReason: 'downgrade' } }),
    );
    expect(
      screen.getByText(`${en.pausedTitle} ${en.pausedReasons.downgrade} ${en.pausedKeep}`),
    ).toBeTruthy();
    expect(screen.getByText(en.headlineTitle)).toBeTruthy();
  });

  it('says there is no access when the subscription gives none', async () => {
    await renderSample(with_({ site: { ...sample.site, accessState: 'none' } }));
    expect(screen.getByText(`${en.pausedTitle} ${en.noAccess} ${en.pausedKeep}`)).toBeTruthy();
  });

  it('links a paused or no-access notice to the subscription page, but not a pause the customer made', async () => {
    await renderSample(
      with_({ site: { ...sample.site, status: 'paused', pausedReason: 'unpaid' } }),
    );
    const link = screen.getByRole('link', { name: en.subscriptionLink });
    expect(link.getAttribute('href')).toBe('/monitoring/subscription');
    cleanup();
    await renderSample(with_({ site: { ...sample.site, accessState: 'none' } }));
    expect(screen.getByRole('link', { name: en.subscriptionLink })).toBeTruthy();
    cleanup();
    await renderSample(with_({ site: { ...sample.site, status: 'paused', pausedReason: 'user' } }));
    expect(screen.queryByRole('link', { name: en.subscriptionLink })).toBeNull();
    expect(screen.getByRole('link', { name: en.resumeLink }).getAttribute('href')).toBe(
      '/monitoring',
    );
  });

  it('says how far a running check is, and does not say its questions "were asked"', async () => {
    const latest = sample.usage.latestRun as NonNullable<typeof sample.usage.latestRun>;
    await renderSample(
      with_({
        usage: {
          ...sample.usage,
          latestRun: { ...latest, status: 'running', askedQuestions: 7, stopReason: null },
        },
      }),
    );
    const usage = screen.getByRole('region', { name: en.usageTitle });
    expect(within(usage).getByText(/In progress: 7 of 25 questions so far\./)).toBeTruthy();
    expect(usage.querySelector('[data-run="latest"]')?.textContent).not.toContain('were asked');
  });

  it('says a check that is open and has no plan yet has not started, not "0 of 0"', async () => {
    const latest = sample.usage.latestRun as NonNullable<typeof sample.usage.latestRun>;
    await renderSample(
      with_({
        usage: {
          ...sample.usage,
          latestRun: {
            ...latest,
            status: 'pending',
            plannedQuestions: 0,
            askedQuestions: 0,
            stopReason: null,
          },
        },
      }),
    );
    const usage = screen.getByRole('region', { name: en.usageTitle });
    const line = usage.querySelector('[data-run="latest"]')?.textContent ?? '';
    expect(line).toContain('Not started yet.');
    expect(line).not.toContain('0 of 0');
  });

  it('says a provider answer cost more than expected, without blaming the plan', async () => {
    const latest = sample.usage.latestRun as NonNullable<typeof sample.usage.latestRun>;
    await renderSample(
      with_({
        usage: { ...sample.usage, latestRun: { ...latest, stopReason: 'bound-violation' } },
      }),
    );
    const notice = screen.getByRole('status');
    expect(notice.textContent).toContain("a provider's answer cost more than expected");
    expect(notice.textContent).toContain('protect the budget');
    expect(notice.textContent).not.toContain('allowance');
  });

  it('says a postponed check is not in the results yet', async () => {
    await renderSample(
      with_({
        usage: {
          ...sample.usage,
          latestRun: {
            ...(sample.usage.latestRun as NonNullable<typeof sample.usage.latestRun>),
            status: 'deferred',
          },
        },
      }),
    );
    expect(screen.getByText(en.deferred)).toBeTruthy();
    expect(screen.queryByText(/stopped early/)).toBeNull();
  });

  it('says why an engine is not measured: not in the plan, not consented, no data yet', async () => {
    const unavailable = (
      engine: 'claude' | 'gemini',
      availability: VisibilityShareView['availability'],
    ): VisibilityShareView => ({
      ...emptyHeadline,
      engine,
      searchMode: engine === 'gemini' ? 'model-knowledge' : 'web-search',
      availability,
    });
    await renderSample(
      with_({
        engines: [
          ...sample.engines.filter((share) => share.engine !== 'gemini'),
          unavailable('gemini', 'no-data-yet'),
          unavailable('claude', 'not-in-plan'),
          { ...unavailable('claude', 'not-consented'), engine: 'claude' },
        ],
      }),
    );
    expect(screen.getByText(en.availability['no-data-yet'])).toBeTruthy();
    expect(screen.getByText(en.availability['not-in-plan'])).toBeTruthy();
    expect(screen.getByText(en.availability['not-consented'])).toBeTruthy();
  });

  it('does not show a change figure when the direction cannot be told', async () => {
    await renderSample(
      with_({
        trend: sample.trend.map((series) =>
          series.engine === 'gemini'
            ? { ...series, direction: 'not-enough-data', deltaPp: null }
            : series,
        ),
      }),
    );
    const gemini = document.querySelector('[data-engine="gemini"]') as HTMLElement;
    expect(within(gemini).getByText(en.trendDirections['not-enough-data'])).toBeTruthy();
    expect(gemini.textContent).not.toContain('percentage points');
  });
});

describe('the monthly reports link', () => {
  const reportsPath = '/monitoring/sites/site_sample_1/reports';

  it.each(['active', 'grace', 'none'] as const)(
    'is shown for every tier of access (%s): the reports screen explains what each tier gets',
    async (accessState) => {
      await renderSample(with_({ site: { ...sample.site, accessState } }));
      const link = screen.getByRole('link', { name: en.reportsLink });
      expect(link.getAttribute('href')).toBe(reportsPath);
    },
  );

  it.each(['paused', 'removed'] as const)('is shown for a %s site', async (status) => {
    await renderSample(with_({ site: { ...sample.site, status } }));
    expect(screen.getByRole('link', { name: en.reportsLink })).toBeTruthy();
  });

  it('is shown in the empty state, while loading and when a load only failed', async () => {
    await renderSample(with_({ state: 'empty' }));
    expect(screen.getByRole('link', { name: en.reportsLink })).toBeTruthy();
    cleanup();
    stubDashboard(() => failure(500));
    render(<SiteDashboard language="en" siteId="site_sample_1" />);
    expect(screen.getByRole('link', { name: en.reportsLink })).toBeTruthy();
    await screen.findByRole('alert');
    expect(screen.getByRole('link', { name: en.reportsLink })).toBeTruthy();
  });

  it("is not shown for a site that is not the customer's", async () => {
    stubDashboard(() => failure(404));
    render(<SiteDashboard language="en" siteId="gone" />);
    await screen.findByRole('alert');
    expect(screen.queryByRole('link', { name: en.reportsLink })).toBeNull();
  });

  it.each(['uk', 'ru'] as const)('is labelled in %s', async (language) => {
    await renderSample(sample, language);
    expect(screen.getByRole('link', { name: dashboardCopy[language].reportsLink })).toBeTruthy();
  });
});

describe('loading the dashboard', () => {
  it('offers a retry when the load fails, and recovers', async () => {
    let works = false;
    stubDashboard(() => (works ? envelope(sample) : failure(502)));
    render(<SiteDashboard language="en" siteId="site_sample_1" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.loadFailed);
    works = true;
    fireEvent.click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByText(en.headlineTitle)).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.id).toBe('dashboard-title'));
  });

  it('says a missing site is missing, with nothing to retry', async () => {
    stubDashboard(() => failure(404));
    render(<SiteDashboard language="en" siteId="gone" />);
    expect((await screen.findByRole('alert')).textContent).toContain(en.loadNotFound);
    expect(screen.queryByRole('button', { name: en.retry })).toBeNull();
    // A site that is not the customer's has no questions to manage.
    expect(screen.queryByRole('link', { name: en.questionsLink })).toBeNull();
  });

  it('keeps the link to the questions while the site loads and when a load only failed', async () => {
    stubDashboard(() => failure(500));
    render(<SiteDashboard language="en" siteId="site_sample_1" />);
    await screen.findByRole('alert');
    expect(screen.getByRole('link', { name: en.questionsLink })).toBeTruthy();
  });

  it('answers a rate limit in words', async () => {
    stubDashboard(() => failure(429));
    render(<SiteDashboard language="en" siteId="site_sample_1" />);
    expect((await screen.findByRole('alert')).textContent).toContain(en.loadRateLimited);
  });
});

describe.each(['uk', 'ru'] as const)('the dashboard in %s', (language) => {
  it('renders every part of the sample in the interface language', async () => {
    await renderSample(sample, language);
    const copy = dashboardCopy[language];
    expect(screen.getByText(copy.headlineTitle)).toBeTruthy();
    expect(screen.getByText(copy.trendTitle)).toBeTruthy();
    expect(screen.getByText(copy.competitorsTitle)).toBeTruthy();
    expect(screen.getByText(copy.searchModes['model-knowledge'])).toBeTruthy();
    expect(screen.getByRole('heading', { name: copy.directoriesTitle })).toBeTruthy();
    expect(screen.getByText(copy.usageTitle)).toBeTruthy();
    expect(screen.getByRole('img', { name: copy.chartLabel })).toBeTruthy();
    // The dates are written in the language, not in English month names.
    const headline = document.querySelector('[data-metric="headline"]') as HTMLElement;
    expect(headline.textContent).not.toContain('Dec');
    expect(screen.queryByText(en.emptyTitle)).toBeNull();
  });
});
