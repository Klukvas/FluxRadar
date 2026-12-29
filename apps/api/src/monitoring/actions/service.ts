// The action list of a monitored site: refresh (derive, upsert, resolve, retire, reopen), list, and
// the customer's done / dismiss / reopen.
//
// Refresh is lazy (D-C59): it runs on a list read, for the digest and for the current month's report,
// at most once per site per 10 minutes in this process. Every status change appends
// `{ status, at, evidenceRunId? }` to `paramsJson.history`, so a past month can be rebuilt from it.
// An item is resolved only by a later check that looked at the same subject and found it fine; the
// resolution time is that check's finishedAt, never the refresh time.
//
// Every read starts from `findOwnSite`, and an action must belong to that site and account.

import type { ActionItem, PrismaClient } from '@prisma/client';
import type { ActionItemView, ActionKind } from '@fluxradar/contracts';

import { conflict, notFound } from '../../http/errors.ts';
import { describeError, stdoutLogger } from '../../http/logger.ts';
import { findOwnSite, loadPlan, requireAccess } from '../questions/store.ts';
import { draftAvailability, type DraftAvailability } from '../drafts/availability.ts';
import { closingRuns, type ProvingCheck } from './closing-runs.ts';
import {
  capRanked,
  compareRankable,
  deriveCandidates,
  rankKeysOf,
  retiredFingerprints,
  questionGate,
  severityOfItem,
  type ActionCandidate,
} from './derive.ts';
import { draftKindsFor } from './draft-kinds.ts';
import {
  appendHistory,
  baselineForReopenEntry,
  paramsForOpenEntry,
  readItemState,
  sameParams,
  snapshotAsOf,
  withParams,
  writeItemState,
  type ActionParamMap,
  type ItemState,
} from './history.ts';
import { baselineOf, impactOf, readBaseline, type ImpactScope } from './impact.ts';
import {
  loadActionSources,
  loadImpactObservations,
  type LoadedSources,
  type SourceDeps,
} from './sources.ts';
import type { ActionHistoryEntry } from './top-actions.ts';

export const REFRESH_INTERVAL_MS = 10 * 60 * 1000;
/** A site whose refresh failed is left alone this long, so a broken source is not hammered. */
export const REFRESH_FAILURE_BACKOFF_MS = 60 * 1000;
export const ACTION_LIST_LIMIT = 100;

const HEALTH_KINDS: ReadonlySet<string> = new Set(['fix-health', 'add-llms-txt']);
const ANSWER_DEPENDENT_KINDS: ReadonlySet<string> = new Set([
  'appear-in-directory',
  'page-for-question',
]);
const SOURCE_TYPE: Readonly<Record<ActionKind, ActionItemView['source']['type']>> = {
  'fix-health': 'health',
  'add-llms-txt': 'health',
  'fix-scan-issue': 'grant-scan',
  'appear-in-directory': 'answers',
  'page-for-question': 'questions',
};

// ---------------------------------------------------------------------------
// Refresh
// ---------------------------------------------------------------------------

const lastRefreshAt = new Map<string, number>();
const lastFailureAt = new Map<string, number>();
const refreshing = new Map<string, Promise<void>>();

/** Forgets what was refreshed when; for tests that run several clocks in one process. */
export function resetRefreshThrottle(): void {
  lastRefreshAt.clear();
  lastFailureAt.clear();
  refreshing.clear();
}

function keyOf(kind: string, sourceRef: string): string {
  return `${kind}\u0000${sourceRef}`;
}

export type Resolution =
  | { readonly kind: 'resolve'; readonly at: Date; readonly evidenceRunId: string | null }
  | { readonly kind: 'retire' };

interface RefreshContext {
  readonly now: Date;
  readonly loaded: LoadedSources;
  readonly proving: ReadonlyMap<string, ProvingCheck>;
  readonly retired: ReadonlySet<string>;
}

function fingerprintOf(row: ActionItem, params: ActionParamMap): string {
  return row.kind === 'add-llms-txt' ? String(params.fingerprint ?? '') : row.sourceRef;
}

/** What a directory item resolves by; exported so a test can feed it a presence the sources cannot yet produce. */
export function directoryResolution(
  row: Pick<ActionItem, 'sourceRef'>,
  context: { readonly loaded: Pick<LoadedSources, 'sources' | 'answersRun'> },
): Resolution | null {
  const directory = context.loaded.sources.directories.find((entry) => entry.key === row.sourceRef);
  if (directory === undefined) return { kind: 'retire' };
  const { answersRun } = context.loaded;
  // Only answers that cite the business's own listing prove the fix: a link from the customer's
  // site proves nothing about the answers, so that item stays open.
  if (directory.presence !== 'found-in-answers' || answersRun === null) return null;
  return { kind: 'resolve', at: answersRun.finishedAt, evidenceRunId: answersRun.id };
}

function questionResolution(row: ActionItem, context: RefreshContext): Resolution | null {
  const { sources, answersRun } = context.loaded;
  const question = sources.questions.find((entry) => entry.id === row.sourceRef);
  if (question === undefined) return { kind: 'retire' };
  const gate = questionGate(question, sources);
  if (gate === 'mentioned' && answersRun !== null) {
    return { kind: 'resolve', at: answersRun.finishedAt, evidenceRunId: answersRun.id };
  }
  // A page that now answers the question is not a fix the customer made for this item: it is
  // retired, so it is never shown as fixed (N5).
  if (gate === 'page-exists') return { kind: 'retire' };
  return null;
}

function scanResolution(
  row: ActionItem,
  params: ActionParamMap,
  context: RefreshContext,
): Resolution | null {
  const scan = context.loaded.sources.grantScan;
  // A partial scan did not look at everything, and a scan of the item's own period (or an earlier
  // one) proves nothing new (N8). Items written before the period was stored fall back to the id.
  if (scan === null || scan.partial) return null;
  if (
    typeof params.periodKey === 'string'
      ? scan.periodKey <= params.periodKey
      : scan.scanId === params.scanId
  ) {
    return null;
  }
  if (scan.allFingerprints.has(row.sourceRef)) return null;
  return { kind: 'resolve', at: scan.finishedAt, evidenceRunId: scan.scanId };
}

function healthResolution(
  row: ActionItem,
  params: ActionParamMap,
  context: RefreshContext,
): Resolution | null {
  if (context.retired.has(row.sourceRef)) return { kind: 'retire' };
  const proof = context.proving.get(fingerprintOf(row, params));
  return proof === undefined
    ? null
    : { kind: 'resolve', at: proof.finishedAt, evidenceRunId: proof.runId };
}

/** What the facts say about an item whose source is no longer among the candidates. */
function resolutionOf(
  row: ActionItem,
  params: ActionParamMap,
  context: RefreshContext,
): Resolution | null {
  switch (row.kind as ActionKind) {
    case 'fix-health':
    case 'add-llms-txt':
      return healthResolution(row, params, context);
    case 'fix-scan-issue':
      return scanResolution(row, params, context);
    case 'appear-in-directory':
      return directoryResolution(row, context);
    case 'page-for-question':
      return questionResolution(row, context);
  }
}

function isCustomerClosed(row: ActionItem): boolean {
  return row.status === 'done' || row.status === 'dismissed';
}

function hasBeenDone(state: ItemState): boolean {
  return state.history.some((entry) => entry.status === 'done');
}

/** True when a check after the item was closed (done or resolved) still sees its source. */
function sourceIsBack(row: ActionItem, state: ItemState, candidate: ActionCandidate): boolean {
  if (ANSWER_DEPENDENT_KINDS.has(row.kind) && hasBeenDone(state)) return false;
  const closedAt = closedAtOf(row, state);
  return closedAt === null || candidate.lastSeenAt.getTime() > closedAt.getTime();
}

function lastEntryTime(state: ItemState): Date | null {
  const last = state.history[state.history.length - 1];
  return last === undefined ? null : new Date(last.at);
}

/** `appendHistory` for a stored item: when its safety bound cuts entries, the item id is logged. */
function appendItemHistory(
  row: ActionItem,
  state: ItemState,
  entry: ActionHistoryEntry,
): ItemState {
  return appendHistory(state, entry, () =>
    stdoutLogger.warn('monitoring.action-history-bound-reached', { actionItemId: row.id }),
  );
}

type ItemUpdate = Pick<ActionItem, 'status' | 'paramsJson'> &
  Partial<Pick<ActionItem, 'doneAt' | 'baselineJson'>>;

/**
 * When a returned source counts as open again: the new episode's first sighting, not the later
 * check that happened to read it (N2). A source that never went away (a done item whose finding
 * stayed) has no new episode, so it is the check that saw it still there.
 */
function reopenedAt(closedAt: Date | null, candidate: ActionCandidate): Date {
  return closedAt !== null && candidate.firstSeenAt.getTime() > closedAt.getTime()
    ? candidate.firstSeenAt
    : candidate.lastSeenAt;
}

function closedAtOf(row: ActionItem, state: ItemState): Date | null {
  return row.status === 'done' ? row.doneAt : lastEntryTime(state);
}

function reopened(
  row: ActionItem,
  state: ItemState,
  candidate: ActionCandidate,
  now: Date,
): ItemUpdate {
  const baseline =
    row.baselineJson === null ? undefined : (JSON.parse(row.baselineJson) as unknown);
  const next = appendItemHistory(row, withParams(state, candidate.params), {
    status: 'open',
    at: reopenedAt(closedAtOf(row, state), candidate).toISOString(),
    recordedAt: now.toISOString(),
    ...paramsForOpenEntry(state.history, candidate.params),
    ...(candidate.evidenceRunId === null ? {} : { evidenceRunId: candidate.evidenceRunId }),
    reason: 'source-returned',
    ...baselineForReopenEntry(state.history, baseline),
  });
  return { status: 'open', paramsJson: writeItemState(next), doneAt: null, baselineJson: null };
}

function closedBy(
  row: ActionItem,
  state: ItemState,
  resolution: Resolution,
  now: Date,
): ItemUpdate {
  const entry =
    resolution.kind === 'retire'
      ? {
          status: 'resolved' as const,
          at: now.toISOString(),
          recordedAt: now.toISOString(),
          reason: 'retired' as const,
        }
      : {
          status: 'resolved' as const,
          at: resolution.at.toISOString(),
          recordedAt: now.toISOString(),
          ...(resolution.evidenceRunId === null ? {} : { evidenceRunId: resolution.evidenceRunId }),
        };
  return { status: 'resolved', paramsJson: writeItemState(appendItemHistory(row, state, entry)) };
}

/** The change a refresh makes to one existing item, or null when nothing changes. */
function updateFor(
  row: ActionItem,
  candidate: ActionCandidate | undefined,
  context: RefreshContext,
): ItemUpdate | null {
  const state = readItemState(row.paramsJson);
  const { now } = context;
  // A refresh-only source keeps an open item's params current and does nothing else: a closed item
  // is judged as if its source were absent, so it neither reopens nor resolves because of it.
  if (candidate?.isRefreshOnly === true && row.status !== 'open') {
    return updateFor(row, undefined, context);
  }
  if (candidate === undefined) {
    if (row.status === 'resolved') return null;
    // A done or dismissed item stays the customer's record when its question or page goes away:
    // a dismissal must survive the source flapping (N6).
    const resolution = resolutionOf(row, state.params, context);
    if (resolution === null || (isCustomerClosed(row) && resolution.kind === 'retire')) return null;
    return closedBy(row, state, resolution, now);
  }
  // A retired item comes back when its source does, except a health finding: its source can look
  // "here" only because the finding was never re-checked (a page that returned to the key-page set
  // and then answered 503 or a bot challenge), so only a check that saw it after the retirement
  // reopens it.
  const retired = snapshotAsOf(state.history, now)?.isRetired === true;
  const needsNewEvidence = !retired || HEALTH_KINDS.has(row.kind);
  if (row.status === 'resolved' && (!needsNewEvidence || sourceIsBack(row, state, candidate))) {
    return reopened(row, state, candidate, now);
  }
  if (row.status === 'done' && sourceIsBack(row, state, candidate)) {
    return reopened(row, state, candidate, now);
  }
  if (
    row.status !== 'resolved' &&
    row.status !== 'done' &&
    !sameParams(state.params, candidate.params)
  ) {
    return { status: row.status, paramsJson: writeItemState(withParams(state, candidate.params)) };
  }
  return null;
}

/**
 * A new item is as old as the evidence that first showed its source (N2, N9): its `createdAt`, its
 * `open` history entry and so `source.date` and "open since" are the run's or scan's date, never the
 * moment a refresh got round to it.
 */
function newItemData(
  candidate: ActionCandidate,
  site: { id: string; accountId: string },
  now: Date,
) {
  return {
    monitoredSiteId: site.id,
    accountId: site.accountId,
    kind: candidate.kind,
    sourceRef: candidate.sourceRef,
    titleKey: candidate.titleKey,
    paramsJson: writeItemState({
      params: candidate.params,
      history: [
        {
          status: 'open' as const,
          at: candidate.firstSeenAt.toISOString(),
          recordedAt: now.toISOString(),
          params: candidate.params,
          ...(candidate.evidenceRunId === null ? {} : { evidenceRunId: candidate.evidenceRunId }),
        },
      ],
    }),
    status: 'open',
    createdAt: candidate.firstSeenAt,
  };
}

async function runRefresh(deps: SourceDeps, accountId: string, siteId: string): Promise<void> {
  const now = deps.now();
  const site = await findOwnSite(deps.prisma, accountId, siteId);
  const loaded = await loadActionSources(deps, accountId, site.id);
  const { eligible, selected } = deriveCandidates(loaded.sources, now);
  const rows = await deps.prisma.actionItem.findMany({
    where: { monitoredSiteId: site.id, accountId },
  });
  const eligibleByKey = new Map(
    eligible.map((candidate) => [keyOf(candidate.kind, candidate.sourceRef), candidate]),
  );
  const waitingForProof = rows
    .filter(
      (row) =>
        HEALTH_KINDS.has(row.kind) &&
        row.status !== 'resolved' &&
        !eligibleByKey.has(keyOf(row.kind, row.sourceRef)),
    )
    .map((row) => fingerprintOf(row, readItemState(row.paramsJson).params))
    .filter((fingerprint) => fingerprint !== '');
  const proving =
    waitingForProof.length === 0 ? new Map() : await closingRuns(deps.prisma, site.id, now);
  const context: RefreshContext = {
    now,
    loaded,
    proving,
    retired: retiredFingerprints(loaded.sources),
  };

  // Written only if the row is still as it was read: a "done" the customer clicks while this refresh
  // runs bumps `updatedAt`, so the refresh's stale write matches nothing and the click survives (N1).
  const updates = rows.flatMap((row) => {
    const update = updateFor(row, eligibleByKey.get(keyOf(row.kind, row.sourceRef)), context);
    return update === null
      ? []
      : [
          deps.prisma.actionItem.updateMany({
            where: { id: row.id, updatedAt: row.updatedAt },
            data: update,
          }),
        ];
  });
  const existing = new Set(rows.map((row) => keyOf(row.kind, row.sourceRef)));
  const created = selected
    .filter((candidate) => !existing.has(keyOf(candidate.kind, candidate.sourceRef)))
    .map((candidate) => newItemData(candidate, { id: site.id, accountId }, now));
  await deps.prisma.$transaction([
    ...updates,
    deps.prisma.actionItem.createMany({ data: created, skipDuplicates: true }),
  ]);
}

/**
 * Derives the site's actions and brings the stored items up to date, at most once per site per
 * 10 minutes in this process. Concurrent calls for one site share one run.
 */
export async function refreshActions(
  deps: SourceDeps,
  accountId: string,
  siteId: string,
): Promise<void> {
  const now = deps.now().getTime();
  const last = lastRefreshAt.get(siteId);
  if (last !== undefined && now - last < REFRESH_INTERVAL_MS && now >= last) return;
  const running = refreshing.get(siteId);
  if (running !== undefined) return running;
  const run = runRefresh(deps, accountId, siteId)
    .then(() => {
      lastRefreshAt.set(siteId, now);
    })
    .finally(() => {
      refreshing.delete(siteId);
    });
  refreshing.set(siteId, run);
  return run;
}

function reportRefreshError(
  deps: SourceDeps,
  error: unknown,
  context: { readonly accountId: string; readonly siteId: string },
): void {
  if (deps.onRefreshError !== undefined) {
    deps.onRefreshError(error, context);
    return;
  }
  stdoutLogger.warn('monitoring.actions-refresh-failed', {
    ...context,
    error: describeError(error),
  });
}

/**
 * Refresh that never fails its reader: a list, a digest or a report still has the stored items. The
 * failure is reported through `onRefreshError` (the stdout logger when there is none), and the site is left
 * alone for a minute so a broken source is not retried on every read.
 */
export async function refreshActionsSafely(
  deps: SourceDeps,
  accountId: string,
  siteId: string,
): Promise<void> {
  const now = deps.now().getTime();
  const failedAt = lastFailureAt.get(siteId);
  if (failedAt !== undefined && now >= failedAt && now - failedAt < REFRESH_FAILURE_BACKOFF_MS) {
    return;
  }
  try {
    await refreshActions(deps, accountId, siteId);
    lastFailureAt.delete(siteId);
  } catch (error) {
    lastFailureAt.set(siteId, now);
    reportRefreshError(deps, error, { accountId, siteId });
  }
}

/** Refresh for a reader that has no customer in front of it (digest, report): only with access. */
export async function refreshWhenAllowed(
  deps: SourceDeps,
  accountId: string,
  siteId: string,
): Promise<void> {
  try {
    const plan = await loadPlan(deps.prisma, accountId, deps.now(), deps.graceDays);
    if (plan.access.state !== 'none') await refreshActionsSafely(deps, accountId, siteId);
  } catch (error) {
    reportRefreshError(deps, error, { accountId, siteId });
  }
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

function iso(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

function visibleDraftKinds(
  kind: ActionKind,
  params: ActionParamMap,
  drafts: DraftAvailability,
): ActionItemView['draftKinds'] {
  const faqUsable = drafts.available && drafts.leftThisMonth > 0;
  return draftKindsFor(kind, params).filter((draftKind) => draftKind !== 'faq' || faqUsable);
}

function viewOf(
  row: ActionItem,
  now: Date,
  drafts: DraftAvailability,
  observations: Awaited<ReturnType<typeof loadImpactObservations>>,
): ActionItemView | null {
  const state = readItemState(row.paramsJson);
  const snapshot = snapshotAsOf(state.history, now);
  if (snapshot?.isRetired === true) return null;
  const kind = row.kind as ActionKind;
  const baseline = row.baselineJson === null ? null : readBaseline(JSON.parse(row.baselineJson));
  const status = row.status as ActionItemView['status'];
  const citations = Number(state.params.citations ?? 0);
  return {
    id: row.id,
    kind,
    severity: severityOfItem(kind, state.params),
    status,
    source: {
      type: SOURCE_TYPE[kind],
      date: snapshot?.openSince ?? row.createdAt.toISOString(),
    },
    params: state.params,
    evidence: kind === 'appear-in-directory' ? { citations, weeks: 4 } : null,
    link: kind === 'fix-scan-issue' ? `/scans/${String(state.params.scanId)}/issues` : null,
    draftKinds: visibleDraftKinds(kind, state.params, drafts),
    createdAt: row.createdAt.toISOString(),
    openSince: status === 'open' ? (snapshot?.openSince ?? row.createdAt.toISOString()) : null,
    doneAt: iso(row.doneAt),
    dismissedAt: status === 'dismissed' ? (snapshot?.dismissedAt ?? null) : null,
    resolvedAt: status === 'resolved' ? (snapshot?.resolvedAt ?? null) : null,
    notSeenInAnswersSince:
      status === 'done' && ANSWER_DEPENDENT_KINDS.has(kind) ? iso(row.doneAt) : null,
    impact:
      baseline !== null && row.doneAt !== null
        ? impactOf(baseline, observations, row.doneAt)
        : null,
  };
}

const STATUS_ORDER: Readonly<Record<string, number>> = {
  open: 0,
  done: 1,
  dismissed: 2,
  resolved: 3,
};

export interface ActionsListResult {
  readonly items: readonly ActionItemView[];
  readonly writable: boolean;
  readonly drafts: DraftAvailability;
  readonly displayTimeZone: string;
}

async function displayTimeZoneOf(prisma: PrismaClient, accountId: string): Promise<string> {
  const settings = await prisma.monitoringSettings.findUnique({
    where: { accountId },
    select: { timezone: true },
  });
  return settings?.timezone ?? 'UTC';
}

interface ParsedItem {
  readonly row: ActionItem;
  readonly state: ItemState;
}

function rankableOf({ row, state }: ParsedItem) {
  const kind = row.kind as ActionKind;
  return {
    kind,
    severity: severityOfItem(kind, state.params),
    ...rankKeysOf(kind, state.params),
    since: row.createdAt,
    sourceRef: row.sourceRef,
  };
}

/** Open items first in the pinned ranking (with the per-site caps), then done, dismissed, resolved. */
function shownOrder(rows: readonly ActionItem[]): ParsedItem[] {
  const parsed = rows.map((row) => ({ row, state: readItemState(row.paramsJson) }));
  const ordered = [...parsed].sort(
    (a, b) =>
      (STATUS_ORDER[a.row.status] ?? 9) - (STATUS_ORDER[b.row.status] ?? 9) ||
      compareRankable(rankableOf(a), rankableOf(b)),
  );
  const open = capRanked(
    ordered
      .filter((item) => item.row.status === 'open')
      .map((item) => ({ item, ...rankableOf(item) })),
  ).map((entry) => entry.item);
  return [...open, ...ordered.filter((item) => item.row.status !== 'open')];
}

export async function listActions(
  deps: SourceDeps,
  accountId: string,
  siteId: string,
): Promise<ActionsListResult> {
  const now = deps.now();
  const site = await findOwnSite(deps.prisma, accountId, siteId);
  const plan = await loadPlan(deps.prisma, accountId, now, deps.graceDays);
  // A site that no longer has access keeps the list it had; nothing is derived for it.
  if (plan.access.state !== 'none') await refreshActionsSafely(deps, accountId, site.id);
  const rows = await deps.prisma.actionItem.findMany({
    where: { monitoredSiteId: site.id, accountId },
  });
  const [drafts, displayTimeZone, observations] = await Promise.all([
    draftAvailability(deps, site.id),
    displayTimeZoneOf(deps.prisma, accountId),
    rows.some((row) => row.baselineJson !== null)
      ? loadImpactObservations(deps, accountId, site.id)
      : Promise.resolve([]),
  ]);
  const items = shownOrder(rows)
    .flatMap(({ row }) => {
      const view = viewOf(row, now, drafts, observations);
      return view === null ? [] : [view];
    })
    .slice(0, ACTION_LIST_LIMIT);
  return {
    items,
    writable: plan.access.state === 'active' || plan.access.state === 'grace',
    drafts,
    displayTimeZone,
  };
}

// ---------------------------------------------------------------------------
// The customer's writes
// ---------------------------------------------------------------------------

export type ActionCommand = 'done' | 'dismiss' | 'reopen';

const ALLOWED_FROM: Readonly<Record<ActionCommand, readonly string[]>> = {
  done: ['open'],
  dismiss: ['open'],
  reopen: ['done', 'dismissed'],
};
const TARGET_STATUS: Readonly<Record<ActionCommand, 'done' | 'dismissed' | 'open'>> = {
  done: 'done',
  dismiss: 'dismissed',
  reopen: 'open',
};

function baselineScope(row: ActionItem, params: ActionParamMap): ImpactScope {
  return row.kind === 'page-for-question' && typeof params.questionId === 'string'
    ? { kind: 'question', questionId: params.questionId }
    : { kind: 'headline' };
}

async function ownItem(
  prisma: PrismaClient,
  accountId: string,
  siteId: string,
  actionId: string,
): Promise<ActionItem> {
  const row = await prisma.actionItem.findFirst({
    where: { id: actionId, monitoredSiteId: siteId, accountId },
  });
  if (row === null) throw notFound('action not found');
  return row;
}

async function statusUpdateFor(
  deps: SourceDeps,
  accountId: string,
  row: ActionItem,
  command: ActionCommand,
  now: Date,
): Promise<ItemUpdate> {
  const state = readItemState(row.paramsJson);
  const target = TARGET_STATUS[command];
  const entry = {
    status: target,
    at: now.toISOString(),
    recordedAt: now.toISOString(),
    reason: 'customer' as const,
  };
  if (command === 'done') {
    const observations = await loadImpactObservations(deps, accountId, row.monitoredSiteId);
    const baseline = baselineOf(observations, now, baselineScope(row, state.params));
    return {
      status: target,
      doneAt: now,
      baselineJson: JSON.stringify(baseline),
      paramsJson: writeItemState(appendItemHistory(row, state, entry)),
    };
  }
  if (command === 'reopen') {
    const baseline =
      row.baselineJson === null ? undefined : (JSON.parse(row.baselineJson) as unknown);
    const next = appendItemHistory(row, state, {
      ...entry,
      ...paramsForOpenEntry(state.history, state.params),
      ...baselineForReopenEntry(state.history, baseline),
    });
    return { status: target, doneAt: null, baselineJson: null, paramsJson: writeItemState(next) };
  }
  return { status: target, paramsJson: writeItemState(appendItemHistory(row, state, entry)) };
}

/**
 * Marks an item done, dismissed or open again. Writes need access active or grace. A repeat of the
 * same command is a no-op; a command the item's status does not allow is a 409.
 */
export async function changeActionStatus(
  deps: SourceDeps,
  accountId: string,
  siteId: string,
  actionId: string,
  command: ActionCommand,
): Promise<ActionItem> {
  const now = deps.now();
  const site = await findOwnSite(deps.prisma, accountId, siteId);
  requireAccess(await loadPlan(deps.prisma, accountId, now, deps.graceDays));
  const row = await ownItem(deps.prisma, accountId, site.id, actionId);
  if (row.status === TARGET_STATUS[command]) return row;
  if (!ALLOWED_FROM[command].includes(row.status)) {
    throw conflict(
      'ACTION_STATUS_CONFLICT',
      `an action that is ${row.status} cannot be changed this way`,
    );
  }
  const data = await statusUpdateFor(deps, accountId, row, command, now);
  // The status in the filter keeps two quick clicks from writing two history entries.
  await deps.prisma.actionItem.updateMany({
    where: { id: row.id, status: row.status },
    data,
  });
  return ownItem(deps.prisma, accountId, site.id, actionId);
}

/** One item as the list shows it, for the answer to a write. */
export async function viewOfItem(
  deps: SourceDeps,
  accountId: string,
  siteId: string,
  row: ActionItem,
): Promise<ActionItemView | null> {
  const now = deps.now();
  const [drafts, observations] = await Promise.all([
    draftAvailability(deps, siteId),
    row.baselineJson === null
      ? Promise.resolve([])
      : loadImpactObservations(deps, accountId, siteId),
  ]);
  return viewOf(row, now, drafts, observations);
}
