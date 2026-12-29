// Monthly reports of a monitored site: the list of finished service months and each month's PDF.
//
// Both routes need a session and are scoped to the account through `findOwnSite`: another
// account's site, a removed site and a month the site does not have all answer 404, exactly as a
// missing one does. For the owner's own month, 403 says why there is no PDF (REPORT_VOID,
// REPORT_NOT_IN_PLAN) and 409 says when there will be one (REPORT_NOT_FINAL). Reads work in any
// access state (D-C46). The PDF is rendered on demand and never stored.

import { Router, type Response } from 'express';
import { z } from 'zod';
import { MONTHLY_REPORT_LANGUAGES, type MonthlyReportsResponse } from '@fluxradar/contracts';

import { accountIdFrom, requireAuth } from '../../auth/middleware.ts';
import { RequestRateLimiter, accountAndIpRules } from '../../auth/rate-limit.ts';
import { loadReportBrand } from '../../branding/load.ts';
import { brandedFilename } from '../../export/pdf/branding.ts';
import { ApiError, conflict, forbidden, notFound } from '../../http/errors.ts';
import { sendOk } from '../../http/envelope.ts';
import { requiredParam } from '../../http/params.ts';
import { parseInput } from '../../http/validate.ts';
import type { MonitoringAreaDeps } from '../area-deps.ts';
import { findOwnSite } from '../questions/store.ts';
import { buildMonthlyReportData } from './monthly-report.ts';
import { MonthlyPdfTooLargeError, renderMonthlyPdf } from './monthly-pdf.ts';
import {
  currentReportKind,
  displayTimeZoneOf,
  isBrandingEnabled,
  isWhiteLabelMonth,
  listItemOf,
  unavailableReasonOf,
} from './report-access.ts';
import { findFinishedMonth, finishedServiceMonths, firstReportDate } from './report-months.ts';

const TEN_MINUTES_MS = 10 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

/** The list is a few indexed reads; this stops a script that polls. */
export const REPORT_LIST_LIMITS = { account: 600, ip: 1200, windowMs: TEN_MINUTES_MS } as const;
/** A PDF renders a month's dashboard and lays it out: the heavy bucket. */
export const REPORT_PDF_LIMITS = { account: 20, ip: 60, windowMs: ONE_HOUR_MS } as const;

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const fileSchema = z.string().regex(/^sm-\d{4}-\d{2}-\d{2}\.pdf$/);
const pdfQuerySchema = z.object({ language: z.enum(MONTHLY_REPORT_LANGUAGES).default('en') });

/** A filename a browser accepts, with the domain, the month and the language in it. */
function reportFilename(domain: string, periodKey: string, language: string): string {
  let host = domain;
  try {
    host = new URL(domain).host;
  } catch {
    // Not a URL: the stored value is sanitised below instead.
  }
  const cleaned = host.replaceAll(/[^A-Za-z0-9.-]/g, '-');
  return `fluxradar-${cleaned === '' ? 'site' : cleaned}-${periodKey}-${language}.pdf`;
}

function sendPdf(res: Response, bytes: Uint8Array, filename: string): void {
  res
    .status(200)
    .type('application/pdf')
    .setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    .setHeader('Content-Length', String(bytes.byteLength))
    .setHeader('Cache-Control', 'private, no-store')
    .send(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
}

export function monitoringReportsRouter(deps: MonitoringAreaDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const limiter = deps.requestRateLimiter ?? new RequestRateLimiter(() => deps.now().getTime());
  const operatorAiRequestLimit = deps.plan.env?.scanAiRequestLimit ?? null;

  function siteIdOf(raw: string | string[] | undefined): string {
    const parsed = idSchema.safeParse(requiredParam(raw, 'siteId'));
    if (!parsed.success) throw notFound('monitored site not found');
    return parsed.data;
  }

  router.get('/monitoring/sites/:siteId/reports', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules(
        'monitoring-reports-list',
        accountId,
        req.ip ?? 'unknown',
        REPORT_LIST_LIMITS,
      ),
    );
    const site = await findOwnSite(deps.prisma, accountId, siteIdOf(req.params.siteId));
    const now = deps.now();
    const months = await finishedServiceMonths(deps.prisma, site, now);
    const brandingEnabled = await isBrandingEnabled(deps.prisma, accountId);
    const items = [];
    for (const month of months) {
      items.push(
        await listItemOf(deps.prisma, month, { now, brandingEnabled, operatorAiRequestLimit }),
      );
    }
    const first = items.length === 0 ? await firstReportDate(deps.prisma, site, now) : null;
    const body: MonthlyReportsResponse = {
      site: {
        id: site.id,
        domain: site.domain,
        ...(site.status === 'paused' ? { paused: true } : {}),
      },
      report: await currentReportKind(deps.prisma, accountId),
      firstReportDate: first === null ? null : first.toISOString(),
      displayTimeZone: await displayTimeZoneOf(deps.prisma, accountId),
      items,
    };
    sendOk(res, body);
  });

  router.get('/monitoring/sites/:siteId/reports/:file', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    limiter.assertAllowedAll(
      accountAndIpRules(
        'monitoring-reports-pdf',
        accountId,
        req.ip ?? 'unknown',
        REPORT_PDF_LIMITS,
      ),
    );
    const site = await findOwnSite(deps.prisma, accountId, siteIdOf(req.params.siteId));
    const file = fileSchema.safeParse(requiredParam(req.params.file, 'file'));
    if (!file.success) throw notFound('report not found');
    const periodKey = file.data.slice(0, -'.pdf'.length);
    const { language } = parseInput(pdfQuerySchema, req.query);
    const now = deps.now();
    const month = await findFinishedMonth(deps.prisma, site, periodKey, now);
    if (month === null) throw notFound('report not found');
    switch (unavailableReasonOf(month, now)) {
      case 'void':
        throw forbidden('REPORT_VOID', 'this month was refunded, so it has no report');
      case 'not-in-plan':
        throw forbidden('REPORT_NOT_IN_PLAN', 'monthly PDF reports are part of Pro and Agency');
      case 'not-final':
        throw conflict(
          'REPORT_NOT_FINAL',
          `this month's report is being finalised; it is final on ${month.finalAt.toISOString()}`,
        );
      case null:
        break;
    }
    const data = await buildMonthlyReportData(
      { prisma: deps.prisma, now: deps.now, graceDays: deps.graceDays, operatorAiRequestLimit },
      site,
      month,
    );
    const brand = isWhiteLabelMonth(month) ? await loadReportBrand(deps.prisma, accountId) : null;
    let bytes: Uint8Array;
    try {
      bytes = await renderMonthlyPdf(data, brand, language);
    } catch (error) {
      if (!(error instanceof MonthlyPdfTooLargeError)) throw error;
      throw new ApiError(
        413,
        'REPORT_TOO_LARGE',
        "this month's report is larger than a PDF may be",
      );
    }
    const filename = reportFilename(site.domain, month.periodKey, language);
    sendPdf(res, bytes, brand === null ? filename : brandedFilename(filename));
  });

  return router;
}
