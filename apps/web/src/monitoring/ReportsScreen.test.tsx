import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatDate } from '../format-date';
import {
  OBJECT_URL_LIFETIME_MS,
  fallbackFilename,
  isReportsResponse,
  safePdfFilename,
  saveBlob,
  type GrantScanView,
  type ReportMonthView,
  type ReportsResponse,
} from './reports-api';
import { reportsCopy } from './reports-copy';
import { ReportsScreen } from './ReportsScreen';

// The API's own sample is the payload the real list route sends; the screen is tested against it.
const SAMPLE_PATH = '../api/src/monitoring/reports/fixtures/reports-list.sample.json';
const sample = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as ReportsResponse;
const en = reportsCopy.en;
const SITE = 'site_1';
const LIST_PATH = `/monitoring/sites/${SITE}/reports`;

const RUNNING = 'sm-2027-03-10';
const PARTIAL = 'sm-2027-02-10';
const MONITOR_MONTH = 'sm-2027-01-10';
const FAILED = 'sm-2026-12-10';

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

const PDF_BYTES = new Uint8Array([37, 80, 68, 70]);

function pdf(filename: string | null): Response {
  const headers: Record<string, string> = { 'content-type': 'application/pdf' };
  if (filename !== null) headers['content-disposition'] = `attachment; filename="${filename}"`;
  return new Response(PDF_BYTES, { status: 200, headers });
}

interface Call {
  readonly method: string;
  readonly path: string;
  readonly query: string;
}

/** Answers the list with `lists` in turn (the last one repeats) and a PDF with `onPdf`. */
function stubApi(
  lists: readonly (ReportsResponse | Response)[],
  onPdf: (call: Call) => Response | Promise<Response> = () => pdf(null),
): Call[] {
  const calls: Call[] = [];
  let listReads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const parsed = new URL(url);
      const call = { method: init?.method ?? 'GET', path: parsed.pathname, query: parsed.search };
      calls.push(call);
      if (call.path === LIST_PATH) {
        const next = lists[Math.min(listReads, lists.length - 1)] as ReportsResponse | Response;
        listReads += 1;
        return next instanceof Response ? next.clone() : envelope(next);
      }
      return await onPdf(call);
    }),
  );
  return calls;
}

function scan(overrides: Partial<GrantScanView>): GrantScanView {
  return {
    status: 'finished',
    plan: 'Complete',
    scanId: 'scan_x',
    reportPath: '/scans/scan_x',
    partialReason: null,
    requestLimit: 100,
    ...overrides,
  };
}

/** One available month with the given scan, as the list would send it. */
function month(overrides: Partial<ReportMonthView> = {}): ReportMonthView {
  return {
    periodKey: 'sm-2027-02-10',
    from: '2027-02-10T12:00:00.000Z',
    to: '2027-03-10T11:59:59.999Z',
    finalAt: '2027-03-17T11:59:59.999Z',
    available: true,
    unavailableReason: null,
    branded: false,
    grantScan: scan({}),
    ...overrides,
  };
}

function listOf(
  items: readonly ReportMonthView[],
  overrides: Partial<ReportsResponse> = {},
): ReportsResponse {
  return { ...sample, items, ...overrides };
}

function itemOf(periodKey: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-period="${periodKey}"]`);
  if (element === null) throw new Error(`no month ${periodKey} on screen`);
  return element;
}

const saved: { filename: string; href: string }[] = [];
let revoked: string[] = [];
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;

beforeEach(() => {
  saved.length = 0;
  revoked = [];
  URL.createObjectURL = vi.fn(() => 'blob:report-1');
  URL.revokeObjectURL = vi.fn((url: string) => {
    revoked.push(url);
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ filename: this.download, href: this.href });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
});

describe('the saved file', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('releases the object URL only after a minute, not as the click returns', () => {
    vi.useFakeTimers();
    saveBlob('a.pdf', new Blob(['%PDF']));
    expect(saved).toHaveLength(1);
    vi.advanceTimersByTime(0);
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(OBJECT_URL_LIFETIME_MS - 1);
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(revoked).toEqual(['blob:report-1']);
    expect(OBJECT_URL_LIFETIME_MS).toBeGreaterThanOrEqual(60_000);
  });

  it('accepts only a plain .pdf filename from the server', () => {
    expect(safePdfFilename('report-clinic.example.com-sm-2027-02-10-en.pdf')).toBe(
      'report-clinic.example.com-sm-2027-02-10-en.pdf',
    );
    expect(safePdfFilename(null)).toBeNull();
    for (const bad of ['a/b.pdf', '..\\x.pdf', 'a b.pdf', 'x.PDF', 'x.pdf.exe', '-x.pdf', '']) {
      expect(safePdfFilename(bad)).toBeNull();
    }
  });

  it('names a branded month report-… and the others fluxradar-…', () => {
    expect(fallbackFilename(PARTIAL, 'uk', true)).toBe(`report-${PARTIAL}-uk.pdf`);
    expect(fallbackFilename(PARTIAL, 'uk', false)).toBe(`fluxradar-${PARTIAL}-uk.pdf`);
  });
});

describe('the sample list', () => {
  it('draws every month newest first with its scan, its PDF state and the request limit', async () => {
    stubApi([sample]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(await screen.findByText(en.lead('clinic.example.com'))).toBeTruthy();
    const keys = [...document.querySelectorAll('[data-period]')].map((element) =>
      element.getAttribute('data-period'),
    );
    expect(keys).toEqual([RUNNING, PARTIAL, MONITOR_MONTH, FAILED]);

    // The month that is not final yet says when it will be, in the month's own words.
    const running = within(itemOf(RUNNING));
    expect(running.getByText(en.scanRunning)).toBeTruthy();
    expect(
      running.getByText(en.notFinal(formatDate('2027-04-17T11:59:59.999Z', 'en'))),
    ).toBeTruthy();
    expect(running.getByText(en.requestLimit(100))).toBeTruthy();
    expect(running.queryByRole('button')).toBeNull();

    // A month on a plan without a PDF keeps its scan, linked.
    const monitor = within(itemOf(MONITOR_MONTH));
    expect(monitor.getByText(en.notInPlan)).toBeTruthy();
    expect(monitor.getByText(en.scanFinished)).toBeTruthy();
    expect(monitor.getByText(en.requestLimit(50))).toBeTruthy();
    expect(monitor.getByRole('link').getAttribute('href')).toBe('/scans/scan_sample_1');
    expect(monitor.queryByRole('button')).toBeNull();

    // The finished-with-PDF months offer one button per language.
    expect(within(itemOf(PARTIAL)).getAllByRole('button')).toHaveLength(3);
    expect(within(itemOf(FAILED)).getAllByRole('button')).toHaveLength(3);
  });

  it('does not show the PDF upsell to a subscriber whose plan has the PDF', async () => {
    stubApi([sample]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    expect(screen.queryByText(en.upsellText)).toBeNull();
  });
});

describe('every scan status', () => {
  async function show(item: ReportMonthView): Promise<HTMLElement> {
    stubApi([listOf([item])]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    return itemOf(item.periodKey);
  }

  it('finished: says so and links the scan report', async () => {
    const view = within(await show(month()));
    expect(view.getByText(en.scanFinished)).toBeTruthy();
    const link = view.getByRole('link', { name: new RegExp(en.scanLinkReport) });
    expect(link.getAttribute('href')).toBe('/scans/scan_x');
  });

  it('partial after a budget stop: reads "monthly cost limit reached"', async () => {
    const view = within(
      await show(month({ grantScan: scan({ status: 'partial', partialReason: 'budget' }) })),
    );
    expect(view.getByText(en.scanPartialBudget)).toBeTruthy();
    expect(en.scanPartialBudget).toMatch(/monthly cost limit was reached/);
  });

  it('partial with no reason: never blames the cost limit and never promises a retry', async () => {
    const view = within(
      await show(month({ grantScan: scan({ status: 'partial', partialReason: null }) })),
    );
    expect(view.getByText(en.scanPartial)).toBeTruthy();
    expect(view.queryByText(/cost limit/)).toBeNull();
    for (const language of ['en', 'uk', 'ru'] as const) {
      expect(reportsCopy[language].scanPartial).not.toMatch(
        /retry|again|try|ще раз|повтор|снова|ещё раз/i,
      );
    }
  });

  it('failed with a path: "could not finish", with a link to the scan', async () => {
    const view = within(await show(month({ grantScan: scan({ status: 'failed' }) })));
    expect(view.getByText(en.scanFailed)).toBeTruthy();
    expect(view.getByRole('link').getAttribute('href')).toBe('/scans/scan_x');
  });

  it('failed without a path: no link and no "see the scan report"', async () => {
    const view = within(
      await show(month({ grantScan: scan({ status: 'failed', reportPath: null, scanId: null }) })),
    );
    expect(view.getByText(en.scanFailed)).toBeTruthy();
    expect(view.queryByRole('link')).toBeNull();
    expect(view.queryByText(/scan report/i)).toBeNull();
    expect(en.scanFailed).not.toMatch(/read the site/);
  });

  it('running: says the report is ready when the scan finishes', async () => {
    const view = within(await show(month({ grantScan: scan({ status: 'running' }) })));
    expect(view.getByText(en.scanRunning)).toBeTruthy();
  });

  it('none, or no grant at all: says no scan was run, with no limit label and no link', async () => {
    for (const grantScan of [
      scan({ status: 'none', plan: null, scanId: null, reportPath: null, requestLimit: null }),
      null,
    ]) {
      const view = within(await show(month({ grantScan })));
      expect(view.getByText(en.scanNone)).toBeTruthy();
      expect(view.queryByRole('link')).toBeNull();
      expect(view.queryByText(/assistant requests/)).toBeNull();
      cleanup();
    }
  });

  it('reads a status this build does not know as "no scan"', async () => {
    const unknown = { ...scan({}), status: 'archived' } as unknown as GrantScanView;
    const view = within(await show(month({ grantScan: unknown })));
    expect(view.getByText(en.scanNone)).toBeTruthy();
    expect(view.queryByRole('link')).toBeNull();
    expect(view.queryByText(/undefined/)).toBeNull();
  });

  it('draws only a path the API issues as a link', async () => {
    const view = within(
      await show(month({ grantScan: scan({ reportPath: 'https://evil.example/x' }) })),
    );
    expect(view.queryByRole('link')).toBeNull();
  });
});

describe('every reason a month has no PDF', () => {
  async function show(item: ReportMonthView): Promise<HTMLElement> {
    stubApi([listOf([item])]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    return itemOf(item.periodKey);
  }

  it('void: says the month was refunded and shows no scan line and no scan link', async () => {
    const view = within(
      await show(
        month({
          available: false,
          unavailableReason: 'void',
          grantScan: scan({ status: 'failed', reportPath: null, scanId: null }),
        }),
      ),
    );
    expect(view.getByText(en.voided)).toBeTruthy();
    expect(view.queryByText(en.scanFailed)).toBeNull();
    expect(view.queryByText(/assistant requests/)).toBeNull();
    expect(view.queryByRole('link')).toBeNull();
    expect(view.queryByRole('button')).toBeNull();
  });

  it('not-in-plan: says so, keeps the scan linked and offers no button', async () => {
    const view = within(await show(month({ available: false, unavailableReason: 'not-in-plan' })));
    expect(view.getByText(en.notInPlan)).toBeTruthy();
    expect(view.getByRole('link')).toBeTruthy();
    expect(view.queryByRole('button')).toBeNull();
  });

  it('not-final: says it is final on the date and offers no button', async () => {
    const view = within(await show(month({ available: false, unavailableReason: 'not-final' })));
    expect(view.getByText(en.notFinal(formatDate('2027-03-17T11:59:59.999Z', 'en')))).toBeTruthy();
    expect(view.queryByRole('button')).toBeNull();
  });

  it('available: names the brand when the PDF carries it', async () => {
    const view = within(await show(month({ branded: true })));
    expect(view.getByText(en.brandedNote)).toBeTruthy();
  });
});

describe('the Monitor plan', () => {
  it('offers the PDF upsell only, with a link to the subscription, and keeps the scans linked', async () => {
    const monitor = listOf([month({ available: false, unavailableReason: 'not-in-plan' })], {
      report: 'none',
    });
    stubApi([monitor]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(await screen.findByText(en.upsellText)).toBeTruthy();
    expect(en.upsellText).toBe('Monthly PDF reports are part of Pro and Agency.');
    const upsell = screen.getByRole('link', { name: en.upsellLink });
    expect(upsell.getAttribute('href')).toBe('/monitoring/subscription');
    expect(screen.queryByRole('button')).toBeNull();
    const scanLink = screen.getByRole('link', { name: new RegExp(en.scanLinkReport) });
    expect(scanLink.getAttribute('href')).toBe('/scans/scan_x');
    expect(screen.getByText(en.scanFinished)).toBeTruthy();
  });
});

describe('before the first month has ended', () => {
  it('says when the first report will be ready', async () => {
    stubApi([listOf([], { firstReportDate: '2027-02-17T11:59:59.999Z' })]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(
      await screen.findByText(en.firstReport(formatDate('2027-02-17T11:59:59.999Z', 'en'))),
    ).toBeTruthy();
    expect(en.firstReport('17 February 2027')).toBe(
      'Your first report will be ready on 17 February 2027.',
    );
  });

  it('says only that a month appears when it ends, if there is no date', async () => {
    stubApi([listOf([], { firstReportDate: null })]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(await screen.findByText(en.emptyBody)).toBeTruthy();
    expect(screen.queryByText(/first report/)).toBeNull();
  });

  it('never promises a number of months', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      const text = JSON.stringify(reportsCopy[language], (_key, value: unknown) =>
        typeof value === 'function' ? undefined : value,
      );
      expect(text).not.toMatch(/12|twelve|дванадцят|двенадцат/i);
    }
  });
});

describe('downloading a PDF', () => {
  it('fetches the month in the chosen language and saves it under the server filename', async () => {
    const filename = 'fluxradar-clinic.example.com-sm-2027-02-10-uk.pdf';
    const calls = stubApi([sample], () => pdf(filename));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const button = within(itemOf(PARTIAL)).getByRole('button', {
      name: (name: string) => name.startsWith(en.downloadPdf(en.languageNames.uk)),
    });
    fireEvent.click(button);
    expect(await screen.findByText(en.downloadStarted)).toBeTruthy();
    const request = calls.find((call) => call.path.endsWith('.pdf'));
    expect(request?.path).toBe(`${LIST_PATH}/${PARTIAL}.pdf`);
    expect(request?.query).toBe('?language=uk');
    expect(saved).toEqual([{ filename, href: 'blob:report-1' }]);
    // The object URL outlives the click: iOS Safari reads the blob after it returns.
    expect(revoked).toEqual([]);
  });

  it('names the file itself when the server stated no name', async () => {
    stubApi([sample], () => pdf(null));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    fireEvent.click(
      within(itemOf(PARTIAL)).getByRole('button', {
        name: (name: string) => name.startsWith(en.downloadPdf(en.languageNames.en)),
      }),
    );
    await screen.findByText(en.downloadStarted);
    expect(saved[0]?.filename).toBe(`fluxradar-${PARTIAL}-en.pdf`);
  });

  it('sends one request for a double click and disables the other buttons meanwhile', async () => {
    let release: (response: Response) => void = () => undefined;
    const calls = stubApi(
      [sample],
      () => new Promise<Response>((resolveResponse) => (release = resolveResponse)),
    );
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const buttons = within(itemOf(PARTIAL)).getAllByRole('button');
    // Both clicks land before React has rendered the disabled buttons, as a fast double tap
    // does: only the synchronous guard in the handler stops the second one.
    act(() => {
      (buttons[0] as HTMLElement).click();
      (buttons[0] as HTMLElement).click();
      (buttons[1] as HTMLElement).click();
    });
    await waitFor(() => expect(screen.getByText(en.preparing)).toBeTruthy());
    expect(
      screen.getAllByRole('button').every((button) => (button as HTMLButtonElement).disabled),
    ).toBe(true);
    release(pdf(null));
    await screen.findByText(en.downloadStarted);
    expect(calls.filter((call) => call.path.endsWith('.pdf'))).toHaveLength(1);
  });

  it('says the PDF is being prepared in the accessible name of the button that was pressed', async () => {
    stubApi([sample], () => new Promise<Response>(() => undefined));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    fireEvent.click(within(itemOf(PARTIAL)).getAllByRole('button')[0] as HTMLElement);
    expect(await screen.findByRole('button', { name: en.preparing })).toBeTruthy();
  });

  it('names a branded month file like the server does when the server stated no name', async () => {
    stubApi([listOf([month({ branded: true })])], () => pdf(null));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    fireEvent.click(
      within(itemOf(PARTIAL)).getByRole('button', {
        name: (name: string) => name.startsWith(en.downloadPdf(en.languageNames.ru)),
      }),
    );
    await screen.findByText(en.downloadStarted);
    expect(saved[0]?.filename).toBe(`report-${PARTIAL}-ru.pdf`);
  });

  it.each(['../../evil.pdf', 'name with spaces.pdf', 'report.exe', 'тест.pdf', '.pdf'])(
    'does not use the server filename %j and names the file itself',
    async (unsafeName) => {
      stubApi([sample], () => pdf(unsafeName));
      render(<ReportsScreen language="en" siteId={SITE} />);
      await screen.findByText(en.listTitle);
      fireEvent.click(
        within(itemOf(PARTIAL)).getByRole('button', {
          name: (name: string) => name.startsWith(en.downloadPdf(en.languageNames.en)),
        }),
      );
      await screen.findByText(en.downloadStarted);
      expect(saved[0]?.filename).toBe(`fluxradar-${PARTIAL}-en.pdf`);
    },
  );

  it('keeps the status line mounted and empty until a download starts', async () => {
    stubApi([sample]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const status = document.querySelector('.reports__status') as HTMLElement;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('');
    fireEvent.click(within(itemOf(PARTIAL)).getAllByRole('button')[0] as HTMLElement);
    await waitFor(() => expect(status.textContent).toBe(en.downloadStarted));
    expect(document.querySelector('.reports__status')).toBe(status);
  });

  it('gives each download button the month in its accessible name', async () => {
    stubApi([sample]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const range = en.monthRange(
      formatDate(sample.items[1]!.from, 'en'),
      formatDate(sample.items[1]!.to, 'en'),
    );
    expect(
      within(itemOf(PARTIAL)).getByRole('button', {
        name: en.downloadPdfFor(en.languageNames.ru, range),
      }),
    ).toBeTruthy();
  });
});

describe('a download that is refused', () => {
  async function refuseWith(response: Response, lists: readonly ReportsResponse[] = [sample]) {
    const calls = stubApi(lists, () => response.clone());
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    fireEvent.click(within(itemOf(PARTIAL)).getAllByRole('button')[0] as HTMLElement);
    return { calls, alert: await screen.findByRole('alert') };
  }

  const listReads = (calls: readonly Call[]) =>
    calls.filter((call) => call.path === LIST_PATH).length;

  it('404: says the month is gone and reads the list again', async () => {
    const without = listOf(sample.items.filter((item) => item.periodKey !== PARTIAL));
    const { calls, alert } = await refuseWith(refusal(404, 'NOT_FOUND'), [sample, without]);
    expect(alert.textContent).toBe(en.downloadErrors.notFound);
    await waitFor(() => expect(document.querySelector(`[data-period="${PARTIAL}"]`)).toBeNull());
    expect(listReads(calls)).toBe(2);
    // The refusal stays on screen after the refresh.
    expect(screen.getByRole('alert').textContent).toBe(en.downloadErrors.notFound);
  });

  it('409 REPORT_NOT_FINAL: says when it is final and refreshes', async () => {
    const { calls, alert } = await refuseWith(refusal(409, 'REPORT_NOT_FINAL'));
    expect(alert.textContent).toBe(
      en.downloadErrors.notFinal(formatDate('2027-03-17T11:59:59.999Z', 'en')),
    );
    await waitFor(() => expect(listReads(calls)).toBe(2));
  });

  it('403 REPORT_NOT_IN_PLAN: names the plans and refreshes', async () => {
    const { calls, alert } = await refuseWith(refusal(403, 'REPORT_NOT_IN_PLAN'));
    expect(alert.textContent).toBe(en.downloadErrors.notInPlan);
    await waitFor(() => expect(listReads(calls)).toBe(2));
  });

  it('403 REPORT_VOID: says the month was refunded and refreshes', async () => {
    const { calls, alert } = await refuseWith(refusal(403, 'REPORT_VOID'));
    expect(alert.textContent).toBe(en.downloadErrors.voided);
    await waitFor(() => expect(listReads(calls)).toBe(2));
  });

  it('413: says the report is too large and does not refresh', async () => {
    const { calls, alert } = await refuseWith(refusal(413, 'REPORT_TOO_LARGE'));
    expect(alert.textContent).toBe(en.downloadErrors.tooLarge);
    expect(listReads(calls)).toBe(1);
  });

  it('429: asks to wait and does not refresh', async () => {
    const { calls, alert } = await refuseWith(refusal(429, 'RATE_LIMITED'));
    expect(alert.textContent).toBe(en.downloadErrors.rateLimited);
    expect(listReads(calls)).toBe(1);
  });

  it('401: asks to sign in again and does not refresh', async () => {
    const { calls, alert } = await refuseWith(refusal(401, 'UNAUTHORIZED'));
    expect(alert.textContent).toBe(en.downloadErrors.signedOut);
    expect(en.downloadErrors.signedOut).toMatch(/Sign in again/);
    expect(listReads(calls)).toBe(1);
  });

  it.each([429, 413])(
    '%i: moves focus to the alert, which a phone may have scrolled away',
    async (status) => {
      const { alert } = await refuseWith(refusal(status, 'X'));
      await waitFor(() => expect(document.activeElement).toBe(alert));
      expect(alert.getAttribute('tabindex')).toBe('-1');
    },
  );

  it('keeps the old list and shows only the notice when the refresh after a refusal fails', async () => {
    const { calls, alert } = await refuseWith(refusal(404, 'NOT_FOUND'), [
      sample,
      refusal(500, 'INTERNAL') as unknown as ReportsResponse,
    ]);
    await waitFor(() => expect(listReads(calls)).toBe(2));
    expect(alert.textContent).toBe(en.downloadErrors.notFound);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.queryByText(en.loadFailed)).toBeNull();
    expect(document.querySelector(`[data-period="${PARTIAL}"]`)).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(alert));
  });

  it('anything else: a plain sentence, and the button works again', async () => {
    const { alert } = await refuseWith(refusal(500, 'INTERNAL'));
    expect(alert.textContent).toBe(en.downloadErrors.generic);
    const button = within(itemOf(PARTIAL)).getAllByRole('button')[0] as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it('never draws what the server wrote', async () => {
    const hostile = new Response(
      JSON.stringify({
        success: false,
        data: null,
        error: { code: 'REPORT_TOO_LARGE', message: '<img src=x onerror="alert(1)"> server text' },
      }),
      { status: 413, headers: { 'content-type': 'application/json' } },
    );
    const { alert } = await refuseWith(hostile);
    expect(alert.textContent).toBe(en.downloadErrors.tooLarge);
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).not.toMatch(/server text/);
  });
});

describe('loading the list', () => {
  it('shows an alert with a retry when the list cannot be read, and recovers', async () => {
    stubApi([refusal(500, 'INTERNAL'), sample]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(en.loadFailed)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(alert));
    fireEvent.click(within(alert).getByRole('button', { name: en.retry }));
    expect(await screen.findByText(en.listTitle)).toBeTruthy();
    const title = screen.getByRole('heading', { level: 2 });
    await waitFor(() => expect(document.activeElement).toBe(title));
  });

  it('says the site was not found, with no retry', async () => {
    stubApi([refusal(404, 'NOT_FOUND')]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(en.loadNotFound)).toBeTruthy();
    expect(within(alert).queryByRole('button')).toBeNull();
  });

  it('says to wait after a rate limit', async () => {
    stubApi([refusal(429, 'RATE_LIMITED')]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(within(await screen.findByRole('alert')).getByText(en.loadRateLimited)).toBeTruthy();
  });

  it('treats an answer that is not a list as a failure', async () => {
    stubApi([{ nonsense: true } as unknown as ReportsResponse]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(within(await screen.findByRole('alert')).getByText(en.loadFailed)).toBeTruthy();
  });

  it('treats a list with a half-written month as a failure', () => {
    expect(isReportsResponse(sample)).toBe(true);
    expect(isReportsResponse({ ...sample, items: [{ periodKey: 'sm-2027-02-10' }] })).toBe(false);
    expect(isReportsResponse({ ...sample, items: [null] })).toBe(false);
    expect(isReportsResponse({ ...sample, site: undefined })).toBe(false);
  });

  it('links back to the results of the site', async () => {
    stubApi([sample]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const back = screen.getByRole('link', { name: new RegExp(en.backToResults) });
    expect(back.getAttribute('href')).toBe(`/monitoring/sites/${SITE}`);
  });

  it('sits in the monitoring window, whose controls are 44px targets', async () => {
    stubApi([sample]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    expect(document.querySelector('.monitoring-window')).not.toBeNull();
    const css = readFileSync(resolve(process.cwd(), 'src/styles/monitoring-base.css'), 'utf8');
    expect(css).toMatch(/\.monitoring-window \.button,[\s\S]*?min-height: 44px;/);
  });
});

describe('the other languages', () => {
  it('has the same keys in every interface language', () => {
    const shape = (value: unknown): unknown =>
      typeof value === 'function'
        ? 'fn'
        : value !== null && typeof value === 'object'
          ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)]))
          : typeof value;
    expect(shape(reportsCopy.uk)).toEqual(shape(reportsCopy.en));
    expect(shape(reportsCopy.ru)).toEqual(shape(reportsCopy.en));
  });

  it.each(['uk', 'ru'] as const)(
    'draws the sample in %s with the reduced-limit label',
    async (language) => {
      stubApi([sample]);
      render(<ReportsScreen language={language} siteId={SITE} />);
      const copy = reportsCopy[language];
      expect(await screen.findByText(copy.listTitle)).toBeTruthy();
      expect(within(itemOf(RUNNING)).getByText(copy.requestLimit(100))).toBeTruthy();
      expect(within(itemOf(MONITOR_MONTH)).getByText(copy.notInPlan)).toBeTruthy();
      expect(
        within(itemOf(PARTIAL)).getByRole('button', {
          name: (name: string) => name.startsWith(copy.downloadPdf(copy.languageNames.uk)),
        }),
      ).toBeTruthy();
    },
  );
});
