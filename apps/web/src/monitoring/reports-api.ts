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
export type GrantScanStatus =
  | 'none'
  | 'running'
  | 'finished'
  | 'partial'
  | 'failed'
  /** The month made a scan and its report is no longer kept. */
  | 'removed';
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
  readonly site: {
    readonly id: string;
    readonly domain: string;
    /** Monitoring of the site is paused; absent for an active site and from an older API. */
    readonly paused?: boolean;
  };
  readonly report: ReportKind;
  readonly firstReportDate: string | null;
  /** The account's notification time zone: moments (final on, first report) read in it. */
  readonly displayTimeZone: string;
  readonly items: readonly ReportMonthView[];
}

/** A list that passed the shape check; an older server leaves the time zone out. */
export type ReportsListAnswer = Omit<ReportsResponse, 'displayTimeZone'> & {
  readonly displayTimeZone?: string;
};

/** The zone the dates read in when the server named none. */
const DEFAULT_DISPLAY_TIME_ZONE = 'UTC';

export function withDisplayTimeZone(list: ReportsListAnswer): ReportsResponse {
  return { ...list, displayTimeZone: list.displayTimeZone ?? DEFAULT_DISPLAY_TIME_ZONE };
}

function reportsPath(siteId: string): string {
  return `/monitoring/sites/${encodeURIComponent(siteId)}/reports`;
}

/** The list as the server sent it: the screen checks it (`isReportsResponse`) before it trusts it. */
export function loadReports(siteId: string): Promise<unknown> {
  return apiRequest<unknown>(reportsPath(siteId));
}

const PERIOD_KEY = /^sm-\d{4}-\d{2}-\d{2}$/;
// Letters, digits, dot, dash and underscore only, ending in .pdf: nothing a path or a shell reads.
const SAFE_PDF_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}\.pdf$/;

/** The server's filename when it is a plain `.pdf` name, otherwise null (the caller names it). */
export function safePdfFilename(filename: string | null): string | null {
  return filename !== null && SAFE_PDF_FILENAME.test(filename) ? filename : null;
}

/** The PDF of one month in one language: its bytes and the server's filename, if it is a safe one. */
export async function downloadReport(
  siteId: string,
  periodKey: string,
  language: ReportLanguage,
): Promise<{ readonly blob: Blob; readonly filename: string | null }> {
  // The key comes from the list; a malformed one never reaches the address.
  if (!PERIOD_KEY.test(periodKey)) throw new Error('not a service month key');
  const { blob, filename } = await apiDownload(
    `${reportsPath(siteId)}/${periodKey}.pdf?language=${language}`,
  );
  return { blob, filename: safePdfFilename(filename) };
}

/**
 * The host the server puts in a file name: `host` of the stored address (the port included),
 * anything but letters, digits, dot and dash turned into a dash. Same rule as the API's own.
 */
export function reportFileHost(domain: string): string {
  let host = domain;
  try {
    host = new URL(domain).host;
  } catch {
    // Not an address: the stored value is cleaned as it is, as the server does.
  }
  const cleaned = host.replaceAll(/[^A-Za-z0-9.-]/g, '-');
  return cleaned === '' ? 'site' : cleaned;
}

/**
 * A name for the saved file when the server stated none, built as the server builds it:
 * `fluxradar-<host>-<period>-<language>.pdf`, and `report-…` for a branded month.
 */
export function fallbackFilename(
  domain: string,
  periodKey: string,
  language: ReportLanguage,
  isBranded: boolean,
): string {
  return `${isBranded ? 'report' : 'fluxradar'}-${reportFileHost(domain)}-${periodKey}-${language}.pdf`;
}

export { OBJECT_URL_LIFETIME_MS, saveBlob } from '../save-blob';

const SCAN_STATUSES: ReadonlySet<string> = new Set<GrantScanStatus>([
  'none',
  'running',
  'finished',
  'partial',
  'failed',
  'removed',
]);

/** A status this build does not know reads as "no scan", never as a gap in the screen's tables. */
export function scanStatusOf(scan: GrantScanView | null | undefined): GrantScanStatus {
  return scan != null && SCAN_STATUSES.has(scan.status) ? scan.status : 'none';
}

function isMonthView(value: unknown): value is ReportMonthView {
  if (typeof value !== 'object' || value === null) return false;
  const month = value as Partial<ReportMonthView>;
  return (
    typeof month.periodKey === 'string' &&
    typeof month.from === 'string' &&
    typeof month.to === 'string' &&
    typeof month.finalAt === 'string' &&
    typeof month.available === 'boolean' &&
    // `null` is "no scan this month"; a month that leaves the field out is not one this build knows.
    typeof month.grantScan === 'object'
  );
}

/** The answer of another endpoint (or a half-written one) is not a list the screen can draw. */
export function isReportsResponse(value: unknown): value is ReportsListAnswer {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<ReportsListAnswer>;
  return (
    Array.isArray(candidate.items) &&
    candidate.items.every(isMonthView) &&
    typeof candidate.report === 'string' &&
    // A list without a zone is still a list: its dates read in UTC (`withDisplayTimeZone`).
    (candidate.displayTimeZone === undefined || typeof candidate.displayTimeZone === 'string') &&
    typeof candidate.site?.domain === 'string'
  );
}

/** Why a download failed, as far as the screen words it. */
export type ReportFailure =
  | 'signed-out'
  | 'not-found'
  | 'not-in-plan'
  | 'void'
  | 'not-final'
  | 'too-large'
  | 'rate-limited'
  | 'other';

/** The failures that say the list on screen is out of date: it is read again. */
export const STALE_LIST_FAILURES: ReadonlySet<ReportFailure> = new Set([
  'not-found',
  'not-in-plan',
  'void',
  'not-final',
]);

export function reportFailureOf(caught: unknown): ReportFailure {
  if (!(caught instanceof ApiRequestError)) return 'other';
  if (caught.status === 401) return 'signed-out';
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
