// Reads what one account's digest of one ISO week says, and prepares the email from it.
//
// Reads only: the dashboard service answers "as of the end of the week" (so a digest that is
// re-rendered by a retry says what the first one said), the rolling tallies come from the
// settled results of the same weeks, and the alerts are the account's open ones.

import type { PrismaClient } from '@prisma/client';
import type { MonitoringEngine } from '@fluxradar/contracts';

import { renderMonitoringDigestEmail } from '../../email/monitoring-digest-email.ts';
import type { ActionSummary } from '../actions/top-actions.ts';
import { FINISHED_RUN_STATUSES } from '../dashboard/run-window.ts';
import { createDashboardService } from '../dashboard/service.ts';
import { ROLLING_WEEKS, rollingWeekKeys } from '../metrics/visibility-metrics.ts';
import { DAY_MS, isoWeekStart } from '../scheduler/periods.ts';
import { readAlertPayload } from './alert-payload.ts';
import {
  buildDigestContent,
  type DigestAlertSource,
  type DigestSiteSource,
  type DigestSource,
  type RollingQuestionTally,
} from './digest-content.ts';
import type { OutboxRow } from './email-outbox.ts';
import {
  settingsPageUrl,
  sitePageUrl,
  unsubscribeApiUrl,
  unsubscribePageUrl,
} from './notification-links.ts';
import { skip, type PreparedEmail } from './prepared-email.ts';
import { ensureNotificationSettings, type NotificationSettings } from './settings.ts';

const WEEK_KEY = /^(\d{4})-W(\d{2})$/;
const WEEK_MS = 7 * DAY_MS;
const HEADLINE_ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'perplexity'];
const OPEN_ALERTS_READ = 200;

export interface DigestDeps {
  readonly prisma: PrismaClient;
  readonly graceDays: number;
  readonly frontendOrigin: string;
}

/** The bounds of an ISO week key; null for anything that is not one. */
export function digestWeekBounds(week: string): { start: Date; end: Date } | null {
  const match = WEEK_KEY.exec(week);
  if (match === null) return null;
  const start = isoWeekStart({ year: Number(match[1]), week: Number(match[2]) });
  return { start, end: new Date(start.getTime() + WEEK_MS) };
}

async function rollingTallies(
  prisma: PrismaClient,
  siteId: string,
  week: string,
  questionIds: readonly string[],
): Promise<RollingQuestionTally[]> {
  if (questionIds.length === 0) return [];
  const results = await prisma.visibilityResult.findMany({
    where: {
      monitoredSiteId: siteId,
      questionId: { in: [...questionIds] },
      cadence: 'weekly',
      engine: { in: [...HEADLINE_ENGINES] },
      periodKey: { in: rollingWeekKeys(week, ROLLING_WEEKS) },
      mentioned: { not: null },
      confirmation: { not: 'no-answer' },
      run: { status: { in: [...FINISHED_RUN_STATUSES] } },
    },
    select: { questionId: true, mentioned: true },
  });
  const tallies = new Map<string, { mentioned: number; answered: number }>();
  for (const result of results) {
    const tally = tallies.get(result.questionId) ?? { mentioned: 0, answered: 0 };
    tally.answered += 1;
    if (result.mentioned === true) tally.mentioned += 1;
    tallies.set(result.questionId, tally);
  }
  return [...tallies].map(([questionId, tally]) => ({ questionId, ...tally }));
}

/** Whether a site has a finished weekly run in the week: the digest's "there is something to say". */
async function hasFinishedWeeklyRun(
  prisma: PrismaClient,
  siteIds: readonly string[],
  week: string,
): Promise<boolean> {
  const run = await prisma.visibilityRun.findFirst({
    where: {
      monitoredSiteId: { in: [...siteIds] },
      cadence: 'weekly',
      periodKey: week,
      status: { in: [...FINISHED_RUN_STATUSES] },
    },
    select: { id: true },
  });
  return run !== null;
}

/** Alerts open now that had been opened by the end of the week: a retry never reports a later one. */
function openAlertsOf(prisma: PrismaClient, accountId: string, weekEnd: Date | null) {
  return prisma.alert.findMany({
    where: {
      accountId,
      resolvedAt: null,
      monitoredSiteId: { not: null },
      ...(weekEnd === null ? {} : { createdAt: { lt: weekEnd } }),
    },
    orderBy: { createdAt: 'desc' },
    take: OPEN_ALERTS_READ,
  });
}

export interface DigestSourceInput {
  readonly accountId: string;
  readonly week: string;
  readonly settings: NotificationSettings;
  readonly actions: readonly ActionSummary[];
}

interface DigestBasis {
  readonly siteIds: readonly string[];
  readonly openAlerts: Awaited<ReturnType<typeof openAlertsOf>>;
  /** At least one active site, and a finished weekly run in the week or an open alert. */
  readonly hasData: boolean;
}

async function readDigestBasis(
  prisma: PrismaClient,
  accountId: string,
  week: string,
): Promise<DigestBasis> {
  const sites = await prisma.monitoredSite.findMany({
    where: { accountId, status: 'active' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  const siteIds = sites.map((site) => site.id);
  if (siteIds.length === 0) return { siteIds, openAlerts: [], hasData: false };
  const openAlerts = await openAlertsOf(prisma, accountId, digestWeekBounds(week)?.end ?? null);
  const ran = await hasFinishedWeeklyRun(prisma, siteIds, week);
  return { siteIds, openAlerts, hasData: ran || openAlerts.length > 0 };
}

/** The cheap half of "is there anything to say": no dashboard is read. */
export async function digestHasData(
  prisma: PrismaClient,
  accountId: string,
  week: string,
): Promise<boolean> {
  return (await readDigestBasis(prisma, accountId, week)).hasData;
}

/**
 * Everything the digest of `week` is built from, or null when there is nothing to say: no active
 * site, or no finished weekly run in the week and no open alert.
 */
export async function loadDigestSource(
  deps: DigestDeps,
  input: DigestSourceInput,
): Promise<DigestSource | null> {
  const bounds = digestWeekBounds(input.week);
  if (bounds === null) return null;
  const { siteIds, openAlerts, hasData } = await readDigestBasis(
    deps.prisma,
    input.accountId,
    input.week,
  );
  if (!hasData) return null;

  // The last millisecond of the week, so the dashboard reads the week that ended, not the next.
  const readAt = new Date(bounds.end.getTime() - 1);
  const dashboards = createDashboardService({
    prisma: deps.prisma,
    now: () => readAt,
    graceDays: deps.graceDays,
  });
  const siteSources: DigestSiteSource[] = [];
  for (const siteId of siteIds) {
    const dashboard = await dashboards.siteDashboard(input.accountId, siteId);
    const activeQuestions = dashboard.questions
      .filter((question) => question.status === 'active')
      .map((question) => question.questionId);
    const alerts: DigestAlertSource[] = openAlerts
      .filter((alert) => alert.monitoredSiteId === siteId)
      .map((alert) => {
        const payload = readAlertPayload(alert.payloadJson);
        return {
          kind: alert.kind,
          metric: payload.metric,
          returned: payload.returned,
          openedAt: alert.createdAt,
          heldBack: !payload.notify,
        };
      });
    siteSources.push({
      dashboard,
      tallies: await rollingTallies(deps.prisma, siteId, input.week, activeQuestions),
      alerts,
    });
  }
  return {
    language: input.settings.notificationLanguage,
    timeZone: input.settings.timezone,
    week: input.week,
    weekStart: bounds.start,
    weekEnd: bounds.end,
    frontendOrigin: deps.frontendOrigin,
    sites: siteSources,
    actions: input.actions,
  };
}

/** The digest email of the row's week; used by the first send and by every retry. */
export async function prepareDigestEmail(
  deps: DigestDeps,
  outbox: OutboxRow,
  readActions: (accountId: string) => Promise<readonly ActionSummary[]>,
): Promise<PreparedEmail> {
  const account = await deps.prisma.account.findUnique({
    where: { id: outbox.accountId },
    select: { email: true },
  });
  if (account === null) return skip('account-missing');
  const settings = await ensureNotificationSettings(deps.prisma, outbox.accountId);
  if (!settings.digestEnabled) return skip('digest-disabled');
  const source = await loadDigestSource(deps, {
    accountId: outbox.accountId,
    week: outbox.detail,
    settings,
    actions: await readActions(outbox.accountId),
  });
  if (source === null) return skip('no-data');
  const firstSite = source.sites[0];
  const { frontendOrigin } = deps;
  const rendered = renderMonitoringDigestEmail({
    language: source.language,
    timeZone: source.timeZone,
    content: buildDigestContent(source),
    links: {
      siteUrl:
        firstSite === undefined
          ? settingsPageUrl(frontendOrigin)
          : sitePageUrl(frontendOrigin, firstSite.dashboard.site.id),
      settingsUrl: settingsPageUrl(frontendOrigin),
      unsubscribePageUrl: unsubscribePageUrl(frontendOrigin, settings.unsubscribeToken, 'digest'),
      unsubscribeApiUrl: unsubscribeApiUrl(frontendOrigin, settings.unsubscribeToken, 'digest'),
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
