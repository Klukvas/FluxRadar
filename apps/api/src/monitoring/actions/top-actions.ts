// What the weekly digest and the monthly PDF read from the action list (Interface C).
//
// Both read the same stored items the list does. The digest refreshes (throttled) every active site
// of the account and returns the open items in the pinned ranking; the report rebuilds a month from
// the status history as of the month's end, and refreshes only when that month is the current one.

import type { ActionItem, PrismaClient } from '@prisma/client';
import type { ActionItemStatus, ActionKind } from '@fluxradar/contracts';

import { capRanked, compareRankable, severityOfItem } from './derive.ts';
import { readItemState, snapshotAsOf, type ActionParamMap } from './history.ts';
import { refreshWhenAllowed } from './service.ts';

export {
  actionDescription,
  actionTitle,
  type ActionCopyLanguage as ActionLanguage,
} from './action-copy.ts';
export type { ActionKind } from '@fluxradar/contracts';

/** The stored statuses, plus `resolved`: an item whose fix a later check proved. */
export type ActionSummaryStatus = ActionItemStatus;

/** One status change, appended to ActionItem.paramsJson.history (D-C59). No migration. */
export interface ActionHistoryEntry {
  readonly status: ActionSummaryStatus;
  /** ISO; for a resolution, the finishedAt of the proving check. */
  readonly at: string;
  /** The health run or grant scan id that proved it. */
  readonly evidenceRunId?: string;
  readonly reason?: 'retired' | 'source-returned' | 'customer';
  /** The baseline moved here on reopen; never deleted. */
  readonly baseline?: unknown;
}

export interface ActionSummary {
  readonly id: string;
  readonly siteId: string;
  readonly domain: string;
  readonly kind: ActionKind;
  readonly severity: 'critical' | 'warning' | 'info';
  /** As of the date asked for. */
  readonly status: ActionSummaryStatus;
  /** No answer text, no competitor names; scanId for fix-scan-issue. */
  readonly params: Readonly<Record<string, string | number>>;
  /** '/monitoring/sites/<id>' */
  readonly appPath: string;
  readonly createdAt: string;
  readonly doneAt: string | null;
  /** The finishedAt of the check that proved it, never the refresh time. */
  readonly resolvedAt: string | null;
  /** Digest: new or changed since the previous digest week. */
  readonly isNewOrChanged: boolean;
  /** Digest: "open since <date>" for repeats. */
  readonly openSince: string | null;
}

export interface ActionReadDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly graceDays: number;
}

const DIGEST_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function summaryOf(
  row: ActionItem,
  site: { readonly id: string; readonly domain: string },
  asOf: Date,
  isNewOrChanged: boolean,
): ActionSummary | null {
  const state = readItemState(row.paramsJson);
  const snapshot = snapshotAsOf(state.history, asOf);
  if (snapshot === null || snapshot.isRetired) return null;
  const kind = row.kind as ActionKind;
  return {
    id: row.id,
    siteId: site.id,
    domain: site.domain,
    kind,
    severity: severityOfItem(kind, state.params),
    status: snapshot.status,
    params: state.params as ActionParamMap,
    appPath: `/monitoring/sites/${site.id}`,
    createdAt: row.createdAt.toISOString(),
    doneAt: snapshot.doneAt,
    resolvedAt: snapshot.resolvedAt,
    isNewOrChanged,
    openSince: snapshot.status === 'open' ? snapshot.openSince : null,
  };
}

function rankableOf(summary: ActionSummary) {
  return {
    kind: summary.kind,
    severity: summary.severity,
    evidenceCount: Number(summary.params.citations ?? 0),
    since: new Date(summary.openSince ?? summary.createdAt),
    sourceRef: summary.id,
  };
}

/**
 * Refreshes (throttled) and returns the account's open items in the pinned ranking: new or
 * changed first, then kind order, then severity, evidence and age; at most `limit`.
 */
export async function topActionsForDigest(
  deps: ActionReadDeps,
  accountId: string,
  limit: number,
): Promise<readonly ActionSummary[]> {
  const now = deps.now();
  const sites = await deps.prisma.monitoredSite.findMany({
    where: { accountId, status: 'active' },
    select: { id: true, domain: true },
    orderBy: { createdAt: 'asc' },
  });
  const perSite: ActionSummary[] = [];
  for (const site of sites) {
    await refreshWhenAllowed(deps, accountId, site.id);
    const rows = await deps.prisma.actionItem.findMany({
      where: { monitoredSiteId: site.id, accountId, status: 'open' },
    });
    const open = rows.flatMap((row) => {
      const lastChange = snapshotAsOf(readItemState(row.paramsJson).history, now)?.lastChangeAt;
      const changedAt =
        lastChange === null || lastChange === undefined ? row.createdAt : new Date(lastChange);
      const summary = summaryOf(
        row,
        site,
        now,
        now.getTime() - changedAt.getTime() < DIGEST_WEEK_MS,
      );
      return summary === null ? [] : [summary];
    });
    perSite.push(
      ...capRanked(
        [...open]
          .sort((a, b) => compareRankable(rankableOf(a), rankableOf(b)))
          .map((summary) => ({ summary, ...rankableOf(summary) })),
      ).map((entry) => entry.summary),
    );
  }
  return perSite
    .sort(
      (a, b) =>
        Number(b.isNewOrChanged) - Number(a.isNewOrChanged) ||
        compareRankable(rankableOf(a), rankableOf(b)),
    )
    .slice(0, Math.max(0, limit));
}

function withinMonth(iso: string | null, month: { start: Date; end: Date }): boolean {
  if (iso === null) return false;
  const at = Date.parse(iso);
  return at >= month.start.getTime() && at <= month.end.getTime();
}

/**
 * Open at month end, done and resolved within the service month, rebuilt from paramsJson.history
 * as of serviceMonth.end. Never refreshes for a past month.
 */
export async function actionsForReport(
  deps: ActionReadDeps,
  siteId: string,
  serviceMonth: { readonly start: Date; readonly end: Date },
): Promise<{
  readonly open: readonly ActionSummary[];
  readonly done: readonly ActionSummary[];
  readonly resolved: readonly ActionSummary[];
}> {
  const site = await deps.prisma.monitoredSite.findUnique({
    where: { id: siteId },
    select: { id: true, accountId: true, domain: true, status: true },
  });
  if (site === null || site.status === 'removed') return { open: [], done: [], resolved: [] };
  if (serviceMonth.end.getTime() > deps.now().getTime()) {
    await refreshWhenAllowed(deps, site.accountId, site.id);
  }
  const rows = await deps.prisma.actionItem.findMany({
    where: { monitoredSiteId: site.id, accountId: site.accountId },
    orderBy: { createdAt: 'asc' },
  });
  const summaries = rows.flatMap((row) => {
    const summary = summaryOf(row, site, serviceMonth.end, false);
    return summary === null ? [] : [summary];
  });
  const byRank = (a: ActionSummary, b: ActionSummary): number =>
    compareRankable(rankableOf(a), rankableOf(b));
  return {
    open: capRanked(
      summaries
        .filter((summary) => summary.status === 'open')
        .sort(byRank)
        .map((summary) => ({ summary, ...rankableOf(summary) })),
    ).map((entry) => entry.summary),
    done: summaries
      .filter((summary) => summary.status === 'done' && withinMonth(summary.doneAt, serviceMonth))
      .sort(byRank),
    resolved: summaries
      .filter(
        (summary) => summary.status === 'resolved' && withinMonth(summary.resolvedAt, serviceMonth),
      )
      .sort(byRank),
  };
}
