// Shared by the reports screen tests: the API's own sample list and a fetch stub that answers it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { vi } from 'vitest';

import { reportsCopy } from './reports-copy';
import type { GrantScanView, ReportMonthView, ReportsResponse } from './reports-api';

// The API's own sample is the payload the real list route sends; the screen is tested against it.
export const SAMPLE_PATH = '../api/src/monitoring/reports/fixtures/reports-list.sample.json';
export const sample = JSON.parse(
  readFileSync(resolve(process.cwd(), SAMPLE_PATH), 'utf8'),
) as ReportsResponse;
export const en = reportsCopy.en;
export const SITE = 'site_1';
export const LIST_PATH = `/monitoring/sites/${SITE}/reports`;

export const RUNNING = 'sm-2027-03-10';
export const PARTIAL = 'sm-2027-02-10';
export const MONITOR_MONTH = 'sm-2027-01-10';
export const FAILED = 'sm-2026-12-10';

export function envelope(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: status < 400, data, error: null }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function refusal(status: number, code: string): Response {
  return new Response(
    JSON.stringify({ success: false, data: null, error: { code, message: 'server text' } }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

export const PDF_BYTES = new Uint8Array([37, 80, 68, 70]);

export function pdf(filename: string | null): Response {
  const headers: Record<string, string> = { 'content-type': 'application/pdf' };
  if (filename !== null) headers['content-disposition'] = `attachment; filename="${filename}"`;
  return new Response(PDF_BYTES, { status: 200, headers });
}

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly query: string;
}

/** Answers the list with `lists` in turn (the last one repeats) and a PDF with `onPdf`. */
export function stubApi(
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

export function scan(overrides: Partial<GrantScanView>): GrantScanView {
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
export function month(overrides: Partial<ReportMonthView> = {}): ReportMonthView {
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

export function listOf(
  items: readonly ReportMonthView[],
  overrides: Partial<ReportsResponse> = {},
): ReportsResponse {
  return { ...sample, items, ...overrides };
}

export function itemOf(periodKey: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-period="${periodKey}"]`);
  if (element === null) throw new Error(`no month ${periodKey} on screen`);
  return element;
}
