// What a finished health run left behind, and the three reads everything else builds on.
// Pinned by the scaffold package. These reads are plain: they never write, never fetch,
// and never read the clock (`asOf` is always handed in).
//
// Additive optional fields only after the scaffold; the reads and `subjectRechecked`
// keep their signatures.

import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';

import {
  readFindingDetail,
  type HealthFindingDetail,
  type HealthFindingKind,
  type HealthSeverity,
} from './finding-kinds.ts';

type Db = PrismaClient | Prisma.TransactionClient;

export type HealthRunStatus = 'running' | 'completed' | 'partial' | 'unreachable' | 'skipped';
export const HEALTH_RUN_STATUSES: readonly HealthRunStatus[] = [
  'running',
  'completed',
  'partial',
  'unreachable',
  'skipped',
];
export const FINISHED_HEALTH_STATUSES = ['completed', 'partial', 'unreachable'] as const;
/** Runs whose pages were read: what page-level questions are answered from. */
export const READABLE_HEALTH_STATUSES = ['completed', 'partial'] as const;

export const MAX_HEALTH_REQUESTS = 25;
export const MAX_HEALTH_PAGES = 11;
export const MAX_SITEMAP_PATHS = 500;
export const MAX_DIRECTORY_LINKS = 30;

export interface HealthPage {
  readonly url: string;
  readonly status: number | null;
  /** 200 + HTML is what "re-checked" means for a page. */
  readonly isHtml: boolean;
  readonly title: string | null;
  readonly h1: string | null;
  readonly structuredDataTypes: readonly string[];
}

export interface HealthSummary {
  readonly version: 1;
  readonly checkedUrl: string;
  readonly reachable: boolean;
  /** Median of 3 samples. */
  readonly homeTtfbMs: number | null;
  /** Where TTFB was measured from. */
  readonly egressLocation: string;
  readonly requestCount: number;
  /** Home first. */
  readonly pages: readonly HealthPage[];
  readonly keyPagesChanged: {
    readonly reason: 'first-run' | 'page-failed' | 'sitemap-changed';
  } | null;
  /** Same-site paths, no query. */
  readonly sitemapPaths: readonly string[];
  readonly directoryLinks: readonly { readonly directoryKey: string; readonly url: string }[];
  readonly aiCrawlers: {
    readonly status: 'checked' | 'robots-unavailable';
    readonly blocked: readonly string[];
    readonly trainingOnlyBlocked: readonly string[];
  };
  readonly certificate: {
    readonly status: 'checked' | 'unverified';
    readonly validTo: string | null;
    readonly daysLeft: number | null;
  };
  readonly llmsTxt: 'present' | 'missing' | 'unknown';
}

const healthPageSchema = z.strictObject({
  url: z.string().min(1),
  status: z.number().int().nullable(),
  isHtml: z.boolean(),
  title: z.string().nullable(),
  h1: z.string().nullable(),
  structuredDataTypes: z.array(z.string()),
});

export const healthSummarySchema: z.ZodType<HealthSummary> = z.strictObject({
  version: z.literal(1),
  checkedUrl: z.string().min(1),
  reachable: z.boolean(),
  homeTtfbMs: z.number().nonnegative().nullable(),
  egressLocation: z.string(),
  requestCount: z.number().int().nonnegative().max(MAX_HEALTH_REQUESTS),
  pages: z.array(healthPageSchema).max(MAX_HEALTH_PAGES),
  keyPagesChanged: z
    .strictObject({ reason: z.enum(['first-run', 'page-failed', 'sitemap-changed']) })
    .nullable(),
  sitemapPaths: z.array(z.string()).max(MAX_SITEMAP_PATHS),
  directoryLinks: z
    .array(z.strictObject({ directoryKey: z.string().min(1), url: z.string().min(1) }))
    .max(MAX_DIRECTORY_LINKS),
  aiCrawlers: z.strictObject({
    status: z.enum(['checked', 'robots-unavailable']),
    blocked: z.array(z.string()),
    trainingOnlyBlocked: z.array(z.string()),
  }),
  certificate: z.strictObject({
    status: z.enum(['checked', 'unverified']),
    validTo: z.string().nullable(),
    daysLeft: z.number().int().nullable(),
  }),
  llmsTxt: z.enum(['present', 'missing', 'unknown']),
});

/** The summary of a stored run, or null when the row holds something this code cannot read. */
export function readHealthSummary(json: string): HealthSummary | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = healthSummarySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export interface HealthRunView {
  readonly id: string;
  readonly periodKey: string;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly status: HealthRunStatus;
  readonly summary: HealthSummary | null;
}

function isHealthRunStatus(value: string): value is HealthRunStatus {
  return (HEALTH_RUN_STATUSES as readonly string[]).includes(value);
}

function isFinished(status: HealthRunStatus): boolean {
  return (FINISHED_HEALTH_STATUSES as readonly string[]).includes(status);
}

interface StoredRun {
  readonly id: string;
  readonly periodKey: string;
  readonly status: string;
  readonly summaryJson: string;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
}

/** A run row read as a view; null for a row that is not finished or has a status this code does not know. */
function toRunView(row: StoredRun): HealthRunView | null {
  if (row.finishedAt === null || !isHealthRunStatus(row.status)) return null;
  return {
    id: row.id,
    periodKey: row.periodKey,
    startedAt: row.startedAt ?? row.finishedAt,
    finishedAt: row.finishedAt,
    status: row.status,
    summary: readHealthSummary(row.summaryJson),
  };
}

/**
 * The newest finished run with finishedAt <= asOf; with `readable`, only completed or partial
 * ones. Never reads the clock.
 */
export async function latestHealthRun(
  db: Db,
  monitoredSiteId: string,
  options: { readonly asOf: Date; readonly readable?: boolean },
): Promise<HealthRunView | null> {
  const statuses = options.readable === true ? READABLE_HEALTH_STATUSES : FINISHED_HEALTH_STATUSES;
  const row = await db.healthRun.findFirst({
    where: { monitoredSiteId, status: { in: [...statuses] }, finishedAt: { lte: options.asOf } },
    orderBy: [{ finishedAt: 'desc' }, { periodKey: 'desc' }],
  });
  return row === null ? null : toRunView(row);
}

/** True when the run fetched this exact page and got HTML with status 200. */
function pageFetchedOk(summary: HealthSummary, url: string): boolean {
  return summary.pages.some((page) => page.url === url && page.status === 200 && page.isHtml);
}

/** True when the run fetched this exact page and it carries structured data again. */
function structuredDataBack(summary: HealthSummary, url: string): boolean {
  return summary.pages.some(
    (page) =>
      page.url === url && page.status === 200 && page.isHtml && page.structuredDataTypes.length > 0,
  );
}

/** A home response at or below this is fast, whatever the site's own history says. */
const RECOVERED_TTFB_MS = 700;
/** Back within this factor of the median the episode opened with counts as recovered. */
const TTFB_RECOVERY_FACTOR = 1.3;

/**
 * "Re-checked" for a slow-response finding means the response is fast again, not merely
 * measured: a slow site measured slow is still the same episode. It compares with the median
 * stored when the episode opened, because the rolling median drifts up with a slow site.
 * Recovery is stricter than opening (slower than 800 ms and 1.5 times the median): a site
 * hovering near the opening line would otherwise open and close a finding every week.
 */
function ttfbRecovered(summary: HealthSummary, openedAtMedianMs: number): boolean {
  const { homeTtfbMs } = summary;
  if (homeTtfbMs === null) return false;
  return homeTtfbMs <= RECOVERED_TTFB_MS || homeTtfbMs <= TTFB_RECOVERY_FACTOR * openedAtMedianMs;
}

/**
 * P2: was this finding's subject checked again, and did it pass, in this run? A finding
 * whose subject was not re-checked stays open; absence from a run proves nothing then. For
 * structured data and response time "checked" is not enough: the markup must be back, and
 * the response fast again, or the finding would close while its problem still stands.
 */
export function subjectRechecked(
  detail: HealthFindingDetail,
  run: { readonly status: HealthRunStatus; readonly summary: HealthSummary | null },
): boolean {
  if (!isFinished(run.status)) return false;
  // The home probe runs in every finished run, even one that could not reach the site:
  // that is the one thing an unreachable run can tell.
  if (detail.kind === 'site-unavailable') return true;
  const { summary } = run;
  if (summary === null || run.status === 'unreachable') return false;
  switch (detail.kind) {
    case 'checker-blocked': {
      const home = summary.pages[0];
      return home !== undefined && home.status !== null;
    }
    case 'robots-blocks-ai':
      return summary.aiCrawlers.status === 'checked';
    case 'certificate-expiring':
    case 'certificate-invalid':
      return summary.certificate.status === 'checked';
    case 'ttfb-regressed':
      return ttfbRecovered(summary, detail.medianMs);
    case 'structured-data-missing':
      return structuredDataBack(summary, detail.url);
    case 'page-rule':
      return pageFetchedOk(summary, detail.url);
    case 'llms-txt-missing':
      return summary.llmsTxt !== 'unknown';
  }
}

export interface OpenHealthFinding {
  readonly fingerprint: string;
  readonly kind: HealthFindingKind;
  readonly severity: HealthSeverity;
  readonly detail: HealthFindingDetail;
  /** When the finished run that opened this episode finished. */
  readonly firstSeenAt: Date;
  readonly lastRunId: string;
}

const SEVERITIES: readonly string[] = ['critical', 'warning', 'info'];

function isSeverity(value: string): value is HealthSeverity {
  return SEVERITIES.includes(value);
}

/**
 * Findings open at asOf, under the same rule as alert episodes (D-C60, P2): a finding stays open
 * until a later finished run re-checked its subject (`subjectRechecked`) and no longer has its
 * fingerprint; an unreachable run closes only site-unavailable. A finding that closed and came
 * back is a new episode, with a new firstSeenAt.
 */
export async function openHealthFindings(
  db: Db,
  monitoredSiteId: string,
  asOf: Date,
): Promise<readonly OpenHealthFinding[]> {
  const rows = await db.healthRun.findMany({
    where: {
      monitoredSiteId,
      status: { in: [...FINISHED_HEALTH_STATUSES] },
      finishedAt: { lte: asOf },
    },
    orderBy: [{ finishedAt: 'asc' }, { periodKey: 'asc' }],
    include: { findings: { orderBy: { id: 'asc' } } },
  });
  const open = new Map<string, OpenHealthFinding>();
  // Closing is judged against the detail the episode opened with: re-emitted occurrences
  // carry a drifting rolling median, which would move the recovery line with the slowdown.
  const openedWith = new Map<string, HealthFindingDetail>();
  for (const row of rows) {
    const run = toRunView(row);
    if (run === null) continue;
    const present = new Map<string, { severity: HealthSeverity; detail: HealthFindingDetail }>();
    for (const finding of row.findings) {
      const detail = readFindingDetail(finding.detailJson);
      if (detail === null || !isSeverity(finding.severity)) continue;
      present.set(finding.fingerprint, { severity: finding.severity, detail });
    }
    for (const [fingerprint, episode] of open) {
      const opening = openedWith.get(fingerprint) ?? episode.detail;
      if (!present.has(fingerprint) && subjectRechecked(opening, run)) {
        open.delete(fingerprint);
        openedWith.delete(fingerprint);
      }
    }
    for (const [fingerprint, found] of present) {
      const earlier = open.get(fingerprint);
      if (earlier === undefined) openedWith.set(fingerprint, found.detail);
      open.set(fingerprint, {
        fingerprint,
        kind: found.detail.kind,
        severity: found.severity,
        detail: found.detail,
        firstSeenAt: earlier?.firstSeenAt ?? run.finishedAt,
        lastRunId: run.id,
      });
    }
  }
  return [...open.values()];
}
