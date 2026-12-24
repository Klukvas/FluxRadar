// Loads what the action list is derived from: open health findings, the newest grant scan's
// issues, the directories the answers cite, the priority questions and how the brand fared for
// each in the rolling window. Reads only; it never writes and never reads the clock.
//
// Health facts come through the pinned reads in `health/summary.ts` (Interface A), directory facts
// through the dashboard service (so the numbers match what the customer sees there), and
// grant-scan facts from the scan's own tables (Interface B). Nothing here selects an engine-written
// column of an issue, an answer's text or a competitor's name.

import { Prisma, type PrismaClient } from '@prisma/client';
import type { MonitoringEngine, SourceDomainView } from '@fluxradar/contracts';

import { createDashboardService } from '../dashboard/service.ts';
import { FINISHED_RUN_STATUSES } from '../dashboard/run-window.ts';
import { readFindingDetail } from '../health/finding-kinds.ts';
import {
  FINISHED_HEALTH_STATUSES,
  READABLE_HEALTH_STATUSES,
  latestHealthRun,
  openHealthFindings,
  readHealthSummary,
  subjectRechecked,
  type HealthRunStatus,
} from '../health/summary.ts';
import {
  HEADLINE_ENGINES,
  ROLLING_WEEKS,
  WEEKLY_ENGINES,
  rollingWeekKeys,
} from '../metrics/visibility-metrics.ts';
import { isoWeekKey } from '../scheduler/periods.ts';
import { SOURCES_LIMIT } from '../sources/sources.ts';
import { isReportSnapshotReady } from '../../scans/report-readiness.ts';
import type {
  ActionSources,
  GrantScanIssues,
  SourceDirectory,
  SourceFinding,
  SourceQuestion,
} from './derive.ts';
import type { ImpactObservation } from './impact.ts';
import type { ActionReadDeps } from './top-actions.ts';

export type Db = PrismaClient | Prisma.TransactionClient;

export type SourceDeps = ActionReadDeps;

/** Weeks of weekly results read: the rolling window, and more for "after" of an older done item. */
export const IMPACT_WEEKS_READ = 10;
const SCAN_ISSUES_SHOWN = 10;
const GRANT_SCANS_LOOKED_AT = 6;
const RECENT_HEALTH_RUNS_READ = 20;
const EXCLUDED_ISSUE_STATUSES = ['Resolved', 'Ignored', 'False Positive'] as const;
const EXCLUDED_ANSWER_STATUSES: ReadonlySet<string> = new Set([
  'failed',
  'refused',
  'budget-skipped',
]);

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

async function runFinishTimes(
  db: Db,
  runIds: readonly string[],
): Promise<ReadonlyMap<string, Date>> {
  if (runIds.length === 0) return new Map();
  const runs = await db.healthRun.findMany({
    where: { id: { in: [...runIds] } },
    select: { id: true, finishedAt: true },
  });
  return new Map(
    runs.flatMap((run) => (run.finishedAt === null ? [] : [[run.id, run.finishedAt] as const])),
  );
}

export async function loadOpenFindings(
  db: Db,
  siteId: string,
  asOf: Date,
): Promise<readonly SourceFinding[]> {
  const open = await openHealthFindings(db, siteId, asOf);
  const finished = await runFinishTimes(db, [...new Set(open.map((finding) => finding.lastRunId))]);
  return open.map((finding) => ({
    fingerprint: finding.fingerprint,
    kind: finding.kind,
    severity: finding.severity,
    detail: finding.detail,
    firstSeenAt: finding.firstSeenAt,
    lastSeenAt: finished.get(finding.lastRunId) ?? finding.firstSeenAt,
    lastRunId: finding.lastRunId,
  }));
}

/** When recent readable runs reported a change of the key-page set. */
async function loadKeyPageChanges(db: Db, siteId: string, asOf: Date): Promise<readonly Date[]> {
  const runs = await db.healthRun.findMany({
    where: {
      monitoredSiteId: siteId,
      status: { in: [...READABLE_HEALTH_STATUSES] },
      finishedAt: { lte: asOf },
    },
    orderBy: { finishedAt: 'desc' },
    take: RECENT_HEALTH_RUNS_READ,
    select: { summaryJson: true, finishedAt: true },
  });
  return runs.flatMap((run) =>
    run.finishedAt !== null && readHealthSummary(run.summaryJson)?.keyPagesChanged != null
      ? [run.finishedAt]
      : [],
  );
}

export interface ProvingCheck {
  readonly runId: string;
  readonly finishedAt: Date;
}

/**
 * For findings that are no longer open: the first finished run after the one that last had them
 * in which their subject was checked again (P2). That run's finishedAt is the resolution time.
 * A finding with no such run is left out, so the caller leaves its item as it is.
 */
export async function loadProvingChecks(
  db: Db,
  siteId: string,
  fingerprints: readonly string[],
  asOf: Date,
): Promise<ReadonlyMap<string, ProvingCheck>> {
  if (fingerprints.length === 0) return new Map();
  const findings = await db.healthFinding.findMany({
    where: { monitoredSiteId: siteId, fingerprint: { in: [...fingerprints] } },
    include: { healthRun: { select: { finishedAt: true } } },
  });
  const lastSeen = new Map<string, { detailJson: string; at: Date }>();
  for (const finding of findings) {
    const at = finding.healthRun.finishedAt;
    const held = lastSeen.get(finding.fingerprint);
    if (at !== null && (held === undefined || at > held.at)) {
      lastSeen.set(finding.fingerprint, { detailJson: finding.detailJson, at });
    }
  }
  if (lastSeen.size === 0) return new Map();
  const earliest = new Date(Math.min(...[...lastSeen.values()].map((seen) => seen.at.getTime())));
  const runs = await db.healthRun.findMany({
    where: {
      monitoredSiteId: siteId,
      status: { in: [...FINISHED_HEALTH_STATUSES] },
      finishedAt: { gt: earliest, lte: asOf },
    },
    orderBy: [{ finishedAt: 'asc' }, { periodKey: 'asc' }],
    select: { id: true, status: true, summaryJson: true, finishedAt: true },
  });
  const proving = new Map<string, ProvingCheck>();
  for (const [fingerprint, seen] of lastSeen) {
    const detail = readFindingDetail(seen.detailJson);
    const later = runs.filter((run) => run.finishedAt !== null && run.finishedAt > seen.at);
    const passing =
      detail === null
        ? undefined
        : later.find((run) =>
            subjectRechecked(detail, {
              status: run.status as HealthRunStatus,
              summary: readHealthSummary(run.summaryJson),
            }),
          );
    // The finding is closed under the same rule (openHealthFindings), judged against the detail the
    // episode opened with; when a drifting detail makes the two differ, the first later run is
    // still a check that did not see it.
    const proof = passing ?? later[0];
    if (proof?.finishedAt != null) {
      proving.set(fingerprint, { runId: proof.id, finishedAt: proof.finishedAt });
    }
  }
  return proving;
}

// ---------------------------------------------------------------------------
// Grant scans (Interface B)
// ---------------------------------------------------------------------------

/** A scan whose modules all ran has a full issue list; a failed or partial one proves nothing absent. */
const SCAN_WITH_FULL_LIST = 'Completed';

/**
 * The newest finished grant of the site with status <> 'void' (by periodKey desc), its issues by
 * severity then fingerprint, top 10. A grant is finished when its scan is terminal with a report
 * that is ready, never by `grant.status`.
 */
export async function latestGrantScanIssues(
  db: Db,
  monitoredSiteId: string,
): Promise<GrantScanIssues | null> {
  const grants = await db.monthlyScanGrant.findMany({
    where: { monitoredSiteId, status: { not: 'void' }, scanId: { not: null } },
    orderBy: { periodKey: 'desc' },
    take: GRANT_SCANS_LOOKED_AT,
    include: {
      scan: {
        select: { id: true, status: true, completedAt: true, job: { select: { status: true } } },
      },
    },
  });
  for (const grant of grants) {
    const scan = grant.scan;
    if (scan === null || !isReportSnapshotReady(scan, scan.job)) continue;
    if (scan.status !== SCAN_WITH_FULL_LIST && scan.status !== 'Partial') continue;
    const [top, all] = await Promise.all([
      db.issue.findMany({
        where: { scanId: scan.id, status: { notIn: [...EXCLUDED_ISSUE_STATUSES] } },
        orderBy: [{ severityRank: 'asc' }, { fingerprint: 'asc' }],
        take: SCAN_ISSUES_SHOWN,
        select: {
          fingerprint: true,
          ruleId: true,
          module: true,
          severityRank: true,
          targetUrl: true,
        },
      }),
      db.issue.findMany({
        where: { scanId: scan.id, status: { not: 'Resolved' } },
        select: { fingerprint: true },
      }),
    ]);
    return {
      scanId: scan.id,
      periodKey: grant.periodKey,
      finishedAt: scan.completedAt ?? grant.updatedAt,
      partial: scan.status !== SCAN_WITH_FULL_LIST,
      issues: top,
      allFingerprints: new Set(all.map((issue) => issue.fingerprint)),
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Answers: directories, questions, the window
// ---------------------------------------------------------------------------

interface WeeklyRow {
  readonly questionId: string;
  readonly engine: MonitoringEngine;
  readonly periodKey: string;
  readonly mentioned: boolean | null;
  readonly runStartedAt: Date;
}

/** Finished weekly results with an answer that counts, of the given weeks. */
async function loadWeeklyRows(
  db: Db,
  accountId: string,
  siteId: string,
  weeks: readonly string[],
): Promise<WeeklyRow[]> {
  const rows = await db.$queryRaw<(WeeklyRow & { answerStatus: string | null })[]>(Prisma.sql`
    SELECT r."questionId", r."engine", r."periodKey", r."mentioned", a."status" AS "answerStatus",
           COALESCE(ru."startedAt", ru."scheduledFor") AS "runStartedAt"
    FROM "VisibilityResult" r
    JOIN "VisibilityRun" ru ON ru."id" = r."runId"
    LEFT JOIN "VisibilityAnswer" a ON a."id" = r."chosenAnswerId" AND a."accountId" = ${accountId}
    WHERE r."monitoredSiteId" = ${siteId} AND r."cadence" = 'weekly'
      AND r."periodKey" = ANY(${weeks as string[]})
      AND ru."status" = ANY(${[...FINISHED_RUN_STATUSES] as string[]})
      AND r."mentioned" IS NOT NULL`);
  return rows.filter(
    (row) => row.answerStatus === null || !EXCLUDED_ANSWER_STATUSES.has(row.answerStatus),
  );
}

/** The newest finished weekly run up to the current week: the rolling window ends there. */
async function loadAnswersRun(
  db: Db,
  siteId: string,
  now: Date,
): Promise<{ id: string; periodKey: string; finishedAt: Date } | null> {
  const run = await db.visibilityRun.findFirst({
    where: {
      monitoredSiteId: siteId,
      cadence: 'weekly',
      status: { in: [...FINISHED_RUN_STATUSES] },
      periodKey: { lte: isoWeekKey(now) },
      finishedAt: { not: null },
    },
    orderBy: { periodKey: 'desc' },
    select: { id: true, periodKey: true, finishedAt: true },
  });
  return run === null || run.finishedAt === null
    ? null
    : { id: run.id, periodKey: run.periodKey, finishedAt: run.finishedAt };
}

function citationsOf(domain: string, sources: readonly SourceDomainView[]): number | null {
  const matching = sources.filter(
    (source) =>
      !source.ownSite && (source.domain === domain || source.domain.endsWith(`.${domain}`)),
  );
  if (matching.length > 0) return matching.reduce((sum, source) => sum + source.citations, 0);
  return sources.length >= SOURCES_LIMIT ? null : 0;
}

async function loadDirectories(
  deps: SourceDeps,
  accountId: string,
  siteId: string,
): Promise<readonly SourceDirectory[]> {
  const dashboard = await createDashboardService(deps).siteDashboard(accountId, siteId);
  return dashboard.localDirectories.map((directory) => ({
    key: directory.key,
    name: directory.name,
    domain: directory.domain,
    origin: directory.origin,
    presence: directory.presence,
    citations: citationsOf(directory.domain, dashboard.sources),
  }));
}

async function loadPriorityQuestions(
  db: Db,
  accountId: string,
  siteId: string,
): Promise<readonly SourceQuestion[]> {
  return db.monitoredQuestion.findMany({
    where: { monitoredSiteId: siteId, accountId, status: 'active', isPriority: true },
    orderBy: [{ priorityRank: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, text: true },
  });
}

function windowCounts(
  rows: readonly WeeklyRow[],
  weeks: readonly string[],
): ActionSources['questionWindow'] {
  const inWindow = new Set(weeks);
  const counts = new Map<string, { answered: number; mentioned: number }>();
  for (const row of rows) {
    if (!inWindow.has(row.periodKey) || !(WEEKLY_ENGINES as readonly string[]).includes(row.engine))
      continue;
    const held = counts.get(row.questionId) ?? { answered: 0, mentioned: 0 };
    counts.set(row.questionId, {
      answered: held.answered + 1,
      mentioned: held.mentioned + (row.mentioned === true ? 1 : 0),
    });
  }
  return counts;
}

export function toImpactObservations(rows: readonly WeeklyRow[]): ImpactObservation[] {
  return rows
    .filter((row) => (HEADLINE_ENGINES as readonly string[]).includes(row.engine))
    .map((row) => ({
      periodKey: row.periodKey,
      runStartedAt: row.runStartedAt,
      questionId: row.questionId,
      mentioned: row.mentioned === true,
    }));
}

// ---------------------------------------------------------------------------
// Everything a refresh reads
// ---------------------------------------------------------------------------

export interface LoadedSources {
  readonly sources: ActionSources;
  /** The newest finished weekly visibility run: what an answer-dependent item is resolved by. */
  readonly answersRun: { readonly id: string; readonly finishedAt: Date } | null;
  readonly impactObservations: readonly ImpactObservation[];
  /** Ids of the questions that are active and priority right now. */
  readonly activeQuestionIds: ReadonlySet<string>;
}

export async function loadActionSources(
  deps: SourceDeps,
  accountId: string,
  siteId: string,
): Promise<LoadedSources> {
  const now = deps.now();
  const db = deps.prisma;
  const answersRun = await loadAnswersRun(db, siteId, now);
  const anchor = answersRun?.periodKey ?? isoWeekKey(now);
  const readWeeks = rollingWeekKeys(anchor, IMPACT_WEEKS_READ);
  const [findings, readableRun, keyPageChanges, grantScan, directories, questions, rows] =
    await Promise.all([
      loadOpenFindings(db, siteId, now),
      latestHealthRun(db, siteId, { asOf: now, readable: true }),
      loadKeyPageChanges(db, siteId, now),
      latestGrantScanIssues(db, siteId),
      loadDirectories(deps, accountId, siteId),
      loadPriorityQuestions(db, accountId, siteId),
      loadWeeklyRows(db, accountId, siteId, readWeeks),
    ]);
  const questionWindow = windowCounts(rows, rollingWeekKeys(anchor, ROLLING_WEEKS));
  return {
    sources: {
      findings,
      readableRun,
      keyPageChanges,
      grantScan,
      hasAnswers: questionWindow.size > 0,
      directories,
      questions,
      questionWindow,
    },
    answersRun,
    impactObservations: toImpactObservations(rows),
    activeQuestionIds: new Set(questions.map((question) => question.id)),
  };
}

/** The impact rows alone, for marking an item done without a full refresh. */
export async function loadImpactObservations(
  deps: SourceDeps,
  accountId: string,
  siteId: string,
): Promise<readonly ImpactObservation[]> {
  const now = deps.now();
  const answersRun = await loadAnswersRun(deps.prisma, siteId, now);
  const weeks = rollingWeekKeys(answersRun?.periodKey ?? isoWeekKey(now), IMPACT_WEEKS_READ);
  return toImpactObservations(await loadWeeklyRows(deps.prisma, accountId, siteId, weeks));
}
