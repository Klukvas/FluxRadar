// What the weekly digest and the monthly PDF read from the action list.
// Stub: the actions package replaces the bodies and keeps these shapes. Until then every
// list is empty and a title is the kind itself, so nothing here can send or print a claim.
/* eslint-disable @typescript-eslint/no-unused-vars -- stub signatures pinned for the owning package to fill in */

import type { PrismaClient } from '@prisma/client';
import type { ActionItemStatus } from '@fluxradar/contracts';

export type ActionKind =
  'fix-health' | 'add-llms-txt' | 'fix-scan-issue' | 'appear-in-directory' | 'page-for-question';

/** The stored statuses, plus `resolved`: an item whose fix a later check proved. */
export type ActionSummaryStatus = ActionItemStatus | 'resolved';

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

export type ActionLanguage = 'en' | 'uk' | 'ru';

/**
 * Refreshes (throttled) and returns the account's open items in the pinned ranking: new or
 * changed first, then kind order, then severity, evidence and age; at most `limit`.
 */
export function topActionsForDigest(
  _deps: ActionReadDeps,
  _accountId: string,
  _limit: number,
): Promise<readonly ActionSummary[]> {
  return Promise.resolve([]);
}

/**
 * Open at month end, done and resolved within the service month, rebuilt from
 * paramsJson.history as of serviceMonth.end. Never refreshes for a past month.
 */
export function actionsForReport(
  _deps: ActionReadDeps,
  _siteId: string,
  _serviceMonth: { readonly start: Date; readonly end: Date },
): Promise<{
  readonly open: readonly ActionSummary[];
  readonly done: readonly ActionSummary[];
  readonly resolved: readonly ActionSummary[];
}> {
  return Promise.resolve({ open: [], done: [], resolved: [] });
}

/** Title in the account's language; the stub returns the kind. */
export function actionTitle(
  action: Pick<ActionSummary, 'kind' | 'params'>,
  _language: ActionLanguage,
): string {
  return action.kind;
}

/** One-sentence description for the PDF; the stub returns ''. The digest shows titles only. */
export function actionDescription(
  _action: Pick<ActionSummary, 'kind' | 'params'>,
  _language: ActionLanguage,
): string {
  return '';
}
