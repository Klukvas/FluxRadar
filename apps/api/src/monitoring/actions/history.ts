// The status history of an action item, kept in ActionItem.paramsJson next to the params
// (D-C59, S4). No migration: the column already holds JSON.
//
// Pure: it reads and appends entries and rebuilds what an item looked like at a date, so a
// past month's report is unchanged by anything that happens later. It never reads the clock.

import type { ActionHistoryEntry, ActionSummaryStatus } from './top-actions.ts';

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
 * The longest history an item keeps. A source that flaps (resolved, back, resolved, back) adds two
 * entries a time, and the column is read whole on every list, so the oldest entries go first. Two
 * entries a week for a year is about 104: this leaves room for that and a margin, and a month older
 * than the reports' own retention can no longer be asked for.
 */
export const MAX_HISTORY_ENTRIES = 200;

/** A new state with the entry appended (the oldest entries dropped past the cap); the argument is never changed. */
export function appendHistory(state: ItemState, entry: ActionHistoryEntry): ItemState {
  const history = [...state.history, entry];
  return {
    params: state.params,
    history: history.length > MAX_HISTORY_ENTRIES ? history.slice(-MAX_HISTORY_ENTRIES) : history,
  };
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
