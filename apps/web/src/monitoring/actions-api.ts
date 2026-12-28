// What the actions panel asks the monitoring API, and the small pure functions that
// turn what comes back into what the panel groups and shows.
//
// The web app does not depend on the contracts package, so these shapes mirror
// monitoring-actions.ts there by hand (interface G of the package plan), the same
// way dashboard-api.ts does. The API's own sample files are the reference payloads.

import { apiRequest } from '../api';
import type { WeekRange } from './dashboard-api';

export const ACTION_DRAFT_KINDS = ['faq', 'schema', 'llms-txt'] as const;
export type ActionDraftKind = (typeof ACTION_DRAFT_KINDS)[number];
export type ActionKind =
  'fix-health' | 'add-llms-txt' | 'fix-scan-issue' | 'appear-in-directory' | 'page-for-question';
export type ActionStatus = 'open' | 'done' | 'dismissed' | 'resolved';
export type ActionSeverity = 'critical' | 'warning' | 'info';
export type ActionSourceType = 'health' | 'grant-scan' | 'answers' | 'questions';
export type ActionCommand = 'done' | 'dismiss' | 'reopen';

export const SEVERITIES: readonly ActionSeverity[] = ['critical', 'warning', 'info'];

export interface ActionImpactView {
  readonly baseline: {
    readonly share: number | null;
    readonly answered: number;
    readonly window: WeekRange | null;
  };
  readonly after: {
    readonly share: number | null;
    readonly answered: number;
    readonly window: WeekRange | null;
    readonly weeks: number;
  } | null;
  readonly scope: 'headline' | 'question';
}

export interface ActionItemView {
  readonly id: string;
  readonly kind: ActionKind;
  readonly severity: ActionSeverity;
  readonly status: ActionStatus;
  readonly source: { readonly type: ActionSourceType; readonly date: string | null };
  readonly params: Readonly<Record<string, string | number>>;
  readonly evidence: { readonly citations: number; readonly weeks: 4 } | null;
  readonly link: string | null;
  readonly draftKinds: readonly ActionDraftKind[];
  readonly createdAt: string;
  readonly openSince: string | null;
  readonly doneAt: string | null;
  /** When the customer dismissed it. Left out by a server that does not say; no date is shown then. */
  readonly dismissedAt?: string | null;
  readonly resolvedAt: string | null;
  readonly notSeenInAnswersSince: string | null;
  readonly impact: ActionImpactView | null;
}

export interface ActionsListResponse {
  readonly items: readonly ActionItemView[];
  readonly writable: boolean;
  readonly draftsAvailable: boolean;
  readonly draftsLeftThisMonth: number;
  readonly nextDraftSlotDate: string | null;
  readonly displayTimeZone: string;
}

export interface ActionDraftView {
  readonly id: string;
  readonly kind: ActionDraftKind;
  readonly contentText: string;
  readonly createdAt: string;
  readonly modelId: string;
}

function actionsPath(siteId: string): string {
  return `/monitoring/sites/${encodeURIComponent(siteId)}/actions`;
}

export function loadActions(siteId: string): Promise<ActionsListResponse> {
  return apiRequest<ActionsListResponse>(actionsPath(siteId));
}

/** Done, dismiss or reopen: the answer is the changed item as the list shows it. */
export function changeAction(
  siteId: string,
  actionId: string,
  command: ActionCommand,
): Promise<ActionItemView> {
  return apiRequest<ActionItemView>(
    `${actionsPath(siteId)}/${encodeURIComponent(actionId)}/${command}`,
    { method: 'POST', body: JSON.stringify({}) },
  );
}

export function createDraft(
  siteId: string,
  actionId: string,
  kind: ActionDraftKind,
): Promise<ActionDraftView> {
  return apiRequest<ActionDraftView>(
    `${actionsPath(siteId)}/${encodeURIComponent(actionId)}/drafts`,
    { method: 'POST', body: JSON.stringify({ kind }) },
  );
}

/** The answer of another endpoint (or a half-written one) is not a list the panel can draw. */
export function isActionsList(value: unknown): value is ActionsListResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<ActionsListResponse>;
  return (
    Array.isArray(candidate.items) &&
    typeof candidate.writable === 'boolean' &&
    typeof candidate.displayTimeZone === 'string'
  );
}

function openedAt(item: ActionItemView): number {
  const time = Date.parse(item.openSince ?? item.createdAt);
  return Number.isNaN(time) ? 0 : time;
}

/** The open items of one severity, the ones opened or reopened most recently first. */
export function openItemsOf(
  items: readonly ActionItemView[],
  severity: ActionSeverity,
): readonly ActionItemView[] {
  return items
    .filter((item) => item.status === 'open' && item.severity === severity)
    .map((item, index) => ({ item, index }))
    .sort((a, b) => openedAt(b.item) - openedAt(a.item) || a.index - b.index)
    .map(({ item }) => item);
}

/** How many open items stay in view; the rest sit behind a disclosure so the dashboard below stays reachable. */
export const OPEN_ITEMS_SHOWN = 3;

/** Every open item in the order the panel ranks them: severity first, then the most recently opened. */
export function rankedOpenItems(items: readonly ActionItemView[]): readonly ActionItemView[] {
  return SEVERITIES.flatMap((severity) => openItemsOf(items, severity));
}

export interface SeverityGroup {
  readonly severity: ActionSeverity;
  readonly items: readonly ActionItemView[];
}

/** Ranked items cut into runs of one severity, keeping their order. */
export function severityGroupsOf(ranked: readonly ActionItemView[]): readonly SeverityGroup[] {
  return SEVERITIES.map((severity) => ({
    severity,
    items: ranked.filter((item) => item.severity === severity),
  })).filter((group) => group.items.length > 0);
}

/** What the disclosure folds away: done, dismissed and resolved, in the order the API sent them. */
export function closedItemsOf(items: readonly ActionItemView[]): readonly ActionItemView[] {
  return items.filter((item) => item.status !== 'open');
}

/** One item replaced by its answered view; the order of the list is kept. */
export function withChangedItem(
  items: readonly ActionItemView[],
  changed: ActionItemView,
): readonly ActionItemView[] {
  return items.map((item) => (item.id === changed.id ? changed : item));
}

const SCAN_ISSUES_LINK = /^\/scans\/([^/?#]+)\/issues$/;

/**
 * The scan an issue item points at, only from the shape the API issues. That path is the API's
 * JSON route, not a page of the web app, so it is never made into a link: the panel keeps the
 * id for the in-app navigation that comes later.
 */
export function scanIdOfLink(link: string | null): string | null {
  const match = link === null ? null : SCAN_ISSUES_LINK.exec(link);
  return match?.[1] ?? null;
}

/** The draft buttons of an item: its kinds, FAQ only while a slot is left. */
export function draftKindsToOffer(
  item: ActionItemView,
  list: Pick<ActionsListResponse, 'draftsAvailable' | 'draftsLeftThisMonth' | 'writable'>,
): readonly ActionDraftKind[] {
  if (!list.draftsAvailable || !list.writable) return [];
  if (item.status !== 'open' && item.status !== 'done') return [];
  return item.draftKinds.filter((kind) => kind !== 'faq' || list.draftsLeftThisMonth > 0);
}
