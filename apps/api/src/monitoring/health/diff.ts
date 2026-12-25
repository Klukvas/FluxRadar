// What a finished run changes, judged against the runs before it. Pure: no database, no clock.
//
// Two things need history and are decided here: the slow-response finding (this run's home
// time against the median of the previous runs) and the structured-data finding (markup a page
// had the last time it was read as HTML 200 and no longer has). Then the run is applied to the open
// episodes with the fold the open-findings read uses (`advanceEpisodes`), under the alert
// episodes' rule: a page episode whose page left the key-page set is retired here, as its alert is.

import type { HealthFindingDetail } from './finding-kinds.ts';
import {
  READABLE_HEALTH_STATUSES,
  TTFB_BASELINE_RUNS,
  TTFB_MIN_BASELINE_RUNS,
  TTFB_OPEN_FACTOR,
  TTFB_OPEN_MIN_MS,
  advanceEpisodes,
  type HealthPage,
  type HealthRunStatus,
  type HealthSummary,
  type OpenEpisode,
  type RunWithFindings,
} from './summary.ts';

function isReadable(status: HealthRunStatus): boolean {
  return (READABLE_HEALTH_STATUSES as readonly string[]).includes(status);
}

/** The median, rounded to a whole millisecond. */
export function medianOf(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : Math.round(((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2);
}

/**
 * The median home time of the previous ≤ 4 finished runs, newest first, or null when fewer
 * than 3 of them measured it. `previous` is oldest first.
 */
export function ttfbBaseline(
  previous: readonly RunWithFindings[],
): { readonly medianMs: number; readonly runs: number } | null {
  const measured = previous
    .slice(-TTFB_BASELINE_RUNS)
    .flatMap(({ run }) => (run.summary?.homeTtfbMs == null ? [] : [run.summary.homeTtfbMs]));
  if (measured.length < TTFB_MIN_BASELINE_RUNS) return null;
  return { medianMs: medianOf(measured), runs: measured.length };
}

/** Slower than 800 ms and than 1.5 times the median: the home page response time rose. */
export function ttfbFinding(
  summary: HealthSummary,
  baseline: { readonly medianMs: number; readonly runs: number } | null,
): HealthFindingDetail | null {
  const { homeTtfbMs } = summary;
  if (homeTtfbMs === null || baseline === null) return null;
  if (homeTtfbMs <= TTFB_OPEN_MIN_MS || homeTtfbMs <= TTFB_OPEN_FACTOR * baseline.medianMs) {
    return null;
  }
  return {
    kind: 'ttfb-regressed',
    ttfbMs: homeTtfbMs,
    medianMs: baseline.medianMs,
    baselineRuns: baseline.runs,
    egressLocation: summary.egressLocation,
  };
}

/**
 * Pages that carry no JSON-LD type now, are fetched as HTML 200 now, and had some the last time
 * they were read as HTML 200 in a previous readable run. Each page is compared with its OWN latest
 * such run, not with the newest run: a page the newest run did not read (outside its key pages, or
 * an error) still has a history, and a page that never had markup is not a page that lost it.
 * `previous` is newest first.
 */
export function structuredDataFindings(
  current: HealthSummary,
  previous: readonly HealthSummary[],
): HealthFindingDetail[] {
  return current.pages.flatMap((now) => {
    if (now.status !== 200 || !now.isHtml || now.structuredDataTypes.length > 0) return [];
    const before = lastReadOkPage(previous, now.url);
    if (before === null || before.structuredDataTypes.length === 0) return [];
    return [
      {
        kind: 'structured-data-missing' as const,
        url: now.url,
        previousTypes: [...before.structuredDataTypes],
      },
    ];
  });
}

/** The page as the newest of the summaries that read it as HTML 200 had it. */
function lastReadOkPage(summaries: readonly HealthSummary[], url: string): HealthPage | null {
  for (const summary of summaries) {
    const page = summary.pages.find((candidate) => candidate.url === url);
    if (page !== undefined && page.status === 200 && page.isHtml) return page;
  }
  return null;
}

/** The findings of this run that only history can tell. `previous` is oldest first. */
export function historyFindings(
  current: { readonly status: HealthRunStatus; readonly summary: HealthSummary },
  previous: readonly RunWithFindings[],
): HealthFindingDetail[] {
  if (!isReadable(current.status)) return [];
  const readableSummaries = [...previous]
    .reverse()
    .flatMap(({ run }) => (isReadable(run.status) && run.summary !== null ? [run.summary] : []));
  const slow = ttfbFinding(current.summary, ttfbBaseline(previous));
  return [
    ...(slow === null ? [] : [slow]),
    ...structuredDataFindings(current.summary, readableSummaries),
  ];
}

export interface RunDiff {
  /** Episodes this run opened. */
  readonly opened: readonly string[];
  /** Open episodes this run saw again. */
  readonly kept: readonly string[];
  /** Episodes this run re-checked and found fixed. */
  readonly resolved: readonly string[];
  /** Page episodes whose page left the key-page set or is gone. */
  readonly retired: readonly string[];
  /** Opened episodes that were resolved once before: a fixed problem came back. */
  readonly returned: readonly string[];
  /** The episodes open after this run. */
  readonly open: ReadonlyMap<string, OpenEpisode>;
}

/** Applies `current` to the episodes the previous runs (oldest first) left open. */
export function diffRun(previous: readonly RunWithFindings[], current: RunWithFindings): RunDiff {
  let open: ReadonlyMap<string, OpenEpisode> = new Map();
  const resolvedBefore = new Set<string>();
  for (const run of previous) {
    const step = advanceEpisodes(open, run, 'recheck-or-retire');
    for (const closed of step.closed) {
      if (closed.closure === 'resolved') resolvedBefore.add(closed.fingerprint);
    }
    open = step.open;
  }
  const step = advanceEpisodes(open, current, 'recheck-or-retire');
  const closedAs = (closure: 'resolved' | 'retired'): string[] =>
    step.closed.filter((closed) => closed.closure === closure).map((closed) => closed.fingerprint);
  return {
    opened: step.opened,
    kept: step.kept,
    resolved: closedAs('resolved'),
    retired: closedAs('retired'),
    returned: step.opened.filter((fingerprint) => resolvedBefore.has(fingerprint)),
    open: step.open,
  };
}
