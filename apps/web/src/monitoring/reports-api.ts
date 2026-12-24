// What the reports screen asks the monitoring API: the list of a site's finished service
// months and one month's PDF.
//
// The web app does not depend on the contracts package, so these shapes mirror
// monitoring-reports.ts there by hand (interface H of the package plan), the same way
// dashboard-api.ts does. The API's own sample file is the reference payload.

import { ApiRequestError, apiDownload, apiRequest } from '../api';

export const REPORT_LANGUAGES = ['en', 'uk', 'ru'] as const;
export type ReportLanguage = (typeof REPORT_LANGUAGES)[number];

export type ReportUnavailableReason = 'void' | 'not-in-plan' | 'not-final';
export type GrantScanStatus = 'none' | 'running' | 'finished' | 'partial' | 'failed';
export type ReportKind = 'none' | 'pdf' | 'branded-pdf';

export interface GrantScanView {
  readonly status: GrantScanStatus;
  readonly plan: 'Basic' | 'Complete' | null;
  readonly scanId: string | null;
  /** `/scans/<scanId>`; null when there is no scan, or the month is void. */
  readonly reportPath: string | null;
  /** Only a stop on the customer's money; a partial scan without it never promises a retry. */
  readonly partialReason: 'budget' | null;
  readonly requestLimit: number | null;
}

export interface ReportMonthView {
  readonly periodKey: string;
  readonly from: string;
  readonly to: string;
  readonly finalAt: string;
  readonly available: boolean;
  readonly unavailableReason: ReportUnavailableReason | null;
  readonly branded: boolean;
  readonly grantScan: GrantScanView | null;
}

export interface ReportsResponse {
  readonly site: { readonly id: string; readonly domain: string };
  readonly report: ReportKind;
  readonly firstReportDate: string | null;
  readonly items: readonly ReportMonthView[];
}

function reportsPath(siteId: string): string {
  return `/monitoring/sites/${encodeURIComponent(siteId)}/reports`;
}

export function loadReports(siteId: string): Promise<ReportsResponse> {
  return apiRequest<ReportsResponse>(reportsPath(siteId));
}

const PERIOD_KEY = /^sm-\d{4}-\d{2}-\d{2}$/;

/** The PDF of one month in one language: its bytes and the filename the server chose, if any. */
export async function downloadReport(
  siteId: string,
  periodKey: string,
  language: ReportLanguage,
): Promise<{ readonly blob: Blob; readonly filename: string | null }> {
  // The key comes from the list; a malformed one never reaches the address.
  if (!PERIOD_KEY.test(periodKey)) throw new Error('not a service month key');
  return apiDownload(`${reportsPath(siteId)}/${periodKey}.pdf?language=${language}`);
}

/** A name for the saved file when the server stated none. */
export function fallbackFilename(periodKey: string, language: ReportLanguage): string {
  return `fluxradar-${periodKey}-${language}.pdf`;
}

/**
 * Hands the bytes to the browser as a download under `filename`. The object URL is released once
 * the browser has had its turn to start the download.
 */
export function saveBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** The answer of another endpoint (or a half-written one) is not a list the screen can draw. */
export function isReportsResponse(value: unknown): value is ReportsResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<ReportsResponse>;
  return Array.isArray(candidate.items) && typeof candidate.report === 'string';
}

/** Why a download failed, as far as the screen words it. */
export type ReportFailure =
  'not-found' | 'not-in-plan' | 'void' | 'not-final' | 'too-large' | 'rate-limited' | 'other';

/** The failures that say the list on screen is out of date: it is read again. */
export const STALE_LIST_FAILURES: ReadonlySet<ReportFailure> = new Set([
  'not-found',
  'not-in-plan',
  'void',
  'not-final',
]);

export function reportFailureOf(caught: unknown): ReportFailure {
  if (!(caught instanceof ApiRequestError)) return 'other';
  if (caught.status === 404) return 'not-found';
  if (caught.status === 429) return 'rate-limited';
  if (caught.status === 413) return 'too-large';
  if (caught.status === 409 && caught.code === 'REPORT_NOT_FINAL') return 'not-final';
  if (caught.status === 403 && caught.code === 'REPORT_NOT_IN_PLAN') return 'not-in-plan';
  if (caught.status === 403 && caught.code === 'REPORT_VOID') return 'void';
  return 'other';
}

const SCAN_PATH = /^\/scans\/[A-Za-z0-9_-]{1,64}$/;

/** The scan screen a month points at, only in the shape the API issues; anything else is no link. */
export function scanScreenPath(reportPath: string | null): string | null {
  return reportPath !== null && SCAN_PATH.test(reportPath) ? reportPath : null;
}
