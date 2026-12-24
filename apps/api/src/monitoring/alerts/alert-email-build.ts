// Builds the alert email of one health run from the `Alert` rows, every time it is sent. Nothing
// rendered is stored, so a retry that comes hours later says what the first attempt would have, in
// the language and zone the customer has now.

import type { Alert, PrismaClient } from '@prisma/client';

import { renderMonitoringAlertEmail } from '../../email/monitoring-alert-email.ts';
import { readAlertPayload } from './alert-payload.ts';
import { alertEventKey, type OutboxRow } from './email-outbox.ts';
import {
  settingsPageUrl,
  sitePageUrl,
  unsubscribeApiUrl,
  unsubscribePageUrl,
} from './notification-links.ts';
import { skip, type PreparedEmail } from './prepared-email.ts';
import { ensureNotificationSettings } from './settings.ts';

export interface AlertEmailDeps {
  readonly prisma: PrismaClient;
  readonly frontendOrigin: string;
}

/** How far before the run's start an alert may be stamped; the payload's run id still decides. */
const CLOCK_SKEW_MARGIN_MS = 24 * 60 * 60 * 1000;

/**
 * The alerts that name a health run in their payload, with their parsed payload.
 *
 * `payloadJson` is free text, so the database cannot match on the run id. It narrows by what is
 * indexed instead: the run's site, and the alerts created since the run started (an alert is
 * written inside the run, so none is older, give or take a day of clock skew between the writer and
 * the run's own timestamp). The payload's own run id then decides. A run that is
 * not stored has no alerts to name.
 */
export async function alertsOfRun(
  prisma: PrismaClient,
  healthRunId: string,
): Promise<{ row: Alert; payload: ReturnType<typeof readAlertPayload> }[]> {
  const run = await prisma.healthRun.findUnique({
    where: { id: healthRunId },
    select: { monitoredSiteId: true, startedAt: true, createdAt: true },
  });
  if (run === null) return [];
  const rows = await prisma.alert.findMany({
    where: {
      monitoredSiteId: run.monitoredSiteId,
      createdAt: {
        gte: new Date((run.startedAt ?? run.createdAt).getTime() - CLOCK_SKEW_MARGIN_MS),
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows
    .map((row) => ({ row, payload: readAlertPayload(row.payloadJson) }))
    .filter(({ payload }) => payload.healthRunId === healthRunId);
}

function healthRunIdOf(row: OutboxRow): string {
  return row.detail !== '' ? row.detail : row.eventKey.slice(alertEventKey('').length);
}

export async function prepareAlertEmail(
  deps: AlertEmailDeps,
  outbox: OutboxRow,
): Promise<PreparedEmail> {
  const runAlerts = (await alertsOfRun(deps.prisma, healthRunIdOf(outbox))).filter(
    ({ row, payload }) => row.accountId === outbox.accountId && payload.notify,
  );
  const first = runAlerts[0];
  if (first === undefined) return skip('no-alerts');
  // One run belongs to one site; anything else that names the run is not part of this email.
  const siteId = first.row.monitoredSiteId;
  const alerts = runAlerts.filter(({ row }) => row.monitoredSiteId === siteId);

  const account = await deps.prisma.account.findUnique({
    where: { id: outbox.accountId },
    select: { email: true },
  });
  if (account === null) return skip('account-missing');
  const settings = await ensureNotificationSettings(deps.prisma, outbox.accountId);
  if (!settings.emailAlertsEnabled) return skip('email-alerts-disabled');

  const site =
    siteId === null
      ? null
      : await deps.prisma.monitoredSite.findUnique({
          where: { id: siteId },
          select: { domain: true },
        });
  const domain = first.payload.domain || site?.domain || '';
  const { frontendOrigin } = deps;
  const rendered = renderMonitoringAlertEmail({
    language: settings.notificationLanguage,
    domain,
    openedAt: first.row.createdAt,
    timeZone: settings.timezone,
    alerts: alerts.map(({ payload, row }) => ({
      kind: row.kind,
      metric: payload.metric,
      returned: payload.returned,
    })),
    links: {
      siteUrl:
        siteId === null ? settingsPageUrl(frontendOrigin) : sitePageUrl(frontendOrigin, siteId),
      settingsUrl: settingsPageUrl(frontendOrigin),
      unsubscribePageUrl: unsubscribePageUrl(frontendOrigin, settings.unsubscribeToken, 'alerts'),
      unsubscribeApiUrl: unsubscribeApiUrl(frontendOrigin, settings.unsubscribeToken, 'alerts'),
    },
  });
  return {
    outcome: 'ready',
    message: {
      to: account.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      headers: rendered.headers,
    },
  };
}
