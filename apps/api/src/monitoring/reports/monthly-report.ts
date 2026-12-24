// The data of one site's monthly report for one finished service month (D-C64, D-C65).
//
// The numbers come from the dashboard service with its clock at the month's last included instant,
// over a read-only view of the database as it stood then (as-of-db.ts), so the report is the
// dashboard the customer would have seen at the month's end: later weeks, a later tier, a later
// pause, a later consent change and an edited question change nothing. Actions are rebuilt from
// their history as of the month's end and are never refreshed for a past month (Interface C).
//
// What is kept is only what the PDF may print (D-C13, D-C63): aggregates, entity names with their
// counts, cited domains and cited directory pages, the customer's own question texts, the grant
// scan's facts and rule ids. Never answer text, an evidence excerpt, a question's per-engine
// detail, or the account's current usage and limits; the dashboard's `questions` and `usage` are
// dropped here, before the renderer could see them.

import type { PrismaClient } from '@prisma/client';
import type {
  EngineAvailability,
  MonitoringEngine,
  SearchMode,
  SiteDashboardResponse,
  WeekRange,
} from '@fluxradar/contracts';

import { actionsForReport, type ActionSummary } from '../actions/top-actions.ts';
import { createDashboardService } from '../dashboard/service.ts';
import { FINISHED_RUN_STATUSES } from '../dashboard/run-window.ts';
import { isoWeekStart } from '../scheduler/periods.ts';
import { asOfMonthReader } from './as-of-db.ts';
import {
  CITED_DOMAINS_MAX,
  COMPETITORS_MAX,
  LONG_TEXT_MAX,
  QUESTIONS_MAX,
  cleanText,
  printableUrls,
} from './content-limits.ts';
import {
  grantScanFacts,
  grantScanIssueRules,
  type GrantScanFacts,
  type GrantScanIssueRules,
} from './grant-summary.ts';
import type { ReportMonth } from './report-months.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ReportShare {
  readonly share: number | null;
  readonly mentioned: number;
  readonly answered: number;
}

export interface ReportEngineRow extends ReportShare {
  readonly engine: MonitoringEngine;
  readonly searchMode: SearchMode;
  readonly availability: EngineAvailability;
  readonly window: WeekRange | null;
}

export interface ReportMonthlyObservation extends ReportShare {
  readonly engine: MonitoringEngine;
  readonly searchMode: SearchMode;
}

export interface ReportWeeklyPoint {
  readonly periodKey: string;
  readonly share: number | null;
  readonly answered: number;
}

export interface ReportGrantScan extends GrantScanFacts {
  readonly isVoid: boolean;
  /** Counts and rule ids of a scan whose report is ready; null otherwise. */
  readonly issues: GrantScanIssueRules | null;
}

export interface MonthlyReportData {
  readonly site: { readonly id: string; readonly domain: string };
  readonly month: {
    readonly periodKey: string;
    readonly start: Date;
    /** The last included instant. */
    readonly end: Date;
    readonly finalAt: Date;
  };
  /** "4 ISO weeks ending <date>", ChatGPT + Perplexity, with the month's weekly trend points. */
  readonly headline: ReportShare & {
    readonly window: WeekRange | null;
    /** The window's last Sunday, or the month's last day when the month ends first. */
    readonly endingOn: Date | null;
    readonly weeklyPoints: readonly ReportWeeklyPoint[];
  };
  readonly engines: readonly ReportEngineRow[];
  /** The month's single observations (rotation, Claude). */
  readonly monthly: readonly ReportMonthlyObservation[];
  readonly competitors: readonly { readonly name: string; readonly answers: number }[];
  readonly citedDomains: readonly {
    readonly domain: string;
    readonly answers: number;
    readonly citations: number;
  }[];
  readonly citedUrls: readonly string[];
  readonly sourcesWindow: WeekRange | null;
  readonly questions: { readonly texts: readonly string[]; readonly total: number };
  readonly grantScan: ReportGrantScan | null;
  readonly actions: {
    readonly open: readonly ActionSummary[];
    readonly done: readonly ActionSummary[];
    readonly resolved: readonly ActionSummary[];
  };
}

export interface MonthlyReportDeps {
  readonly prisma: PrismaClient;
  /** The real clock: actions read their history up to it, and refresh nothing for a past month. */
  readonly now: () => Date;
  readonly graceDays: number;
  /** The operator's ceiling on a grant scan's requests (MONITORING_SCAN_AI_REQUEST_LIMIT). */
  readonly operatorAiRequestLimit: number | null;
}

function weekStartOf(weekKey: string): Date | null {
  const match = /^(\d{4})-W(\d{2})$/.exec(weekKey);
  return match === null ? null : isoWeekStart({ year: Number(match[1]), week: Number(match[2]) });
}

/** The ISO weeks that overlap the month, from the dashboard's headline trend. */
function weeklyPointsOf(
  dashboard: SiteDashboardResponse,
  month: Pick<ReportMonth, 'start' | 'end'>,
): ReportWeeklyPoint[] {
  const points = dashboard.trend.find((series) => series.engine === 'headline')?.points ?? [];
  return points.flatMap((point) => {
    const start = weekStartOf(point.periodKey);
    if (start === null) return [];
    const overlaps =
      start.getTime() <= month.end.getTime() &&
      start.getTime() + 7 * DAY_MS > month.start.getTime();
    return overlaps
      ? [{ periodKey: point.periodKey, share: point.share, answered: point.answered }]
      : [];
  });
}

/**
 * The day the headline window ends: its last ISO week's Sunday, or the month's last day when the
 * month ends inside that week (nothing after the month's end is counted).
 */
function windowEndingOn(window: WeekRange | null, month: Pick<ReportMonth, 'end'>): Date | null {
  const lastWeek = window === null ? null : weekStartOf(window.toWeek);
  if (lastWeek === null) return null;
  return new Date(Math.min(lastWeek.getTime() + 6 * DAY_MS, month.end.getTime()));
}

function headlineOf(dashboard: SiteDashboardResponse, month: ReportMonth) {
  const { share, mentioned, answered, window } = dashboard.headline;
  return {
    share,
    mentioned,
    answered,
    window,
    endingOn: windowEndingOn(window, month),
    weeklyPoints: weeklyPointsOf(dashboard, month),
  };
}

/** Only what the PDF may print; `questions`, `usage` and the runs table stay behind. */
function fromDashboard(dashboard: SiteDashboardResponse, month: ReportMonth) {
  return {
    headline: headlineOf(dashboard, month),
    engines: dashboard.engines.flatMap((view) =>
      view.engine === 'headline'
        ? []
        : [
            {
              engine: view.engine,
              searchMode: view.searchMode,
              availability: view.availability,
              share: view.share,
              mentioned: view.mentioned,
              answered: view.answered,
              window: view.window,
            },
          ],
    ),
    monthly: dashboard.monthly
      .filter((observation) => observation.serviceMonth === month.periodKey)
      .map(({ engine, searchMode, share, mentioned, answered }) => ({
        engine,
        searchMode,
        share,
        mentioned,
        answered,
      })),
    competitors: dashboard.shareOfVoice.recommendedInstead
      .slice(0, COMPETITORS_MAX)
      .map((competitor) => ({ name: cleanText(competitor.name), answers: competitor.answers })),
    citedDomains: dashboard.sources.slice(0, CITED_DOMAINS_MAX).map((source) => ({
      domain: cleanText(source.domain),
      answers: source.answers,
      citations: source.citations,
    })),
    citedUrls: printableUrls(
      dashboard.localDirectories.flatMap((directory) =>
        directory.evidenceUrl === null ? [] : [directory.evidenceUrl],
      ),
    ),
    sourcesWindow: dashboard.shareOfVoice.window,
  };
}

/** The customer's question texts asked in the month (finished runs only); texts never change. */
async function monthQuestions(
  prisma: PrismaClient,
  site: { readonly id: string; readonly accountId: string },
  month: ReportMonth,
): Promise<{ texts: string[]; total: number }> {
  const asked = await prisma.visibilityResult.findMany({
    where: {
      monitoredSiteId: site.id,
      run: {
        accountId: site.accountId,
        status: { in: [...FINISHED_RUN_STATUSES] },
        scheduledFor: { gte: month.start, lte: month.end },
      },
    },
    distinct: ['questionId'],
    select: { questionId: true },
  });
  const questions = await prisma.monitoredQuestion.findMany({
    where: { id: { in: asked.map((row) => row.questionId) }, accountId: site.accountId },
    orderBy: [{ text: 'asc' }, { id: 'asc' }],
    select: { text: true },
  });
  return {
    texts: questions
      .slice(0, QUESTIONS_MAX)
      .map((question) => cleanText(question.text, LONG_TEXT_MAX)),
    total: questions.length,
  };
}

async function reportGrantScan(
  deps: MonthlyReportDeps,
  month: ReportMonth,
): Promise<ReportGrantScan | null> {
  if (month.grant === null) return null;
  const facts = await grantScanFacts(deps.prisma, month.grant, deps.operatorAiRequestLimit);
  const isReady = facts.status === 'finished' || facts.status === 'partial';
  return {
    ...facts,
    isVoid: month.grant.status === 'void',
    issues:
      isReady && facts.scanId !== null
        ? await grantScanIssueRules(deps.prisma, facts.scanId)
        : null,
  };
}

/** Everything the monthly PDF of `month` prints, as of the month's end. */
export async function buildMonthlyReportData(
  deps: MonthlyReportDeps,
  site: { readonly id: string; readonly accountId: string; readonly domain: string },
  month: ReportMonth,
): Promise<MonthlyReportData> {
  const dashboard = await createDashboardService({
    prisma: asOfMonthReader(deps.prisma, month),
    now: () => month.end,
    graceDays: deps.graceDays,
  }).siteDashboard(site.accountId, site.id);
  const [questions, grantScan, actions] = await Promise.all([
    monthQuestions(deps.prisma, site, month),
    reportGrantScan(deps, month),
    actionsForReport({ prisma: deps.prisma, now: deps.now, graceDays: deps.graceDays }, site.id, {
      start: month.start,
      end: month.end,
    }),
  ]);
  return {
    site: { id: site.id, domain: site.domain },
    month: {
      periodKey: month.periodKey,
      start: month.start,
      end: month.end,
      finalAt: month.finalAt,
    },
    ...fromDashboard(dashboard, month),
    questions,
    grantScan,
    actions,
  };
}
