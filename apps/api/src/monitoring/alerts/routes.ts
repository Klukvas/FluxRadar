// The customer side of alerts and notification settings. Every route needs a session and
// is scoped to the caller's account; a site of another account answers 404 as a missing one does.

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import {
  alertsListQuerySchema,
  notificationSettingsUpdateSchema,
  type AlertSeverity,
  type AlertsListResponse,
  type AlertView,
} from '@fluxradar/contracts';

import { accountIdFrom, requireAuth } from '../../auth/middleware.ts';
import { RequestRateLimiter, accountAndIpRules } from '../../auth/rate-limit.ts';
import { sendOk } from '../../http/envelope.ts';
import { parseInput } from '../../http/validate.ts';
import type { MonitoringAreaDeps } from '../area-deps.ts';
import { findOwnSite } from '../questions/store.ts';
import { readAlertPayload } from './alert-payload.ts';
import { readNotificationSettingsView, updateNotificationSettings } from './settings.ts';

const TEN_MINUTES_MS = 10 * 60 * 1000;
export const NOTIFICATION_READ_LIMITS = {
  account: 600,
  ip: 1200,
  windowMs: TEN_MINUTES_MS,
} as const;
export const NOTIFICATION_WRITE_LIMITS = { account: 30, ip: 90, windowMs: TEN_MINUTES_MS } as const;
export const ALERTS_LISTED = 50;

const SEVERITIES: readonly string[] = ['critical', 'warning', 'info'];

type AlertRow = Awaited<ReturnType<PrismaClient['alert']['findMany']>>[number];

function toAlertView(row: AlertRow, domainOfSite: ReadonlyMap<string, string>): AlertView {
  const payload = readAlertPayload(row.payloadJson);
  return {
    id: row.id,
    siteId: row.monitoredSiteId ?? '',
    domain: payload.domain || (row.monitoredSiteId && domainOfSite.get(row.monitoredSiteId)) || '',
    kind: row.kind,
    severity: (SEVERITIES.includes(row.severity) ? row.severity : 'info') as AlertSeverity,
    metric: payload.metric,
    returned: payload.returned,
    openedAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt === null ? null : row.resolvedAt.toISOString(),
    retired: payload.retired,
  };
}

/** Open alerts first (newest first), then resolved ones, at most 50 in all. */
async function listAlerts(
  prisma: PrismaClient,
  accountId: string,
  siteId: string | null,
): Promise<AlertsListResponse> {
  const where = { accountId, monitoredSiteId: siteId ?? { not: null } };
  const open = await prisma.alert.findMany({
    where: { ...where, resolvedAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: ALERTS_LISTED,
  });
  const resolved =
    open.length >= ALERTS_LISTED
      ? []
      : await prisma.alert.findMany({
          where: { ...where, resolvedAt: { not: null } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: ALERTS_LISTED - open.length,
        });
  const rows = [...open, ...resolved];
  const siteIds = [
    ...new Set(rows.flatMap((row) => (row.monitoredSiteId ? [row.monitoredSiteId] : []))),
  ];
  const sites = await prisma.monitoredSite.findMany({
    where: { id: { in: siteIds }, accountId },
    select: { id: true, domain: true },
  });
  const domainOfSite = new Map(sites.map((site) => [site.id, site.domain]));
  const settings = await prisma.monitoringSettings.findUnique({
    where: { accountId },
    select: { timezone: true },
  });
  return {
    items: rows.map((row) => toAlertView(row, domainOfSite)),
    displayTimeZone: settings?.timezone ?? 'UTC',
  };
}

export function monitoringAlertsRouter(deps: MonitoringAreaDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const limiter = deps.requestRateLimiter ?? new RequestRateLimiter(() => deps.now().getTime());
  const telegramConfigured = deps.plan.env?.telegram != null;

  function assertAllowed(
    action: string,
    limits: { account: number; ip: number; windowMs: number },
    accountId: string,
    ip: string | undefined,
  ): void {
    limiter.assertAllowedAll(accountAndIpRules(action, accountId, ip ?? 'unknown', limits));
  }

  router.get('/monitoring/alerts', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    assertAllowed('monitoring-alerts-read', NOTIFICATION_READ_LIMITS, accountId, req.ip);
    const query = parseInput(alertsListQuerySchema, req.query);
    const site =
      query.siteId === undefined ? null : await findOwnSite(deps.prisma, accountId, query.siteId);
    sendOk(res, await listAlerts(deps.prisma, accountId, site?.id ?? null));
  });

  router.get('/monitoring/notifications', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    assertAllowed('monitoring-notifications-read', NOTIFICATION_READ_LIMITS, accountId, req.ip);
    sendOk(res, await readNotificationSettingsView(deps.prisma, accountId, telegramConfigured));
  });

  router.put('/monitoring/notifications', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    assertAllowed('monitoring-notifications-write', NOTIFICATION_WRITE_LIMITS, accountId, req.ip);
    const update = parseInput(notificationSettingsUpdateSchema, req.body);
    await updateNotificationSettings(deps.prisma, accountId, update);
    sendOk(res, await readNotificationSettingsView(deps.prisma, accountId, telegramConfigured));
  });

  return router;
}
