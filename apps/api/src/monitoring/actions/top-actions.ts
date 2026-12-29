// What the weekly digest and the monthly PDF read from the action list (Interface C).
//
// Both read the same stored items the list does. The digest refreshes (throttled) every active site
// of the account and returns the open items in the pinned ranking; the report rebuilds a month from
// the status history as of the month's end, and refreshes only when that month is the current one.
//
// Dates (N2): every history entry is dated by the evidence that caused it (a run's or a scan's
// finish time), never by the refresh that noticed it, so a refresh run later cannot move an item
// into or out of a month. A past month can still change only through evidence dated inside it, for
// instance a check that finished within the month and was recorded late.
//
// Interface C addition (N10): `actionDescription` takes the item's `status` as well, and it is
// required. An item that is `done` or `resolved` never says "your business was not seen there"
// about a directory, nor that no page addresses a question, nor that visitors will be warned: a
// description of a closed item must not state a finding that no longer holds.
//
// A finished month is final 7 days after it ends (D-C70): until then a check of that month recorded
// late can still change it; after that, nothing does. It ranks and renders from the params stored
// with its history entries, not from the current ones.

import type { ActionItem, PrismaClient } from '@prisma/client';
import type { ActionItemStatus, ActionKind } from '@fluxradar/contracts';

import { capRanked, compareRankable, rankKeysOf, severityOfItem } from './derive.ts';
import { readItemState, snapshotAsOf, type ActionParamMap } from './history.ts';
import { monthFinalAt } from './month-finality.ts';
import { refreshWhenAllowed } from './service.ts';

export {
  actionDescription,
  actionTitle,
  citedSitesTitle,
  type ActionCopyLanguage as ActionLanguage,
} from './action-copy.ts';
export type { ActionKind } from '@fluxradar/contracts';
export { isMonthFinal, monthFinalAt, MONTH_FINAL_AFTER_DAYS } from './month-finality.ts';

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
  /** The baseline moved here on reopen; kept while a reportable month can read it. */
  readonly baseline?: unknown;
  /**
   * When the entry was written (the injected clock), as opposed to `at`, the date of the evidence.
   * A finished month stops listening to entries recorded after its final date (D-C70). Entries
   * written before this field existed count as recorded at `at`.
   */
  readonly recordedAt?: string;
  /**
   * The item's params when an `open` entry (a new item, a returned source, a customer reopen) was
   * written. A finished month ranks and renders from these, never from the current params (D-C70).
   */
  readonly params?: Readonly<Record<string, string | number>>;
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
  /**
   * Whether FAQ drafts work (the draft model passes its bound check), decided once from the runtime
   * plan. Unset means they are not offered: only the free drafts are listed.
   */
  readonly faqDraftsEnabled?: boolean;
  /**
   * Told when refreshing a site's actions failed; the reader then carries on with the stored items.
   * Optional so existing callers keep compiling; without it the failure goes to the logger (stdout).
   */
  readonly onRefreshError?: (
    error: unknown,
    context: { readonly accountId: string; readonly siteId: string },
  ) => void;
}

const DIGEST_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

interface SummaryView {
  readonly asOf: Date;
  readonly isNewOrChanged: boolean;
  /** A finished month: only entries recorded by then, and the params stored with them (D-C70). */
  readonly past?: { readonly recordedUntil: Date };
}

function summaryOf(
  row: ActionItem,
  site: { readonly id: string; readonly domain: string },
  view: SummaryView,
): ActionSummary | null {
  const state = readItemState(row.paramsJson);
  const snapshot = snapshotAsOf(
    state.history,
    view.asOf,
    view.past === undefined ? {} : { recordedUntil: view.past.recordedUntil },
  );
  if (snapshot === null || snapshot.isRetired) return null;
  const kind = row.kind as ActionKind;
  // An item written before params were stored has nothing better than its current ones.
  const params = view.past === undefined ? state.params : (snapshot.openParams ?? state.params);
  return {
    id: row.id,
    siteId: site.id,
    domain: site.domain,
    kind,
    severity: severityOfItem(kind, params),
    status: snapshot.status,
    params,
    appPath: `/monitoring/sites/${site.id}`,
    createdAt: row.createdAt.toISOString(),
    doneAt: snapshot.doneAt,
    resolvedAt: snapshot.resolvedAt,
    isNewOrChanged: view.isNewOrChanged,
    openSince: snapshot.status === 'open' ? snapshot.openSince : null,
  };
}

/**
 * "Cited in N answers in the last 4 weeks" is relative to when it was counted: for a finished month
 * the number would be a different month's, so the summary carries none and the copy uses the
 * variant without a number. The rank (see `actionsForReport`) still uses the stored count.
 */
function withoutWindowCounts(params: ActionParamMap): ActionParamMap {
  return Object.fromEntries(Object.entries(params).filter(([key]) => key !== 'citations'));
}

function rankableOf(summary: ActionSummary) {
  return {
    kind: summary.kind,
    severity: summary.severity,
    ...rankKeysOf(summary.kind, summary.params),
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
      const summary = summaryOf(row, site, {
        asOf: now,
        isNewOrChanged: now.getTime() - changedAt.getTime() < DIGEST_WEEK_MS,
      });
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
 *
 * A finished month uses only entries dated by its end AND recorded by `monthFinalAt(end)`, and
 * ranks and renders from the params stored with them, so refreshes, edited questions and later
 * runs never change it; after `monthFinalAt` nothing does (D-C70).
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
  const isPastMonth = serviceMonth.end.getTime() <= deps.now().getTime();
  const entries = rows.flatMap((row) => {
    const summary = summaryOf(row, site, {
      asOf: serviceMonth.end,
      isNewOrChanged: false,
      ...(isPastMonth ? { past: { recordedUntil: monthFinalAt(serviceMonth.end) } } : {}),
    });
    if (summary === null) return [];
    // Ranked by the stored count (it decides which group a directory is in), shown without it.
    const rank = rankableOf(summary);
    const shown =
      isPastMonth && summary.kind === 'appear-in-directory'
        ? { ...summary, params: withoutWindowCounts(summary.params) }
        : summary;
    return [{ summary: shown, ...rank }];
  });
  const byRank = (
    a: { readonly summary: ActionSummary } & ReturnType<typeof rankableOf>,
    b: { readonly summary: ActionSummary } & ReturnType<typeof rankableOf>,
  ): number => compareRankable(a, b);
  const inMonth = (
    status: ActionSummary['status'],
    at: (summary: ActionSummary) => string | null,
  ): ActionSummary[] =>
    entries
      .filter(
        (entry) => entry.summary.status === status && withinMonth(at(entry.summary), serviceMonth),
      )
      .sort(byRank)
      .map((entry) => entry.summary);
  return {
    open: capRanked(entries.filter((entry) => entry.summary.status === 'open').sort(byRank)).map(
      (entry) => entry.summary,
    ),
    done: inMonth('done', (summary) => summary.doneAt),
    resolved: inMonth('resolved', (summary) => summary.resolvedAt),
  };
}
