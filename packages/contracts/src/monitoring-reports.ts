// Monthly reports and the monthly grant scans (interface H): the list of a monitored site's
// finished service months that the reports screen renders.
//
// Every finished month lists its grant scan with a link to the scan report, whatever the tier:
// only the monthly PDF depends on the tier. A month's report is final 7 days after the month ends
// (D-C70); until then the PDF is not offered and the screen says when it will be. The month's end
// is its last included instant (the next service month's start minus 1 ms).
//
// The PDF is rendered on demand and never stored: there is no report id, only the site, the
// month's key and a language.
//
// Time zones: a service month is a span of UTC instants, and the PDF and the screen both write its
// days in UTC, so a month's range reads the same as its period key everywhere. `displayTimeZone`
// (the account's notification zone, UTC without one) is for the moments that belong to the reader,
// such as "ready on <date>" (`finalAt`, `firstReportDate`).
//
// The list holds at most 12 months, and only months whose whole evidence window retention still
// keeps (a month older than that is neither listed nor downloadable). It promises no number of
// months to keep.
//
// Branding: a month's PDF carries the account's brand when its grant is white-label (without a grant:
// the month was opened on Agency) AND the account's branding is switched on (`branded`).

import { z } from 'zod';

import { MONITORING_GRANT_SCAN_PLANS, MONITORING_REPORT_KINDS } from './subscription.js';

export const MONITORING_REPORT_ACCESS_DENIALS = [
  'void',
  'inactive',
  'wrong-period',
  'budget-spent',
] as const;
export type MonitoringGrantDenial = (typeof MONITORING_REPORT_ACCESS_DENIALS)[number];

/** The languages the monthly PDF is written in: `?language=` of the download. */
export const MONTHLY_REPORT_LANGUAGES = ['en', 'uk', 'ru'] as const;
export type MonthlyReportLanguage = (typeof MONTHLY_REPORT_LANGUAGES)[number];

/** The last 12 finished service months, newest first. */
export const MONTHLY_REPORTS_MAX_ITEMS = 12;

/**
 * Why a finished month has no PDF to download:
 * - `void`: the month's grant was voided (refund or dispute);
 * - `not-in-plan`: the month's frozen tier has no report (Monitor);
 * - `not-final`: the month is still being finalised; the PDF is offered from `finalAt`.
 */
export const MONTHLY_REPORT_UNAVAILABLE_REASONS = ['void', 'not-in-plan', 'not-final'] as const;
export type MonthlyReportUnavailableReason = (typeof MONTHLY_REPORT_UNAVAILABLE_REASONS)[number];

/**
 * The month's grant scan: `running` until its report is ready, then `finished` for a Completed
 * scan, `partial` for a Partial one and `failed` for a scan that Failed or was Cancelled (it could
 * not read the site, so it has no issue counts). `removed` when the month's scan was created and
 * its report has since been deleted (by the customer or by retention): the month's grant is kept,
 * its scan is not. `none` when the month has no scan to show, including a void month whose scan
 * was cancelled.
 */
export const GRANT_SCAN_REPORT_STATUSES = [
  'none',
  'running',
  'finished',
  'partial',
  'failed',
  'removed',
] as const;
export type GrantScanReportStatus = (typeof GRANT_SCAN_REPORT_STATUSES)[number];

/** `sm-2027-01-10`: the service month's start date. */
export const monthlyReportPeriodKeySchema = z.string().regex(/^sm-\d{4}-\d{2}-\d{2}$/);

const isoTimestamp = z.string().datetime();

export const grantScanReportViewSchema = z
  .strictObject({
    status: z.enum(GRANT_SCAN_REPORT_STATUSES),
    plan: z.enum(MONITORING_GRANT_SCAN_PLANS).nullable(),
    scanId: z.string().min(1).nullable(),
    /** `/scans/<scanId>`, the existing scan screen, for every tier; null when there is no scan or the month is void. */
    reportPath: z
      .string()
      .regex(/^\/scans\/[A-Za-z0-9_-]{1,64}$/)
      .nullable(),
    /**
     * Only a stop on the customer's money reads "monthly cost limit reached". A Partial with a
     * null reason never promises a retry (D-C71).
     */
    partialReason: z.literal('budget').nullable(),
    /** The reduced-limit label: "Subscription monthly scan: up to N assistant requests, 1 search each". */
    requestLimit: z.number().int().positive().nullable(),
  })
  .refine((scan) => scan.partialReason === null || scan.status === 'partial', {
    message: 'only a partial scan has a stop reason',
    path: ['partialReason'],
  })
  .refine((scan) => scan.reportPath === null || scan.reportPath === `/scans/${scan.scanId}`, {
    message: 'the report path is the scan screen of the scan',
    path: ['reportPath'],
  });
export type GrantScanReportView = z.infer<typeof grantScanReportViewSchema>;

export const monthlyReportListItemSchema = z
  .strictObject({
    periodKey: monthlyReportPeriodKeySchema,
    /** The service month's first instant. */
    from: isoTimestamp,
    /** Its last included instant: the next service month's start minus 1 ms. */
    to: isoTimestamp,
    /** When the month's report stops changing and its PDF is offered: `to` + 7 days (D-C70). */
    finalAt: isoTimestamp,
    available: z.boolean(),
    unavailableReason: z.enum(MONTHLY_REPORT_UNAVAILABLE_REASONS).nullable(),
    /** The PDF carries the account's brand: an Agency month with branding switched on. */
    branded: z.boolean(),
    grantScan: grantScanReportViewSchema.nullable(),
  })
  .refine((item) => item.available === (item.unavailableReason === null), {
    message: 'a month is available exactly when it has no unavailable reason',
    path: ['unavailableReason'],
  });
export type MonthlyReportListItem = z.infer<typeof monthlyReportListItemSchema>;

export const monthlyReportsResponseSchema = z.strictObject({
  site: z.strictObject({
    id: z.string().min(1),
    domain: z.string().min(1),
    /** Monitoring of the site is paused; left out for an active site. */
    paused: z.boolean().optional(),
  }),
  /** What the current tier includes; the upsell covers the PDF only. */
  report: z.enum(MONITORING_REPORT_KINDS),
  /** While no month has finished: when the first report will be final (the current month's `finalAt`). */
  firstReportDate: isoTimestamp.nullable(),
  /** The IANA zone the account reads its dates in; UTC when it has set none. */
  displayTimeZone: z.string().min(1),
  items: z.array(monthlyReportListItemSchema).max(MONTHLY_REPORTS_MAX_ITEMS),
});
export type MonthlyReportsResponse = z.infer<typeof monthlyReportsResponseSchema>;
