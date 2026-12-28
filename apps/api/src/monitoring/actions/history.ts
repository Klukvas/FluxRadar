// The status history of an action item, kept in ActionItem.paramsJson next to the params
// (D-C59, S4). No migration: the column already holds JSON.
//
// Pure: it reads and appends entries and rebuilds what an item looked like at a date, so a
// past month's report is unchanged by anything that happens later. It never reads the clock.

import { EVIDENCE_KEPT_DAYS, MONTH_FINAL_AFTER_DAYS } from '../retention-windows.ts';
import type { ActionHistoryEntry, ActionSummaryStatus } from './top-actions.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

export type ActionParamValue = string | number;
export type ActionParamMap = Readonly<Record<string, ActionParamValue>>;

const HISTORY_KEY = 'history';
const STATUSES: readonly ActionSummaryStatus[] = ['open', 'done', 'dismissed', 'resolved'];
const REASONS: readonly NonNullable<ActionHistoryEntry['reason']>[] = [
  'retired',
  'source-returned',
  'customer',
];

export interface ItemState {
  /** Plain values only: what the web and the digest render titles from. */
  readonly params: ActionParamMap;
  readonly history: readonly ActionHistoryEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toParamMap(raw: unknown): ActionParamMap | undefined {
  if (!isRecord(raw)) return undefined;
  const params: Record<string, ActionParamValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' || typeof value === 'number') params[key] = value;
  }
  return params;
}

function toEntry(raw: unknown): ActionHistoryEntry | null {
  if (!isRecord(raw)) return null;
  const { status, at, evidenceRunId, reason, baseline, recordedAt } = raw;
  const storedParams = toParamMap(raw.params);
  if (typeof status !== 'string' || !(STATUSES as readonly string[]).includes(status)) return null;
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return null;
  return {
    status: status as ActionSummaryStatus,
    at,
    ...(typeof evidenceRunId === 'string' ? { evidenceRunId } : {}),
    ...(typeof reason === 'string' && (REASONS as readonly string[]).includes(reason)
      ? { reason: reason as NonNullable<ActionHistoryEntry['reason']> }
      : {}),
    ...(baseline === undefined ? {} : { baseline }),
    ...(typeof recordedAt === 'string' && !Number.isNaN(Date.parse(recordedAt))
      ? { recordedAt }
      : {}),
    ...(storedParams === undefined ? {} : { params: storedParams }),
  };
}

/** The params and history of a stored row; a damaged column reads as empty rather than throwing. */
export function readItemState(paramsJson: string): ItemState {
  let raw: unknown;
  try {
    raw = JSON.parse(paramsJson);
  } catch {
    return { params: {}, history: [] };
  }
  if (!isRecord(raw)) return { params: {}, history: [] };
  const params: Record<string, ActionParamValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key !== HISTORY_KEY && (typeof value === 'string' || typeof value === 'number')) {
      params[key] = value;
    }
  }
  const stored = raw[HISTORY_KEY];
  const history = Array.isArray(stored)
    ? stored.flatMap((entry) => {
        const parsed = toEntry(entry);
        return parsed === null ? [] : [parsed];
      })
    : [];
  return { params, history };
}

export function writeItemState(state: ItemState): string {
  return JSON.stringify({ ...state.params, [HISTORY_KEY]: state.history });
}

/**
 * How long an entry stays readable by a month's report. A month can be reported only while its
 * evidence is kept, so an entry's evidence date (`at`) needs 365 days at most. The 7 days that a
 * month takes to become final are for `recordedAt`: a report still reads what was written up to a
 * week after the month's end. An entry counts from when it became known (`knownAtOf`), the later
 * of the two.
 */
const HISTORY_KEPT_MS = (EVIDENCE_KEPT_DAYS + MONTH_FINAL_AFTER_DAYS) * DAY_MS;

/**
 * A high safety bound on the history of one item, not a retention rule. A source that flaps adds two
 * entries a time and the column is read whole on every list, but two entries a week for a year is
 * about 104: this is ten times that. Age decides what goes (`HISTORY_KEPT_MS`); only a pathological
 * item reaches the bound, and then the oldest entries go with the same carry-in as by age.
 */
export const MAX_HISTORY_ENTRIES = 1000;

/**
 * What the entries before a cut must leave behind so a later snapshot reads the same: the entry
 * that was last (the status carried into the kept part), the last `open` (openSince), the last
 * `done` (doneAt) and the last one with a baseline (the impact comparison). Indexes into `prefix`.
 */
function carryInIndexes(prefix: readonly ActionHistoryEntry[]): ReadonlySet<number> {
  const lastIndexWhere = (matches: (entry: ActionHistoryEntry) => boolean): number =>
    prefix.findLastIndex(matches);
  const indexes = [
    prefix.length - 1,
    lastIndexWhere((entry) => entry.status === 'open'),
    lastIndexWhere((entry) => entry.status === 'done'),
    lastIndexWhere((entry) => entry.baseline !== undefined),
  ];
  return new Set(indexes.filter((index) => index >= 0));
}

/**
 * Drops the first `count` entries except their carry-in. The last params stored in what was
 * dropped move onto the first kept `open` entry that carries none, so a past month still ranks and
 * renders from its snapshot and never from the current params (D-C70). The argument is never changed.
 */
function dropOldest(
  history: readonly ActionHistoryEntry[],
  count: number,
): readonly ActionHistoryEntry[] {
  const carryIn = carryInIndexes(history.slice(0, count));
  if (carryIn.size >= count) return history;
  let inheritedParams: ActionParamMap | undefined;
  let isFirstOpenSeen = false;
  const kept: ActionHistoryEntry[] = [];
  history.forEach((entry, index) => {
    if (index < count && !carryIn.has(index)) {
      if (entry.params !== undefined) inheritedParams = entry.params;
      return;
    }
    const isFirstOpen = entry.status === 'open' && !isFirstOpenSeen;
    if (isFirstOpen) isFirstOpenSeen = true;
    kept.push(
      isFirstOpen && entry.params === undefined && inheritedParams !== undefined
        ? { ...entry, params: inheritedParams }
        : entry,
    );
  });
  return kept;
}

/**
 * The entries to keep as of `nowMs`: nothing a still-reportable month reads is dropped. `onBoundHit`
 * is told when the safety bound, not age, had to cut entries.
 */
function trimHistory(
  history: readonly ActionHistoryEntry[],
  nowMs: number,
  onBoundHit: (() => void) | undefined,
): readonly ActionHistoryEntry[] {
  const cutoff = nowMs - HISTORY_KEPT_MS;
  const firstRecent = history.findIndex((entry) => knownAtOf(entry) >= cutoff);
  const byAge = dropOldest(history, firstRecent === -1 ? history.length : firstRecent);
  if (byAge.length <= MAX_HISTORY_ENTRIES) return byAge;
  onBoundHit?.();
  return dropOldest(byAge, byAge.length - MAX_HISTORY_ENTRIES);
}

/**
 * A new state with the entry appended and what no month can read any more trimmed off (see
 * `trimHistory`); the argument is never changed. "Now" is the entry's own `recordedAt`: this file
 * never reads the clock. `onBoundHit` runs when the safety bound cut entries: a flapping item the
 * owner should look at, not a retention rule at work.
 */
export function appendHistory(
  state: ItemState,
  entry: ActionHistoryEntry,
  onBoundHit?: () => void,
): ItemState {
  return {
    params: state.params,
    history: trimHistory([...state.history, entry], recordedAtOf(entry), onBoundHit),
  };
}

/**
 * The `baseline` a reopen entry should carry: the one the item was marked done with, unless the
 * newest baseline stored in the history is the same (a reader falls back to it, so the entry says
 * no less). Keeps an item that is marked done and reopened again from copying one baseline into
 * every cycle.
 */
export function baselineForReopenEntry(
  history: readonly ActionHistoryEntry[],
  baseline: unknown,
): { readonly baseline?: unknown } {
  if (baseline === undefined) return {};
  const [lastStored] = storedBaselines(history);
  return lastStored !== undefined && JSON.stringify(lastStored) === JSON.stringify(baseline)
    ? {}
    : { baseline };
}

/**
 * The `params` an `open` entry should carry: the params when they differ from the last ones stored
 * in the history, nothing when they are the same (a reader falls back to the last stored snapshot,
 * so the entry says no less). Keeps a flapping item from copying its params into every entry.
 */
export function paramsForOpenEntry(
  history: readonly ActionHistoryEntry[],
  params: ActionParamMap,
): { readonly params?: ActionParamMap } {
  const lastStored = [...history].reverse().find((entry) => entry.params !== undefined)?.params;
  return lastStored !== undefined && sameParams(lastStored, params) ? {} : { params };
}

export function withParams(state: ItemState, params: ActionParamMap): ItemState {
  return { params, history: state.history };
}

export function sameParams(a: ActionParamMap, b: ActionParamMap): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => a[key] === b[key]);
}

export interface ItemSnapshot {
  readonly status: ActionSummaryStatus;
  /** The last time the customer marked it done, whatever happened after. */
  readonly doneAt: string | null;
  /**
   * Only while the status is `dismissed`: the latest dismissal. Read from the last entry, the one
   * trimming always keeps, so it cannot fall back to an older dismissal.
   */
  readonly dismissedAt: string | null;
  /** Only while the status is `resolved`: the finishedAt of the check that proved the fix. */
  readonly resolvedAt: string | null;
  /** Resolved because its question or page went away: never shown as fixed, never listed. */
  readonly isRetired: boolean;
  /** The last time the item became open. */
  readonly openSince: string | null;
  /** The latest `max(at, recordedAt)` of any entry that changed anything, for "new or changed". */
  readonly lastChangeAt: string | null;
  /**
   * The params stored with the last `open` entry that carries them; null for an item written before
   * they were stored. What a finished month ranks and renders from (D-C70).
   */
  readonly openParams: ActionParamMap | null;
}

export interface SnapshotOptions {
  /** Entries recorded after this are ignored; an entry without `recordedAt` counts as recorded at `at`. */
  readonly recordedUntil?: Date;
}

/** When the entry was written; for an entry from before `recordedAt` existed, its evidence date. */
export function recordedAtOf(entry: ActionHistoryEntry): number {
  return Date.parse(entry.recordedAt ?? entry.at);
}

/**
 * When the entry became known: the later of its evidence date and the day it was written. A reopen
 * dated by an old first sighting was still news on the day it was written.
 */
function knownAtOf(entry: ActionHistoryEntry): number {
  return Math.max(Date.parse(entry.at), recordedAtOf(entry));
}

/**
 * What the item was at `asOf`: the last entry at or before it, in the order they were written
 * (a resolution carries the proving check's time, which can precede the entry before it).
 * `recordedUntil` also drops entries written after that moment (D-C70). Null when no entry is left.
 */
export function snapshotAsOf(
  history: readonly ActionHistoryEntry[],
  asOf: Date,
  options: SnapshotOptions = {},
): ItemSnapshot | null {
  const limit = asOf.getTime();
  const recordedLimit = options.recordedUntil?.getTime() ?? Number.POSITIVE_INFINITY;
  const seen = history.filter(
    (entry) => Date.parse(entry.at) <= limit && recordedAtOf(entry) <= recordedLimit,
  );
  const last = seen[seen.length - 1];
  if (last === undefined) return null;
  const lastOf = (status: ActionSummaryStatus): ActionHistoryEntry | undefined =>
    [...seen].reverse().find((entry) => entry.status === status);
  return {
    status: last.status,
    doneAt: lastOf('done')?.at ?? null,
    dismissedAt: last.status === 'dismissed' ? last.at : null,
    resolvedAt: last.status === 'resolved' ? last.at : null,
    isRetired: last.status === 'resolved' && last.reason === 'retired',
    openSince: lastOf('open')?.at ?? null,
    openParams:
      [...seen].reverse().find((entry) => entry.status === 'open' && entry.params !== undefined)
        ?.params ?? null,
    lastChangeAt: seen.reduce<string | null>((latest, entry) => {
      const known = knownAtOf(entry);
      return latest === null || known > Date.parse(latest) ? new Date(known).toISOString() : latest;
    }, null),
  };
}

/** The baseline a `done` entry or the reopen that followed it stored, newest first. */
export function storedBaselines(history: readonly ActionHistoryEntry[]): readonly unknown[] {
  return [...history]
    .reverse()
    .flatMap((entry) => (entry.baseline === undefined ? [] : [entry.baseline]));
}
