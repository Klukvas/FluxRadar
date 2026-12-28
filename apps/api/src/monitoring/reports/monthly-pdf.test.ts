// The monthly PDF renderer on its own: what it prints, what it refuses to print, its size bounds,
// and that the same data gives the same bytes (D-C13, D-C63, D-C65).

import { describe, expect, it } from 'vitest';

import { PAGE_MARGIN } from '../../export/pdf/document.ts';
import { extractPdfPages, extractPdfRuns, pdfPageCount } from '../../test-utils/pdf-text.ts';
import type { ActionSummary } from '../actions/top-actions.ts';
import { cleanText, printableUrl, printableUrls } from './content-limits.ts';
import { MONTHLY_PDF_LIMITS, MonthlyPdfTooLargeError, renderMonthlyPdf } from './monthly-pdf.ts';
import type { MonthlyReportData } from './monthly-report.ts';

const at = (iso: string): Date => new Date(iso);

function action(overrides: Partial<ActionSummary> = {}): ActionSummary {
  return {
    id: 'act_1',
    siteId: 'site_1',
    domain: 'https://example.com',
    kind: 'page-for-question',
    severity: 'warning',
    status: 'open',
    params: { questionText: 'Best dentist in Kyiv?' },
    appPath: '/monitoring/sites/site_1',
    createdAt: '2027-01-20T10:00:00.000Z',
    doneAt: null,
    resolvedAt: null,
    isNewOrChanged: false,
    openSince: null,
    ...overrides,
  };
}

function reportData(overrides: Partial<MonthlyReportData> = {}): MonthlyReportData {
  return {
    site: { id: 'site_1', domain: 'https://example.com' },
    month: {
      periodKey: 'sm-2027-01-10',
      start: at('2027-01-10T12:00:00.000Z'),
      end: at('2027-02-10T11:59:59.999Z'),
      finalAt: at('2027-02-17T11:59:59.999Z'),
    },
    headline: {
      share: 0.5,
      mentioned: 8,
      answered: 16,
      window: { fromWeek: '2027-W02', toWeek: '2027-W05' },
      endingOn: at('2027-02-07T00:00:00.000Z'),
      weeklyPoints: [
        { periodKey: '2027-W02', share: 0.5, answered: 4 },
        { periodKey: '2027-W05', share: 0.5, answered: 16 },
      ],
    },
    engines: [
      {
        engine: 'chatgpt',
        searchMode: 'web-search',
        availability: 'measured',
        share: 1,
        mentioned: 8,
        answered: 8,
        window: { fromWeek: '2027-W02', toWeek: '2027-W05' },
      },
      {
        engine: 'gemini',
        searchMode: 'model-knowledge',
        availability: 'measured',
        share: 0,
        mentioned: 0,
        answered: 8,
        window: { fromWeek: '2027-W02', toWeek: '2027-W05' },
      },
    ],
    monthly: [{ engine: 'claude', searchMode: 'web-search', share: 1, mentioned: 2, answered: 2 }],
    competitors: [{ name: 'Rival Dental Studio', answers: 6 }],
    citedDomains: [{ domain: 'yelp.com', answers: 6, citations: 8 }],
    citedUrls: ['https://www.yelp.com/biz/test-site-kyiv'],
    sourcesWindow: { fromWeek: '2027-W02', toWeek: '2027-W05' },
    questions: { texts: ['Best dentist in Kyiv?'], total: 1 },
    grantScan: null,
    actions: { open: [action()], done: [], resolved: [] },
    ...overrides,
  };
}

const textOf = (bytes: Uint8Array): string =>
  extractPdfPages(Buffer.from(bytes)).join('\n').replaceAll(/\s+/g, ' ');

describe('the monthly PDF', () => {
  it('labels the headline with its window and lists the weekly points of the month', async () => {
    const text = textOf(await renderMonthlyPdf(reportData(), null, 'en'));
    expect(text).toContain('50% of answers named your site: 8 of 16.');
    expect(text).toContain(
      'ChatGPT + Perplexity, 4 ISO weeks ending 2027-02-07 (2027-W02 – 2027-W05)',
    );
    expect(text).toContain('2027-W05');
    expect(text).toContain('Model knowledge, no web search');
    expect(text).toContain('single observation, month from 2027-01-10');
  });

  it('prints the month, its final date and the plain FluxRadar header without a brand', async () => {
    const text = textOf(await renderMonthlyPdf(reportData(), null, 'en'));
    expect(text).toContain('sm-2027-01-10: 2027-01-10 – 2027-02-10');
    expect(text).toContain('2027-02-17');
    expect(text).toContain('FluxRadar');
  });

  it('renders the same bytes twice, dated by the month final date', async () => {
    const first = await renderMonthlyPdf(reportData(), null, 'en');
    const second = await renderMonthlyPdf(reportData(), null, 'en');
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
    expect(Buffer.from(first).toString('latin1')).toContain('(D:20270217115959Z)');
  });

  it('writes cited URLs as text and adds no link to the document', async () => {
    const bytes = await renderMonthlyPdf(reportData(), null, 'en');
    expect(textOf(bytes)).toContain('https://www.yelp.com/biz/test-site-kyiv');
    expect(Buffer.from(bytes).toString('latin1')).not.toContain('/URI');
  });

  it('never prints the account usage or limits', async () => {
    const text = textOf(await renderMonthlyPdf(reportData(), null, 'en'));
    expect(text).not.toMatch(/questions used|sites used|limit of \d+ questions/i);
  });

  it('renders in Ukrainian and Russian', async () => {
    const uk = textOf(await renderMonthlyPdf(reportData(), null, 'uk'));
    const ru = textOf(await renderMonthlyPdf(reportData(), null, 'ru'));
    expect(uk).not.toBe(ru);
    expect(uk).toMatch(/[а-яіїє]/i);
    expect(ru).toMatch(/[а-яё]/i);
    expect(uk).toContain('2027-02-17');
    expect(ru).toContain('2027-02-17');
  });

  it.each([
    [
      'uk',
      'Місячний звіт про видимість в асистентах для example.com',
      'Місячне сканування сайту',
      'Частково: досягнуто місячного ліміту витрат.',
      'Місячний звіт FluxRadar.',
      'Місячні спостереження',
      'Місячне спостереження — це одна відповідь на запитання за місяць.',
    ],
    [
      'ru',
      'Месячный отчёт о видимости в ассистентах для example.com',
      'Месячное сканирование сайта',
      'Частично: достигнут месячный лимит расходов.',
      'Месячный отчёт FluxRadar.',
      'Месячные наблюдения',
      'Месячное наблюдение — это один ответ на вопрос за месяц.',
    ],
  ] as const)(
    'prints the %s headings with the one word for monthly',
    async (language, ...printed) => {
      const grantScan = {
        status: 'partial' as const,
        plan: 'Complete' as const,
        scanId: 'scan_1',
        reportPath: '/scans/scan_1',
        partialReason: 'budget' as const,
        requestLimit: 100,
        finishedAt: at('2027-01-21T10:00:00Z'),
        isVoid: false,
        issues: null,
      };
      const text = textOf(await renderMonthlyPdf(reportData({ grantScan }), null, language));
      for (const line of printed) expect(text).toContain(line);
    },
  );

  it.each([
    ['uk', 'У цьому місяці місячного спостереження немає.'],
    ['ru', 'В этом месяце месячного наблюдения нет.'],
  ] as const)('says in %s that the month has no monthly observation', async (language, line) => {
    const text = textOf(await renderMonthlyPdf(reportData({ monthly: [] }), null, language));
    expect(text).toContain(line);
  });

  it('says a partial scan stopped by the monthly cost limit, and promises no retry without a reason', async () => {
    const scan = {
      status: 'partial' as const,
      plan: 'Complete' as const,
      scanId: 'scan_1',
      reportPath: '/scans/scan_1',
      partialReason: 'budget' as const,
      requestLimit: 100,
      finishedAt: at('2027-01-21T10:00:00Z'),
      isVoid: false,
      issues: null,
    };
    const budget = textOf(await renderMonthlyPdf(reportData({ grantScan: scan }), null, 'en'));
    expect(budget).toContain('Partial: monthly cost limit reached.');
    expect(budget).toContain(
      'Subscription monthly scan: up to 100 assistant requests, 1 search each',
    );
    const silent = textOf(
      await renderMonthlyPdf(
        reportData({ grantScan: { ...scan, partialReason: null } }),
        null,
        'en',
      ),
    );
    expect(silent).toContain('Partial: some checks did not run.');
    expect(silent).not.toMatch(/retry|try again|will run again/i);
    expect(silent).not.toContain('monthly cost limit');
  });

  it('says a failed scan did not finish, as the web list does, with no counts, in every language', async () => {
    const failed = {
      status: 'failed' as const,
      plan: 'Complete' as const,
      scanId: 'scan_1',
      reportPath: '/scans/scan_1',
      partialReason: null,
      requestLimit: 100,
      finishedAt: null,
      isVoid: false,
      issues: null,
    };
    const lines = {
      en: 'The scan did not finish this month.',
      uk: 'Сканування цього місяця не завершилося.',
      ru: 'Сканирование этого месяца не завершилось.',
    } as const;
    for (const language of ['en', 'uk', 'ru'] as const) {
      const text = textOf(
        await renderMonthlyPdf(reportData({ grantScan: failed }), null, language),
      );
      expect(text).toContain(lines[language]);
      expect(text).not.toMatch(/Findings:|Знахідок:|Находок:/);
      expect(text).toContain('/scans/scan_1');
    }
  });

  it('notes that names are matched against the current site profile, in every language', async () => {
    const notes = {
      en: 'Names are matched against your current site profile.',
      uk: 'Назви зіставляються з поточним профілем вашого сайту.',
      ru: 'Названия сопоставляются с текущим профилем вашего сайта.',
    } as const;
    for (const language of ['en', 'uk', 'ru'] as const) {
      expect(textOf(await renderMonthlyPdf(reportData(), null, language))).toContain(
        notes[language],
      );
    }
  });

  it('states only what the final date pins', async () => {
    const text = textOf(await renderMonthlyPdf(reportData(), null, 'en'));
    expect(text).toContain(
      'Final as of 2027-02-17: later weeks, question edits, plan changes, pauses, consent changes, health checks and action updates do not change its figures.',
    );
    expect(text).not.toMatch(/does not change afterwards|never changes/i);
  });

  it('strips control and bidi characters from the brand contact line', async () => {
    const brand = {
      displayName: 'Northwind Partners',
      accent: null,
      contactLine: 'hello@northwind.test\u202E\u0007 call us',
      logo: null,
    };
    const bytes = await renderMonthlyPdf(reportData(), brand, 'en');
    expect(textOf(bytes)).toContain(
      'Prepared by Northwind Partners · hello@northwind.test call us',
    );
  });

  it('is limited to exactly 12 pages and 2 MiB', () => {
    expect(MONTHLY_PDF_LIMITS).toEqual({ maxPages: 12, maxBytes: 2_097_152 });
  });

  it('refuses a render past the page limit', async () => {
    await expect(
      renderMonthlyPdf(reportData(), null, 'en', { maxPages: 1, maxBytes: 2 * 1024 * 1024 }),
    ).rejects.toBeInstanceOf(MonthlyPdfTooLargeError);
  });

  it('refuses a render past the size limit', async () => {
    await expect(
      renderMonthlyPdf(reportData(), null, 'en', { maxPages: 12, maxBytes: 1024 }),
    ).rejects.toBeInstanceOf(MonthlyPdfTooLargeError);
  });

  it('keeps a full month of capped lists within 12 pages', async () => {
    const many = reportData({
      competitors: Array.from({ length: 10 }, (_, index) => ({
        name: `${'N'.repeat(79)}${index}`,
        answers: index,
      })),
      citedDomains: Array.from({ length: 20 }, (_, index) => ({
        domain: `directory-${index}.example.com`,
        answers: 1,
        citations: 2,
      })),
      citedUrls: Array.from(
        { length: 20 },
        (_, index) => `https://directory-${index}.example.com/${'p'.repeat(150)}`,
      ),
      questions: {
        texts: Array.from({ length: 50 }, (_, index) => `${'Q'.repeat(190)} ${index}`),
        total: 70,
      },
      actions: {
        open: Array.from({ length: 5 }, (_, index) => action({ id: `open_${index}` })),
        done: Array.from({ length: 30 }, (_, index) =>
          action({ id: `done_${index}`, status: 'done', doneAt: '2027-01-25T10:00:00.000Z' }),
        ),
        resolved: [],
      },
    });
    const bytes = await renderMonthlyPdf(many, null, 'en');
    expect(pdfPageCount(Buffer.from(bytes))).toBeLessThanOrEqual(12);
    const text = textOf(bytes);
    expect(text).toContain('and 20 more');
    expect(text).toContain('and 15 more');
  });
});

/** The page's width less its right margin, with room for rounding. */
const PAGE_RIGHT_EDGE = 595.28 - PAGE_MARGIN + 0.5;

/** Less than a space of the 9 pt body face: two runs this close read as one word. */
const SPACE_POINTS = 2.5;

/** Pairs of runs on one baseline that are printed against or over each other. */
function collidingRuns(bytes: Uint8Array): readonly string[] {
  const runs = [...extractPdfRuns(Buffer.from(bytes))].sort(
    (a, b) => a.page - b.page || b.y - a.y || a.x - b.x,
  );
  return runs.flatMap((run, index) => {
    const next = runs[index + 1];
    if (next === undefined || next.page !== run.page || Math.abs(next.y - run.y) > 0.5) return [];
    return next.x - (run.x + run.width) < SPACE_POINTS ? [`${run.text} | ${next.text}`] : [];
  });
}

describe('the monthly PDF table cells', () => {
  const window = { fromWeek: '2026-W46', toWeek: '2026-W49' };
  const measured = (engine: 'chatgpt' | 'perplexity') => ({
    engine,
    searchMode: 'web-search' as const,
    availability: 'measured' as const,
    share: 0.6,
    mentioned: 24,
    answered: 40,
    window,
  });
  const engines: MonthlyReportData['engines'] = [
    measured('chatgpt'),
    measured('perplexity'),
    {
      ...measured('chatgpt'),
      engine: 'claude',
      availability: 'not-consented',
      share: null,
      mentioned: 0,
      answered: 0,
      window: null,
    },
  ];

  it.each([
    ['en', 'Named', 'Weeks'],
    ['uk', 'Назвали', 'Тижні'],
    ['ru', 'Назвали', 'Недели'],
  ] as const)(
    'keeps every %s cell apart from the next one in the same row',
    async (language, shareHeading, windowHeading) => {
      const bytes = await renderMonthlyPdf(reportData({ engines }), null, language);
      const drawn = extractPdfRuns(Buffer.from(bytes)).map((run) => run.text);
      for (const cell of [shareHeading, windowHeading, '60% (24/40)', '2026-W46 – 2026-W49']) {
        expect(drawn).toContain(cell);
      }
      expect(collidingRuns(bytes)).toEqual([]);
    },
  );

  // A cell wraps at its column's width, so words filling the last column reach the table's right
  // edge: columns that add up to more than the content width print past the margin.
  it.each(['en', 'uk', 'ru'] as const)(
    'keeps the last column of the %s "By assistant" table inside the right margin',
    async (language) => {
      const words = Array.from({ length: 40 }, () => 'ii').join(' ');
      const wide: MonthlyReportData['engines'] = [
        { ...measured('chatgpt'), window: { fromWeek: words, toWeek: words } },
      ];
      const bytes = await renderMonthlyPdf(reportData({ engines: wide }), null, language);
      const runs = extractPdfRuns(Buffer.from(bytes));
      expect(runs.some((run) => run.text.startsWith('ii ii'))).toBe(true);
      const overrun = runs.filter((run) => run.x + run.width > PAGE_RIGHT_EDGE);
      expect(overrun.map((run) => run.text)).toEqual([]);
    },
  );
});

describe('the monthly PDF sentences', () => {
  const scan = {
    status: 'partial' as const,
    plan: 'Complete' as const,
    scanId: 'scan_1',
    reportPath: '/scans/scan_1',
    partialReason: null,
    requestLimit: 100,
    finishedAt: at('2027-01-21T10:00:00Z'),
    isVoid: false,
    issues: null,
  };

  it.each([
    ['en', 'Plan: Complete.', 'Partial: some checks did not run.', 'Finished 2027-01-21.'],
    ['uk', 'Тариф: Complete.', 'Частково: деякі перевірки не виконано.', 'Завершено 2027-01-21.'],
    [
      'ru',
      'Тариф: Complete.',
      'Частично: некоторые проверки не выполнены.',
      'Завершено 2027-01-21.',
    ],
  ] as const)(
    'separates the plan from the scan status in %s',
    async (language, plan, partial, date) => {
      const partly = textOf(
        await renderMonthlyPdf(reportData({ grantScan: scan }), null, language),
      );
      expect(partly).toContain(`${plan} ${partial} ${date}`);
      const finished = textOf(
        await renderMonthlyPdf(
          reportData({ grantScan: { ...scan, status: 'finished' } }),
          null,
          language,
        ),
      );
      // Said once, with its date: not "Finished. Finished 2027-01-21."
      expect(finished).toContain(`${plan} ${date}`);
    },
  );

  it.each(['en', 'uk', 'ru'] as const)(
    'puts no full stop after a question mark in %s',
    async (language) => {
      const actions = {
        open: [action({ params: { question: 'Best dentist in Kyiv?' } })],
        done: [],
        resolved: [],
      };
      const text = textOf(await renderMonthlyPdf(reportData({ actions }), null, language));
      expect(text).toContain('Best dentist in Kyiv?');
      expect(text).not.toContain('?.');
    },
  );
});

describe('the content limits', () => {
  it('strips control and bidi characters from a name and caps it near 80 characters', () => {
    expect(cleanText('Rival\u202E Dental\u0007\nStudio\u2066')).toBe('Rival Dental Studio');
    const long = cleanText('x'.repeat(300));
    expect(long.length).toBe(80);
    expect(long.endsWith('…')).toBe(true);
  });

  it('keeps only http(s) URLs of at most 200 characters', () => {
    expect(printableUrl('https://www.yelp.com/biz/a')).toBe('https://www.yelp.com/biz/a');
    expect(printableUrl('javascript:alert(1)')).toBeNull();
    expect(printableUrl('ftp://example.com/file')).toBeNull();
    expect(printableUrl(`https://example.com/${'a'.repeat(200)}`)).toBeNull();
    expect(printableUrl('https://example.com/\u202Egnp.exe')).toBeNull();
  });

  it('lists at most 20 distinct URLs', () => {
    const urls = Array.from({ length: 30 }, (_, index) => `https://example.com/${index}`);
    expect(printableUrls([...urls, ...urls])).toHaveLength(20);
  });
});
