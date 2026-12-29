import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatDate } from '../format-date';
import {
  isReportsResponse,
  reportFileHost,
  scanStatusOf,
  type ReportMonthView,
  type ReportsResponse,
} from './reports-api';
import { reportsCopy } from './reports-copy';
import { ReportMonthItem } from './ReportMonthItem';
import { ReportsScreen } from './ReportsScreen';
import {
  LIST_PATH,
  PARTIAL,
  SITE,
  en,
  envelope,
  itemOf,
  month,
  pdf,
  refusal,
  sample,
  stubApi,
} from './reports-test-support';

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:report-1');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function firstPdfButton(periodKey: string): HTMLButtonElement {
  return within(itemOf(periodKey)).getAllByRole('button')[0] as HTMLButtonElement;
}

/** A list that is read once, then waits for `release` before it answers a second time. */
function stubSlowRefresh(refused: Response) {
  let reads = 0;
  let release: (answer: Response) => void = () => undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (new URL(url).pathname !== LIST_PATH) return refused.clone();
      reads += 1;
      if (reads === 1) return envelope(sample);
      return await new Promise<Response>((resolveRead) => (release = resolveRead));
    }),
  );
  return { release: (answer: Response) => release(answer) };
}

describe('the notice after a refusal that says the list is out of date', () => {
  const without = (periodKey: string): ReportsResponse => ({
    ...sample,
    items: sample.items.filter((item) => item.periodKey !== periodKey),
  });

  it('does not say the list was refreshed while it is being read, and says it once it was', async () => {
    const slow = stubSlowRefresh(refusal(404, 'NOT_FOUND'));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    fireEvent.click(firstPdfButton(PARTIAL));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(en.downloadErrors.notFound);
    expect(alert.textContent).not.toContain(en.downloadErrors.listRefreshed);

    await act(async () => slow.release(envelope(without(PARTIAL))));
    await waitFor(() =>
      expect(alert.textContent).toBe(
        `${en.downloadErrors.notFound} ${en.downloadErrors.listRefreshed}`,
      ),
    );
  });

  it('says the list could not be refreshed, and keeps the refused month off, when the read fails', async () => {
    const slow = stubSlowRefresh(refusal(403, 'REPORT_VOID'));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    fireEvent.click(firstPdfButton(PARTIAL));
    const alert = await screen.findByRole('alert');

    await act(async () => slow.release(refusal(500, 'INTERNAL')));
    await waitFor(() =>
      expect(alert.textContent).toBe(
        `${en.downloadErrors.voided} ${en.downloadErrors.listNotRefreshed}`,
      ),
    );
    expect(alert.textContent).not.toContain(en.downloadErrors.listRefreshed);
    // The old list is still drawn, but the month the server refused cannot be asked for again.
    const refusedButtons = within(itemOf(PARTIAL)).getAllByRole('button');
    expect(refusedButtons.every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    const others = sample.items.filter(
      (item) => item.periodKey !== PARTIAL && item.available && item.unavailableReason === null,
    );
    expect(others.length).toBeGreaterThan(0);
    for (const item of others) {
      for (const button of within(itemOf(item.periodKey)).getAllByRole('button')) {
        expect((button as HTMLButtonElement).disabled).toBe(false);
      }
    }
  });

  it('offers the month again once a later read succeeds with it still listed', async () => {
    const slow = stubSlowRefresh(refusal(409, 'REPORT_NOT_FINAL'));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    fireEvent.click(firstPdfButton(PARTIAL));
    await screen.findByRole('alert');
    await act(async () => slow.release(envelope(sample)));
    await waitFor(() => expect(firstPdfButton(PARTIAL).disabled).toBe(false));
  });

  it('adds no sentence about the list to a refusal that does not read it again', async () => {
    stubApi([sample], () => refusal(429, 'RATE_LIMITED'));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    fireEvent.click(firstPdfButton(PARTIAL));
    expect((await screen.findByRole('alert')).textContent).toBe(en.downloadErrors.rateLimited);
  });

  it.each(['uk', 'ru'] as const)('words both list sentences in %s', (language) => {
    const errors = reportsCopy[language].downloadErrors;
    expect(errors.listRefreshed).not.toBe(en.downloadErrors.listRefreshed);
    expect(errors.listNotRefreshed).not.toBe(en.downloadErrors.listNotRefreshed);
    // The refusals no longer claim a refresh themselves.
    expect(errors.notFound).not.toBe('');
    expect(errors.notFound).not.toContain(errors.listRefreshed);
    expect(errors.voided).not.toContain(errors.listRefreshed);
    expect(errors.notInPlan).not.toContain(errors.listRefreshed);
    expect(errors.notFinal('2027-01-01')).not.toContain(errors.listRefreshed);
  });
});

describe('focus after a download', () => {
  it('returns to the button that was pressed once the PDF has started', async () => {
    let release: (answer: Response) => void = () => undefined;
    stubApi([sample], () => new Promise<Response>((resolveRead) => (release = resolveRead)));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const button = firstPdfButton(PARTIAL);
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(button.disabled).toBe(true));
    // A browser drops focus from a button that becomes disabled; happy-dom does not, so it is said here.
    const stand = document.body.appendChild(document.createElement('button'));
    stand.focus();
    stand.remove();
    expect(document.activeElement).toBe(document.body);
    await act(async () => release(pdf(null)));
    await screen.findByText(en.downloadStarted);
    await waitFor(() => expect(document.activeElement).toBe(firstPdfButton(PARTIAL)));
  });

  it('does not take focus from a place the reader moved to meanwhile', async () => {
    stubApi([sample], () => pdf(null));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const back = screen.getByRole('link', { name: new RegExp(en.backToResults) });
    const button = firstPdfButton(PARTIAL);
    button.focus();
    fireEvent.click(button);
    back.focus();
    await screen.findByText(en.downloadStarted);
    expect(document.activeElement).toBe(back);
  });
});

describe('a list that leaves the scan out', () => {
  it('reads a missing scan as "no scan"', () => {
    expect(scanStatusOf(undefined)).toBe('none');
    expect(scanStatusOf(null)).toBe('none');
  });

  it('draws a month whose scan is missing as "no scan", without failing', () => {
    const view = { ...month(), grantScan: undefined } as unknown as ReportMonthView;
    render(
      <ul>
        <ReportMonthItem
          copy={en}
          language="en"
          timeZone="UTC"
          item={view}
          active={null}
          isRefused={false}
          onDownload={() => undefined}
        />
      </ul>,
    );
    expect(screen.getByText(en.scanNone)).toBeTruthy();
  });

  it('accepts a list only when each month has a scan or an explicit null', () => {
    const [first] = sample.items;
    const withoutScan = Object.fromEntries(
      Object.entries(first as ReportMonthView).filter(([key]) => key !== 'grantScan'),
    );
    expect(isReportsResponse({ ...sample, items: [{ ...first, grantScan: null }] })).toBe(true);
    expect(isReportsResponse({ ...sample, items: [withoutScan] })).toBe(false);
    expect(isReportsResponse({ ...sample, items: [{ ...first, grantScan: 'finished' }] })).toBe(
      false,
    );
  });
});

describe('the file name the screen picks itself', () => {
  it('cleans the host as the server does: the port stays, anything odd becomes a dash', () => {
    expect(reportFileHost('https://clinic.example.com')).toBe('clinic.example.com');
    expect(reportFileHost('https://shop.example:8443/path')).toBe('shop.example-8443');
    expect(reportFileHost('not a url!')).toBe('not-a-url-');
    expect(reportFileHost('')).toBe('site');
  });
});

describe('the signed-out refusal', () => {
  it('links to this very address, which asks to sign in and comes back here', async () => {
    stubApi([sample], () => refusal(401, 'UNAUTHORIZED'));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    fireEvent.click(firstPdfButton(PARTIAL));
    const alert = await screen.findByRole('alert');
    const link = within(alert).getByRole('link', { name: en.downloadErrors.signInLink });
    expect(link.getAttribute('href')).toBe(LIST_PATH);
  });

  it('adds no sign-in link to other refusals', async () => {
    stubApi([sample], () => refusal(429, 'RATE_LIMITED'));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    fireEvent.click(firstPdfButton(PARTIAL));
    expect(within(await screen.findByRole('alert')).queryByRole('link')).toBeNull();
  });
});

describe('structure and wording of the list', () => {
  it('makes each month a heading of the level below the list title', async () => {
    stubApi([sample]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    expect(screen.getByRole('heading', { level: 3, name: en.listTitle })).toBeTruthy();
    const months = screen.getAllByRole('heading', { level: 4 });
    expect(months).toHaveLength(sample.items.length);
    for (const [index, item] of sample.items.entries()) {
      expect(months[index]?.textContent).toBe(
        en.monthRange(formatDate(item.from, 'en'), formatDate(item.to, 'en')),
      );
    }
  });

  it('says a refunded month was refunded or disputed', () => {
    expect(en.voided).toContain('disputed');
    expect(en.downloadErrors.voided).toContain('disputed');
  });
});
