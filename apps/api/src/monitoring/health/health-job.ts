// Handler of `health-check` jobs: the weekly health check of one monitored site.
//
// The order is the plan's. Access is re-checked, because the job may have waited. The run row
// is created once per site and ISO week (`createMany … skipDuplicates` on the unique pair), so a
// second worker finds it and is done. The probes run outside any transaction. Then ONE
// transaction writes the findings and the summary, opens, keeps and resolves the alert
// episodes and claims their daily-cap markers. Only after it committed is the notifier told; the
// notification sweep is the backstop for a process that dies in between.

import type { PrismaClient } from '@prisma/client';
import type { EgressProxy, HostLimiter } from '@fluxradar/safe-fetch';
import { z } from 'zod';

import {
  defaultEgressLocation,
  readCrawlEgressLocations,
  type ConfiguredEgressLocation,
} from '../../integrations/crawl-egress-config.ts';
import { logEgressUsage, recordEgressUsage } from '../../integrations/crawl-egress-usage.ts';
import { describeError } from '../../http/logger.ts';
import {
  alertMetrics,
  isAlertKind,
  openOrKeepAlert,
  resolveAbsentAlerts,
} from '../alerts/alerts.ts';
import { hostOf } from '../metrics/visibility-metrics.ts';
import { detectNiche } from '../questions/templates.ts';
import { jobEntitlementProblem } from '../queue/entitlement.ts';
import type { JobContext, MonitoringJobHandler } from '../queue/handler-types.ts';
import { MONITORING_JOB_LEASE_MS, type ClaimedJob } from '../queue/job-store.ts';
import { catalogFor } from '../sources/local-directories.ts';
import {
  defaultHealthProbes,
  runHealthChecks,
  sharedHealthHostLimiter,
  type HealthCheckOutcome,
  type HealthProbes,
} from './checks.ts';
import { diffRun, historyFindings, type RunDiff } from './diff.ts';
import {
  HEALTH_KIND_SEVERITY,
  healthFingerprint,
  type HealthFindingDetail,
} from './finding-kinds.ts';
import {
  FINISHED_HEALTH_STATUSES,
  runWithFindingsOf,
  type HealthSummary,
  type RunWithFindings,
} from './summary.ts';

export const scheduled = true;

const payloadSchema = z.object({ periodKey: z.string().min(1).max(40) });
/** A run row older than a job lease with no result belongs to a worker that is gone. */
const STALE_RUN_MS = MONITORING_JOB_LEASE_MS;
const EPISODE_TRANSACTION_TIMEOUT_MS = 20_000;
/** Where a crawl with no egress proxy leaves from, as the slow-response wording names it. */
const DIRECT_EGRESS_LABEL = 'FluxRadar server';
const LOCAL_FIXTURE_LABEL = 'local fixture';

export interface HealthProbeOptions {
  readonly proxy: EgressProxy | null;
  readonly allowLoopback: boolean;
  readonly signal: AbortSignal;
  readonly now: () => Date;
}

export interface HealthJobDeps {
  readonly probes?: (options: HealthProbeOptions) => HealthProbes;
  readonly egressLocations?: () => readonly ConfiguredEgressLocation[];
  readonly limiter?: HostLimiter;
  /** The wait between the two attempts of an unavailable home page; tests make it 0. */
  readonly retryDelayMs?: number;
}

/**
 * The run of this site and week, if this worker may do it: created now, or taken over from a
 * worker whose lease ran out before it finished. Null when another worker has it or it is done.
 */
async function claimRun(
  prisma: PrismaClient,
  monitoredSiteId: string,
  periodKey: string,
  now: Date,
): Promise<string | null> {
  const created = await prisma.healthRun.createMany({
    data: [{ monitoredSiteId, periodKey, status: 'running', startedAt: now, createdAt: now }],
    skipDuplicates: true,
  });
  const row = await prisma.healthRun.findUnique({
    where: { monitoredSiteId_periodKey: { monitoredSiteId, periodKey } },
    select: { id: true, status: true, startedAt: true },
  });
  if (row === null) return null;
  if (created.count === 1) return row.id;
  const stale =
    row.status === 'running' &&
    row.startedAt !== null &&
    row.startedAt.getTime() < now.getTime() - STALE_RUN_MS;
  if (!stale) return null;
  const taken = await prisma.healthRun.updateMany({
    where: { id: row.id, status: 'running', startedAt: row.startedAt },
    data: { startedAt: now },
  });
  return taken.count === 1 ? row.id : null;
}

async function previousRuns(
  prisma: PrismaClient,
  monitoredSiteId: string,
  runId: string,
): Promise<RunWithFindings[]> {
  const rows = await prisma.healthRun.findMany({
    where: {
      monitoredSiteId,
      id: { not: runId },
      status: { in: [...FINISHED_HEALTH_STATUSES] },
      finishedAt: { not: null },
    },
    orderBy: [{ finishedAt: 'asc' }, { periodKey: 'asc' }],
    include: { findings: { orderBy: { id: 'asc' } } },
  });
  return rows.flatMap((row) => {
    const read = runWithFindingsOf(row);
    return read === null ? [] : [read];
  });
}

interface Egress {
  readonly origin: string;
  readonly isLocalFixture: boolean;
  readonly proxy: EgressProxy | null;
  readonly location: ConfiguredEgressLocation | null;
  readonly label: string;
}

/**
 * Where the requests go and through which network. A domain the QA origin map names goes to its
 * loopback origin, directly; every other one to its https origin through the scan egress.
 */
function egressFor(host: string, context: JobContext, deps: HealthJobDeps): Egress {
  const override = context.health?.originOverride(host) ?? null;
  if (override !== null) {
    return {
      origin: override,
      isLocalFixture: true,
      proxy: null,
      location: null,
      label: LOCAL_FIXTURE_LABEL,
    };
  }
  const location = defaultEgressLocation((deps.egressLocations ?? readCrawlEgressLocations)());
  return {
    origin: `https://${host}`,
    isLocalFixture: false,
    proxy: location?.proxy ?? null,
    location,
    label: location?.location.label.en ?? DIRECT_EGRESS_LABEL,
  };
}

interface FoundFinding {
  readonly fingerprint: string;
  readonly detail: HealthFindingDetail;
}

function fingerprinted(siteId: string, details: readonly HealthFindingDetail[]): FoundFinding[] {
  const found = new Map<string, FoundFinding>();
  for (const detail of details) {
    const fingerprint = healthFingerprint(siteId, detail);
    if (!found.has(fingerprint)) found.set(fingerprint, { fingerprint, detail });
  }
  return [...found.values()];
}

function findingUrl(detail: HealthFindingDetail, summary: HealthSummary): string {
  return detail.kind === 'page-rule' || detail.kind === 'structured-data-missing'
    ? detail.url
    : summary.checkedUrl;
}

interface SiteRun {
  readonly accountId: string;
  readonly siteId: string;
  readonly domain: string;
  readonly runId: string;
  readonly periodKey: string;
}

/**
 * Findings, summary and episodes in one transaction. Returns whether a new alert that may be
 * sent was opened: only then is the notifier told.
 */
async function writeRun(
  context: JobContext,
  site: SiteRun,
  outcome: HealthCheckOutcome,
  found: readonly FoundFinding[],
  finishedAt: Date,
): Promise<{ readonly notify: boolean; readonly opened: number; readonly closed: number }> {
  const run = { id: site.runId, status: outcome.status, summary: outcome.summary, finishedAt };
  return context.prisma.$transaction(
    async (tx) => {
      await tx.healthFinding.createMany({
        data: found.map(({ fingerprint, detail }) => ({
          healthRunId: site.runId,
          monitoredSiteId: site.siteId,
          kind: detail.kind,
          ruleId: detail.kind === 'page-rule' ? detail.ruleId : null,
          url: findingUrl(detail, outcome.summary),
          severity: HEALTH_KIND_SEVERITY[detail.kind],
          fingerprint,
          detailJson: JSON.stringify(detail),
          createdAt: finishedAt,
        })),
      });
      await tx.healthRun.update({
        where: { id: site.runId },
        data: {
          status: outcome.status,
          summaryJson: JSON.stringify(outcome.summary),
          pagesChecked: outcome.summary.pages.length,
          finishedAt,
        },
      });
      const present = new Set(found.map((finding) => finding.fingerprint));
      const closed = await resolveAbsentAlerts(tx, site.siteId, run, present);
      let notify = false;
      let opened = 0;
      for (const { fingerprint, detail } of found) {
        if (!isAlertKind(detail.kind)) continue;
        const alert = await openOrKeepAlert(tx, {
          accountId: site.accountId,
          siteId: site.siteId,
          kind: detail.kind,
          severity: HEALTH_KIND_SEVERITY[detail.kind],
          fingerprint,
          healthRunId: site.runId,
          payload: {
            domain: site.domain,
            metric: alertMetrics(detail),
            openedPeriodKey: site.periodKey,
            appPath: `/monitoring/sites/${site.siteId}`,
          },
          now: finishedAt,
        });
        if (alert.isNew) opened += 1;
        if (alert.isNew && alert.notify) notify = true;
      }
      return { notify, opened, closed };
    },
    { timeout: EPISODE_TRANSACTION_TIMEOUT_MS },
  );
}

function currentRun(
  site: SiteRun,
  outcome: HealthCheckOutcome,
  found: readonly FoundFinding[],
  finishedAt: Date,
): RunWithFindings {
  return {
    run: { id: site.runId, status: outcome.status, summary: outcome.summary, finishedAt },
    findings: new Map(
      found.map(({ fingerprint, detail }) => [
        fingerprint,
        { severity: HEALTH_KIND_SEVERITY[detail.kind], detail },
      ]),
    ),
  };
}

function logRun(
  context: JobContext,
  site: SiteRun,
  outcome: HealthCheckOutcome,
  diff: RunDiff,
): void {
  context.logger.info('monitoring.health-run', {
    siteId: site.siteId,
    healthRunId: site.runId,
    status: outcome.status,
    requests: outcome.summary.requestCount,
    opened: diff.opened.length,
    resolved: diff.resolved.length,
    retired: diff.retired.length,
    returned: diff.returned.length,
  });
}

async function notifyAfterCommit(context: JobContext, runId: string): Promise<void> {
  if (context.notifier === undefined) return;
  try {
    await context.notifier.notifyNewAlerts(runId);
  } catch (error) {
    // The notifier never throws by contract; the sweep sends what this missed.
    context.logger.warn('monitoring.health-notify-failed', {
      healthRunId: runId,
      error: describeError(error),
    });
  }
}

type SiteJob = ClaimedJob & { readonly monitoredSiteId: string; readonly accountId: string };

async function runChecksFor(
  context: JobContext,
  deps: HealthJobDeps,
  site: { readonly domain: string; readonly marketLanguage: string; readonly profile: Profile },
  host: string,
  previous: readonly RunWithFindings[],
): Promise<{ readonly outcome: HealthCheckOutcome; readonly egress: Egress }> {
  const last = [...previous].reverse().find(({ run }) => run.summary !== null)?.run.summary;
  const egress = egressFor(host, context, deps);
  const probes = (deps.probes ?? defaultHealthProbes)({
    proxy: egress.proxy,
    allowLoopback: egress.isLocalFixture,
    signal: context.signal,
    now: context.now,
  });
  const outcome = await runHealthChecks(
    {
      origin: egress.origin,
      isLocalFixture: egress.isLocalFixture,
      egressLocation: egress.label,
      previousKeyPages: last?.keyPages ?? null,
      previousSitemapPaths: last?.sitemapPaths ?? null,
      offerings: site.profile.offerings,
      catalog: catalogFor(
        { domain: site.domain, marketLanguage: site.marketLanguage },
        detectNiche(site.profile),
      ),
      now: context.now(),
      limiter: deps.limiter ?? sharedHealthHostLimiter,
      signal: context.signal,
      ...(deps.retryDelayMs === undefined ? {} : { retryDelayMs: deps.retryDelayMs }),
    },
    probes,
  );
  return { outcome, egress };
}

interface Profile {
  readonly offerings: string | null;
  readonly industry: string | null;
  readonly businessDescription: string | null;
}

async function checkSite(
  job: SiteJob,
  context: JobContext,
  deps: HealthJobDeps,
  periodKey: string,
): Promise<void> {
  const { prisma, now } = context;
  const site = await prisma.monitoredSite.findUnique({
    where: { id: job.monitoredSiteId },
    include: { siteProfile: true },
  });
  if (site === null || site.accountId !== job.accountId) return;
  const runId = await claimRun(prisma, site.id, periodKey, now());
  if (runId === null) return;
  const siteRun: SiteRun = {
    accountId: site.accountId,
    siteId: site.id,
    domain: hostOf(site.domain),
    runId,
    periodKey,
  };
  try {
    const previous = await previousRuns(prisma, site.id, runId);
    const { outcome, egress } = await runChecksFor(
      context,
      deps,
      { domain: site.domain, marketLanguage: site.marketLanguage, profile: site.siteProfile },
      siteRun.domain,
      previous,
    );
    if (egress.location !== null) {
      // The bytes crossed the location's proxy whatever happens next.
      logEgressUsage(
        context.logger,
        await recordEgressUsage(prisma, egress.location.location, outcome.bytes, now()),
      );
    }
    const finishedAt = now();
    const found = fingerprinted(site.id, [
      ...outcome.findings,
      ...historyFindings(outcome, previous),
    ]);
    const diff = diffRun(previous, currentRun(siteRun, outcome, found, finishedAt));
    const written = await writeRun(context, siteRun, outcome, found, finishedAt);
    logRun(context, siteRun, outcome, diff);
    if (written.notify) await notifyAfterCommit(context, runId);
  } catch (error) {
    // Nothing of the run was written: the next attempt starts it again.
    await prisma.healthRun.deleteMany({ where: { id: runId, status: 'running' } });
    throw error;
  }
}

export function createHealthJobHandler(deps: HealthJobDeps = {}): MonitoringJobHandler {
  return async (job, context) => {
    const payload = payloadSchema.safeParse(job.payload);
    const { monitoredSiteId, accountId } = job;
    if (!payload.success || monitoredSiteId === null || accountId === null) {
      return { outcome: 'skipped', reason: 'bad-payload' };
    }
    const problem = await jobEntitlementProblem(
      context.prisma,
      job,
      context.now(),
      context.graceDays,
    );
    if (problem !== null) return { outcome: 'skipped', reason: problem };
    await checkSite({ ...job, monitoredSiteId, accountId }, context, deps, payload.data.periodKey);
    return { outcome: 'done' };
  };
}

export const handle: MonitoringJobHandler = createHealthJobHandler();
