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
/** Key pages besides the home page. */
export const MAX_KEY_PAGES = 10;
/** Pages a run can drop from the key-page set: the ones it read plus the ones it meant to read. */
export const MAX_RETIRED_PAGES = 2 * MAX_KEY_PAGES;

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
  /**
   * The key pages (home excluded) the next run reads. Absent on a summary written before the
   * health check kept a set of its own.
   */
  readonly keyPages?: readonly string[];
  /**
   * Pages that left the key-page set in this run. A page finding about one of them can no longer
   * be re-checked, so its episode is closed as retired rather than left open for ever.
   */
  readonly retiredPages?: readonly string[];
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
  keyPages: z.array(z.string().min(1)).max(MAX_KEY_PAGES).optional(),
  retiredPages: z.array(z.string().min(1)).max(MAX_RETIRED_PAGES).optional(),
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

// The slow-response rule, opening and recovery side by side: recovery is stricter than opening,
// so a site hovering near the line does not open and close an episode every week.
/** A home response must be slower than this to open a slow-response finding... */
export const TTFB_OPEN_MIN_MS = 800;
/** ...and slower than this factor of the median of the previous runs. */
export const TTFB_OPEN_FACTOR = 1.5;
/** The median is taken over at most this many previous finished runs... */
export const TTFB_BASELINE_RUNS = 4;
/** ...and needs at least this many of them with a measurement. */
export const TTFB_MIN_BASELINE_RUNS = 3;
/** A home response at or below this is fast, whatever the site's own history says. */
export const RECOVERED_TTFB_MS = 700;
/** Back within this factor of the median the episode opened with counts as recovered. */
export const TTFB_RECOVERY_FACTOR = 1.3;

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
      // A page that left the key-page set is still read in its last week but no longer judged:
      // its rules did not run, so a missing finding proves nothing.
      return (
        summary.retiredPages?.includes(detail.url) !== true && pageFetchedOk(summary, detail.url)
      );
    case 'llms-txt-missing':
      return summary.llmsTxt !== 'unknown';
  }
}

const SEVERITIES: readonly string[] = ['critical', 'warning', 'info'];

function isSeverity(value: string): value is HealthSeverity {
  return SEVERITIES.includes(value);
}

/** One finished run with the findings it wrote, keyed by fingerprint. */
export interface RunWithFindings {
  readonly run: {
    readonly id: string;
    readonly status: HealthRunStatus;
    readonly summary: HealthSummary | null;
    readonly finishedAt: Date;
  };
  readonly findings: ReadonlyMap<
    string,
    { readonly severity: HealthSeverity; readonly detail: HealthFindingDetail }
  >;
}

/** An episode that is open: what it opened with, and what its latest occurrence says. */
export interface OpenEpisode {
  readonly fingerprint: string;
  /** The detail of the occurrence that opened the episode; closing is judged against it. */
  readonly opening: HealthFindingDetail;
  readonly severity: HealthSeverity;
  readonly detail: HealthFindingDetail;
  readonly firstSeenAt: Date;
  readonly lastRunId: string;
}

/**
 * `resolved`: the subject was re-checked and passed. `retired`: the page the finding was about
 * left the key-page set (a key page answering 404 or 410 is dropped from it, and so is a stored
 * one the crawl rejects as a seed and never reads), so it can no longer be re-checked. A retired
 * episode was not fixed, and nothing reopens it.
 */
export type EpisodeClosure = 'resolved' | 'retired';

/**
 * A page finding whose page this run dropped from the key-page set. A current run drops a key page
 * that answers 404 or 410, or an unread rejected seed, and lists it in `retiredPages`, so the
 * status check below only matters for a summary written before the run kept a key-page set of its
 * own (no `retiredPages`).
 */
function pageRetired(
  detail: HealthFindingDetail,
  run: { readonly status: HealthRunStatus; readonly summary: HealthSummary | null },
): boolean {
  if (detail.kind !== 'page-rule' && detail.kind !== 'structured-data-missing') return false;
  const { summary } = run;
  if (!isFinished(run.status) || run.status === 'unreachable' || summary === null) return false;
  if (summary.retiredPages?.includes(detail.url) === true) return true;
  return summary.pages.some(
    (page) => page.url === detail.url && (page.status === 404 || page.status === 410),
  );
}

/**
 * Whether a page is outside the key-page set this summary settled on: neither the home page it
 * checked nor one of its key pages. Null for a summary written before the run kept a set of its
 * own, which cannot tell. A page outside the set is never read again, so a finding about it can
 * never be re-checked: the action list retires it for as long as the set leaves it out.
 */
export function pageOutsideKeySet(summary: HealthSummary, url: string): boolean | null {
  if (summary.keyPages === undefined) return null;
  return url !== summary.checkedUrl && !summary.keyPages.includes(url);
}

/**
 * Which closures a reader applies. `recheck` is the pinned rule of `openHealthFindings` (and so of
 * 7a's action list, which retires its own items from the open findings): an episode ends only when
 * its subject was re-checked. `recheck-or-retire` also retires page episodes whose page left the
 * key-page set: the alert episodes and the run diff, which must not keep an alert open for ever.
 */
export type ClosureRule = 'recheck' | 'recheck-or-retire';

/**
 * How an open episode ends in this run, or null when it stays open. Judged against the detail
 * the episode OPENED with (`opening`): a re-emitted occurrence carries a drifting rolling median,
 * which would move the slow-response recovery line along with the slowdown. Used by the open
 * findings read, the run diff and the alert episodes alike, so all three resolve on one rule.
 */
export function episodeClosure(
  opening: HealthFindingDetail,
  run: { readonly status: HealthRunStatus; readonly summary: HealthSummary | null },
  stillPresent: boolean,
  rule: ClosureRule,
): EpisodeClosure | null {
  if (stillPresent) return null;
  if (subjectRechecked(opening, run)) return 'resolved';
  return rule === 'recheck-or-retire' && pageRetired(opening, run) ? 'retired' : null;
}

/** What one run did to the open episodes. */
export interface EpisodeStep {
  readonly open: ReadonlyMap<string, OpenEpisode>;
  readonly opened: readonly string[];
  readonly kept: readonly string[];
  readonly closed: readonly {
    readonly fingerprint: string;
    readonly closure: EpisodeClosure;
    readonly episode: OpenEpisode;
  }[];
}

/** Applies one finished run to the open episodes; never mutates `open`. */
export function advanceEpisodes(
  open: ReadonlyMap<string, OpenEpisode>,
  { run, findings }: RunWithFindings,
  rule: ClosureRule,
): EpisodeStep {
  const next = new Map<string, OpenEpisode>();
  const closed: EpisodeStep['closed'][number][] = [];
  for (const [fingerprint, episode] of open) {
    const closure = episodeClosure(episode.opening, run, findings.has(fingerprint), rule);
    if (closure === null) next.set(fingerprint, episode);
    else closed.push({ fingerprint, closure, episode });
  }
  const opened: string[] = [];
  const kept: string[] = [];
  for (const [fingerprint, found] of findings) {
    const earlier = next.get(fingerprint);
    (earlier === undefined ? opened : kept).push(fingerprint);
    next.set(fingerprint, {
      fingerprint,
      opening: earlier?.opening ?? found.detail,
      severity: found.severity,
      detail: found.detail,
      firstSeenAt: earlier?.firstSeenAt ?? run.finishedAt,
      lastRunId: run.id,
    });
  }
  return { open: next, opened, kept, closed };
}

/** The episodes open after these runs, oldest run first. */
export function foldEpisodes(
  runs: readonly RunWithFindings[],
  rule: ClosureRule,
): ReadonlyMap<string, OpenEpisode> {
  return runs.reduce<ReadonlyMap<string, OpenEpisode>>(
    (open, run) => advanceEpisodes(open, run, rule).open,
    new Map(),
  );
}

/** A stored run and its finding rows, read; null for a row that is not a finished run. */
export function runWithFindingsOf(
  row: StoredRun & {
    readonly findings: readonly {
      readonly fingerprint: string;
      readonly severity: string;
      readonly detailJson: string;
    }[];
  },
): RunWithFindings | null {
  const run = toRunView(row);
  if (run === null) return null;
  const findings = new Map<string, { severity: HealthSeverity; detail: HealthFindingDetail }>();
  for (const finding of row.findings) {
    const detail = readFindingDetail(finding.detailJson);
    if (detail === null || !isSeverity(finding.severity)) continue;
    findings.set(finding.fingerprint, { severity: finding.severity, detail });
  }
  return { run, findings };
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

/**
 * Findings open at asOf, under the same rule as alert episodes (D-C60, P2): a finding stays open
 * until a later finished run re-checked its subject (`subjectRechecked`) and no longer has its
 * fingerprint; an unreachable run closes only site-unavailable. A finding that closed and came
 * back is a new episode, with a new firstSeenAt. A page finding whose page left the key-page set
 * stays open here: the action list sees it and retires its item from the run's facts, which it
 * could not do for a finding this read had already dropped.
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
  const runs = rows.flatMap((row) => {
    const read = runWithFindingsOf(row);
    return read === null ? [] : [read];
  });
  return [...foldEpisodes(runs, 'recheck').values()].map((episode) => ({
    fingerprint: episode.fingerprint,
    kind: episode.detail.kind,
    severity: episode.severity,
    detail: episode.detail,
    firstSeenAt: episode.firstSeenAt,
    lastRunId: episode.lastRunId,
  }));
}
