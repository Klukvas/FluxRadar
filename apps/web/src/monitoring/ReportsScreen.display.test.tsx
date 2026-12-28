import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isReportsResponse, type ReportsResponse } from './reports-api';
import { reportsCopy } from './reports-copy';
import { ReportsScreen } from './ReportsScreen';
import {
  LIST_PATH,
  PARTIAL,
  SITE,
  en,
  envelope,
  itemOf,
  listOf,
  month,
  refusal,
  sample,
  scan,
  stubApi,
} from './reports-test-support';

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:report');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// 22:30 UTC on the 17th is already the 18th in Kiritimati (UTC+14) and still the 17th in UTC.
const LATE_EVENING = '2027-03-17T22:30:00.000Z';

describe('the screen reads moments in the account display zone', () => {
  it('says when a month is final on the day it is final in that zone', async () => {
    const notFinal = month({
      periodKey: 'sm-2027-02-10',
      available: false,
      unavailableReason: 'not-final',
      finalAt: LATE_EVENING,
    });
    stubApi([listOf([notFinal], { displayTimeZone: 'Pacific/Kiritimati' })]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    expect(within(itemOf('sm-2027-02-10')).getByText(en.notFinal('18 March 2027'))).toBeTruthy();
    cleanup();

    stubApi([listOf([notFinal], { displayTimeZone: 'UTC' })]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    expect(within(itemOf('sm-2027-02-10')).getByText(en.notFinal('17 March 2027'))).toBeTruthy();
  });

  it('says when the first report comes in that zone, and keeps the month range in UTC', async () => {
    stubApi([listOf([], { firstReportDate: LATE_EVENING, displayTimeZone: 'Pacific/Kiritimati' })]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(await screen.findByText(en.firstReport('18 March 2027'))).toBeTruthy();
    cleanup();

    // The month itself is a UTC span: 10 February 12:00 to 10 March 11:59 in every zone.
    stubApi([listOf([month()], { displayTimeZone: 'Pacific/Kiritimati' })]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    expect(
      screen.getByRole('heading', { name: en.monthRange('10 February 2027', '10 March 2027') }),
    ).toBeTruthy();
  });

  it('reads a list that names no zone in UTC instead of failing it', async () => {
    const full = listOf([], { firstReportDate: LATE_EVENING });
    const withoutZone = Object.fromEntries(
      Object.entries(full).filter(([key]) => key !== 'displayTimeZone'),
    );
    stubApi([withoutZone as unknown as ReportsResponse]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(await screen.findByText(en.firstReport('17 March 2027'))).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(isReportsResponse(withoutZone)).toBe(true);
    expect(isReportsResponse({ ...withoutZone, displayTimeZone: 5 })).toBe(false);
  });

  it('survives a zone name the browser does not know', async () => {
    stubApi([listOf([], { firstReportDate: LATE_EVENING, displayTimeZone: 'Not/AZone' })]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    expect(await screen.findByText(en.firstReport('17 March 2027'))).toBeTruthy();
  });
});

describe('sentences that end with a date', () => {
  it.each(['uk', 'ru'] as const)('%s: no second full stop after the year mark', (language) => {
    const copy = reportsCopy[language];
    const yearMark = language === 'uk' ? 'р.' : 'г.';
    const date = `18 березня 2027 ${yearMark}`;
    for (const sentence of [
      copy.firstReport(date),
      copy.notFinal(date),
      copy.downloadErrors.notFinal(date),
    ]) {
      expect(sentence).not.toContain('..');
      expect(sentence).toContain(`${date}`);
    }
  });

  it('keeps the year mark with its year inside a month range', () => {
    expect(reportsCopy.uk.monthRange('10 лютого 2027 р.', '10 березня 2027 р.')).toBe(
      '10 лютого 2027\u00A0р. – 10 березня 2027\u00A0р.',
    );
    expect(reportsCopy.ru.monthRange('10 февраля 2027 г.', '10 марта 2027 г.')).toBe(
      '10 февраля 2027\u00A0г. – 10 марта 2027\u00A0г.',
    );
    expect(reportsCopy.en.monthRange('10 February 2027', '10 March 2027')).toBe(
      '10 February 2027 – 10 March 2027',
    );
  });

  it('draws the real Ukrainian first-report sentence with one full stop', async () => {
    stubApi([listOf([], { firstReportDate: '2027-03-17T10:00:00.000Z', displayTimeZone: 'UTC' })]);
    render(<ReportsScreen language="uk" siteId={SITE} />);
    const sentence = await screen.findByText(/Ваш перший звіт буде готовий/);
    expect(sentence.textContent).not.toContain('..');
  });
});

describe('the preparing button', () => {
  it('is announced as busy and in the status line, and keeps its idle text for its width', async () => {
    stubApi([sample], () => new Promise<Response>(() => undefined));
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const button = within(itemOf(PARTIAL)).getAllByRole('button')[0] as HTMLElement;
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));
    expect(screen.getByRole('status').textContent).toBe(en.preparing);
    // The button still names its month, so "Preparing the PDF" is not announced twice.
    expect(button.getAttribute('aria-label')).toBe(
      en.downloadPdfFor(en.languageNames.en, en.monthRange('10 February 2027', '10 March 2027')),
    );
    const texts = button.querySelectorAll('.reports__label-text');
    expect(texts).toHaveLength(2);
    expect(texts[0]?.getAttribute('data-hidden')).toBe('true');
    expect(texts[0]?.textContent).toBe(en.downloadPdf(en.languageNames.en));
    expect(texts[1]?.textContent).toBe(en.preparing);
  });
});

describe('a month the server refused while the list is read again', () => {
  /** A fetch stub whose second list read waits until the test lets it go. */
  function stubWithHeldRefresh() {
    const releases: ((response: Response) => void)[] = [];
    let listReads = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        if (path === LIST_PATH) {
          listReads += 1;
          if (listReads === 1) return envelope(sample);
          return await new Promise<Response>((resolve) => releases.push(resolve));
        }
        return refusal(404, 'NOT_FOUND');
      }),
    );
    return releases;
  }

  it('keeps the refused button off but does not call it "Preparing the PDF"', async () => {
    const releases = stubWithHeldRefresh();
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const button = within(itemOf(PARTIAL)).getAllByRole('button')[0] as HTMLButtonElement;
    fireEvent.click(button);
    await waitFor(() => expect(releases).toHaveLength(1));
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('false');
    expect(button.textContent).not.toContain(en.preparing);
    expect(button.textContent).toBe(en.downloadPdf(en.languageNames.en));
    await act(async () => releases[0]?.(envelope(sample)));
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it('keeps two refused months off together while either list read is still running', async () => {
    const releases = stubWithHeldRefresh();
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const second = sample.items.find(
      (item) => item.available && item.periodKey !== PARTIAL,
    )?.periodKey;
    if (second === undefined) throw new Error('the sample has no second downloadable month');
    const first = within(itemOf(PARTIAL)).getAllByRole('button')[0] as HTMLButtonElement;
    const other = within(itemOf(second)).getAllByRole('button')[0] as HTMLButtonElement;
    fireEvent.click(first);
    await waitFor(() => expect(releases).toHaveLength(1));
    fireEvent.click(other);
    await waitFor(() => expect(releases).toHaveLength(2));
    expect(first.disabled).toBe(true);
    expect(other.disabled).toBe(true);
    // The first read was overtaken by the second one, so it claims nothing: neither the month
    // it was started for nor the one refused after it may be freed while the second read runs.
    await act(async () => releases[0]?.(envelope(sample)));
    expect(first.disabled).toBe(true);
    expect(other.disabled).toBe(true);
    await act(async () => releases[1]?.(envelope(sample)));
    await waitFor(() => expect(other.disabled).toBe(false));
    expect(first.disabled).toBe(false);
  });
});

describe('a month whose scan report is no longer kept', () => {
  it('says so, with no link and no chip, instead of "no scan was run"', async () => {
    const removed = month({
      grantScan: scan({ status: 'removed', scanId: null, reportPath: null, requestLimit: 100 }),
    });
    stubApi([listOf([removed])]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const item = itemOf(removed.periodKey);
    expect(within(item).getByText(en.scanRemoved)).toBeTruthy();
    expect(within(item).queryByText(en.scanNone)).toBeNull();
    expect(item.querySelector('.reports__scan-link')).toBeNull();
  });

  it('draws a refunded month with a failed scan as refunded, with no scan link', async () => {
    const voided = month({
      available: false,
      unavailableReason: 'void',
      grantScan: scan({ status: 'failed', reportPath: null }),
    });
    stubApi([listOf([voided])]);
    render(<ReportsScreen language="en" siteId={SITE} />);
    await screen.findByText(en.listTitle);
    const item = itemOf(voided.periodKey);
    expect(within(item).getByText(en.voided)).toBeTruthy();
    expect(item.querySelector('a')).toBeNull();
  });
});

describe('the copy for a scan that did not finish', () => {
  it('fits a failed and a cancelled scan alike, and never blames the reader or promises a retry', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      expect(reportsCopy[language].scanFailed).not.toMatch(/retry|again|повтор|ще раз|снова/i);
    }
    expect(en.scanFailed).toBe('The scan did not finish this month.');
  });
});
