// Handler of `health-check` jobs: the weekly health check of one monitored site.
//
// The order is the plan's. Access is re-checked, because the job may have waited. The run row
// is created once per site and ISO week (`createMany … skipDuplicates` on the unique pair), so a
// second worker finds it and is done. The probes run outside any transaction. Then ONE
// transaction writes the findings and the summary, opens, keeps and resolves the alert
// episodes and claims their daily-cap markers. Only after it committed is the notifier told; the
// notification sweep is the backstop for a process that dies in between.

import type { Prisma, PrismaClient } from '@prisma/client';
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
/**
 * Previous runs a check reads: the slow-response baseline needs the last 4, the structured-data
 * comparison the last readable one. The run diff that is logged folds only these.
 */
const PREVIOUS_RUNS_READ = 5;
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

/** A run this worker holds; `startedAt` is its claim, which a later takeover replaces. */
interface ClaimedRun {
  readonly id: string;
  readonly startedAt: Date;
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
): Promise<ClaimedRun | null> {
  const created = await prisma.healthRun.createMany({
    data: [{ monitoredSiteId, periodKey, status: 'running', startedAt: now, createdAt: now }],
    skipDuplicates: true,
  });
  const row = await prisma.healthRun.findUnique({
    where: { monitoredSiteId_periodKey: { monitoredSiteId, periodKey } },
    select: { id: true, status: true, startedAt: true },
  });
  if (row === null) return null;
  if (created.count === 1) return { id: row.id, startedAt: now };
  const stale =
    row.status === 'running' &&
    row.startedAt !== null &&
    row.startedAt.getTime() < now.getTime() - STALE_RUN_MS;
  if (!stale) return null;
  const taken = await prisma.healthRun.updateMany({
    where: { id: row.id, status: 'running', startedAt: row.startedAt },
    data: { startedAt: now },
  });
  return taken.count === 1 ? { id: row.id, startedAt: now } : null;
}

/** Only while this worker still holds the run: a takeover changed `startedAt`. */
function stillMine(run: ClaimedRun) {
  return { id: run.id, status: 'running', startedAt: run.startedAt };
}

async function previousRuns(
  prisma: PrismaClient,
  monitoredSiteId: string,
  runId: string,
): Promise<RunWithFindings[]> {
  const newestFirst = await prisma.healthRun.findMany({
    where: {
      monitoredSiteId,
      id: { not: runId },
      status: { in: [...FINISHED_HEALTH_STATUSES] },
      finishedAt: { not: null },
    },
    orderBy: [{ finishedAt: 'desc' }, { periodKey: 'desc' }],
    take: PREVIOUS_RUNS_READ,
    include: { findings: { orderBy: { id: 'asc' } } },
  });
  return newestFirst.reverse().flatMap((row) => {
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
 * A site as the checks address it. `origin` is https on the default port of the stored host,
 * `www.` kept: that is the server the customer runs. `host` is the stored host with its port, as
 * the QA origin map names it. `displayHost` is the bare name messages show.
 */
interface SiteAddress {
  readonly origin: string;
  readonly host: string;
  readonly displayHost: string;
}

/**
 * A profile domain is validated as an https origin (`httpsOriginSchema` in
 * packages/contracts/src/api.ts), which guarantees the scheme but allows any port. Outside the QA
 * origin map the check asks https on the default port only, whatever the row holds, so a weekly
 * check never probes another port of a host, nor plain http.
 */
function siteAddressOf(domain: string): SiteAddress {
  const trimmed = domain.trim();
  const url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
  return { origin: `https://${url.hostname}`, host: url.host, displayHost: hostOf(domain) };
}

/** The QA map's loopback origin for this site: by its host, else by its bare name. */
function qaOriginOf(address: SiteAddress, context: JobContext): string | null {
  const map = context.health;
  if (map === undefined || map === null) return null;
  const byHost = map.originOverride(address.host);
  if (byHost !== null || address.displayHost === address.host) return byHost;
  return map.originOverride(address.displayHost);
}

/**
 * Where the requests go and through which network. A site the QA origin map names goes to its
 * loopback origin, directly; every other one to its own origin through the scan egress.
 */
function egressFor(address: SiteAddress, context: JobContext, deps: HealthJobDeps): Egress {
  const override = qaOriginOf(address, context);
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
    origin: address.origin,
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
  readonly address: SiteAddress;
  readonly run: ClaimedRun;
  readonly periodKey: string;
}

interface WriteResult {
  /** False when another worker took the run over meanwhile: nothing was written. */
  readonly written: boolean;
  readonly notify: boolean;
}

/**
 * Findings, summary and episodes in one transaction, if the run is still this worker's. Returns
 * whether a new alert that may be sent was opened: only then is the notifier told.
 */
async function writeRun(
  context: JobContext,
  site: SiteRun,
  outcome: HealthCheckOutcome,
  found: readonly FoundFinding[],
  finishedAt: Date,
): Promise<WriteResult> {
  const runId = site.run.id;
  return context.prisma.$transaction(
    async (tx) => {
      const finished = await tx.healthRun.updateMany({
        where: stillMine(site.run),
        data: {
          status: outcome.status,
          summaryJson: JSON.stringify(outcome.summary),
          pagesChecked: outcome.summary.pages.length,
          finishedAt,
        },
      });
      if (finished.count === 0) return { written: false, notify: false };
      await tx.healthFinding.createMany({
        data: found.map(({ fingerprint, detail }) => ({
          healthRunId: runId,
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
      const run = { id: runId, status: outcome.status, summary: outcome.summary, finishedAt };
      const present = new Set(found.map((finding) => finding.fingerprint));
      await resolveAbsentAlerts(tx, site.siteId, run, present);
      return { written: true, notify: await openAlerts(tx, site, found, finishedAt) };
    },
    { timeout: EPISODE_TRANSACTION_TIMEOUT_MS },
  );
}

/** Opens or keeps the episode of each alerting finding; true when a new one may be sent. */
async function openAlerts(
  tx: Prisma.TransactionClient,
  site: SiteRun,
  found: readonly FoundFinding[],
  now: Date,
): Promise<boolean> {
  let notify = false;
  for (const { fingerprint, detail } of found) {
    if (!isAlertKind(detail.kind)) continue;
    const alert = await openOrKeepAlert(tx, {
      accountId: site.accountId,
      siteId: site.siteId,
      kind: detail.kind,
      severity: HEALTH_KIND_SEVERITY[detail.kind],
      fingerprint,
      healthRunId: site.run.id,
      payload: {
        domain: site.address.displayHost,
        metric: alertMetrics(detail),
        openedPeriodKey: site.periodKey,
        appPath: `/monitoring/sites/${site.siteId}`,
      },
      now,
    });
    if (alert.isNew && alert.notify) notify = true;
  }
  return notify;
}

function currentRun(
  site: SiteRun,
  outcome: HealthCheckOutcome,
  found: readonly FoundFinding[],
  finishedAt: Date,
): RunWithFindings {
  return {
    run: { id: site.run.id, status: outcome.status, summary: outcome.summary, finishedAt },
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
    healthRunId: site.run.id,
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

interface Profile {
  readonly offerings: string | null;
  readonly industry: string | null;
  readonly businessDescription: string | null;
}

interface SiteToCheck {
  readonly domain: string;
  readonly marketLanguage: string;
  readonly profile: Profile;
}

async function runChecksFor(
  context: JobContext,
  deps: HealthJobDeps,
  site: SiteToCheck,
  address: SiteAddress,
  previous: readonly RunWithFindings[],
): Promise<{ readonly outcome: HealthCheckOutcome; readonly egress: Egress }> {
  const last = [...previous].reverse().find(({ run }) => run.summary !== null)?.run.summary;
  const egress = egressFor(address, context, deps);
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

/** Probes the site, then writes the run; the run row is this worker's when it starts. */
async function checkAndWrite(
  context: JobContext,
  deps: HealthJobDeps,
  site: SiteToCheck,
  siteRun: SiteRun,
): Promise<void> {
  const { prisma, now } = context;
  const previous = await previousRuns(prisma, siteRun.siteId, siteRun.run.id);
  const { outcome, egress } = await runChecksFor(context, deps, site, siteRun.address, previous);
  if (egress.location !== null) {
    // The bytes crossed the location's proxy whatever happens next.
    logEgressUsage(
      context.logger,
      await recordEgressUsage(prisma, egress.location.location, outcome.bytes, now()),
    );
  }
  const finishedAt = now();
  const found = fingerprinted(siteRun.siteId, [
    ...outcome.findings,
    ...historyFindings(outcome, previous),
  ]);
  const written = await writeRun(context, siteRun, outcome, found, finishedAt);
  if (!written.written) {
    context.logger.warn('monitoring.health-run-taken-over', {
      siteId: siteRun.siteId,
      healthRunId: siteRun.run.id,
    });
    return;
  }
  logRun(
    context,
    siteRun,
    outcome,
    diffRun(previous, currentRun(siteRun, outcome, found, finishedAt)),
  );
  if (written.notify) await notifyAfterCommit(context, siteRun.run.id);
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
  const address = siteAddressOf(site.domain);
  const run = await claimRun(prisma, site.id, periodKey, now());
  if (run === null) return;
  const siteRun: SiteRun = { accountId: site.accountId, siteId: site.id, address, run, periodKey };
  const toCheck: SiteToCheck = {
    domain: site.domain,
    marketLanguage: site.marketLanguage,
    profile: site.siteProfile,
  };
  try {
    await checkAndWrite(context, deps, toCheck, siteRun);
  } catch (error) {
    // Nothing of the run was written: the next attempt starts it again. A run another worker
    // took over meanwhile is that worker's, and stays.
    await prisma.healthRun.deleteMany({ where: stillMine(run) });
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
