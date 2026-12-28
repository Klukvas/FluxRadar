// "What to fix" items and drafts: the action list of a monitored site (interface G).
//
// The API derives the list lazily from health findings, grant-scan issues, the
// directories the answers cite and the priority questions. The web renders titles
// from its own copy by kind and params. Nothing here carries answer text, an
// engine-written excerpt or a competitor's name.
//
// Dates: the history of an item opened, resolved or reopened by a check is dated by that check's
// own finish time (a health run, a grant scan or an answers run), never by the refresh that noticed
// it. `source.date`, `openSince` and `resolvedAt` follow from those. The exceptions are the ones a
// check cannot date: an item retired because its question or page went away is dated by the refresh
// that retired it, and the customer's done, dismiss and reopen are dated by the click.
//
// Each history entry also records when it was written. A finished month's report is final 7 days
// after the month ends: until then a check of that month recorded late can still change it, and
// after that nothing recorded later does (D-C70).

import { z } from 'zod';

import { weekRangeSchema } from './monitoring-results.js';

/** `resolved` is set by a later check that proved the fix; `done` and `dismissed` are the customer's. */
export const ACTION_ITEM_STATUSES = ['open', 'done', 'dismissed', 'resolved'] as const;
export type ActionItemStatus = (typeof ACTION_ITEM_STATUSES)[number];

export const ACTION_KINDS = [
  'fix-health',
  'add-llms-txt',
  'fix-scan-issue',
  'appear-in-directory',
  'page-for-question',
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export const ACTION_DRAFT_KINDS = ['faq', 'schema', 'llms-txt'] as const;
export type ActionDraftKind = (typeof ACTION_DRAFT_KINDS)[number];

/** The list is capped, so one response stays small whatever the history. */
export const ACTION_LIST_MAX_ITEMS = 100;

export const ACTION_SEVERITIES = ['critical', 'warning', 'info'] as const;
export type ActionSeverity = (typeof ACTION_SEVERITIES)[number];

const shareSchema = z.number().min(0).max(1).nullable();
const count = z.number().int().nonnegative();
const isoTimestamp = z.string().datetime();

export const actionImpactViewSchema = z.strictObject({
  /** The 4 ISO weeks ending before doneAt (P1). */
  baseline: z.strictObject({
    share: shareSchema,
    answered: count,
    window: weekRangeSchema.nullable(),
  }),
  /** Only weeks whose run started after doneAt; null until at least 2 such weeks. Shown as "N weeks after". */
  after: z
    .strictObject({
      share: shareSchema,
      answered: count,
      window: weekRangeSchema.nullable(),
      weeks: z.number().int().min(2),
    })
    .nullable(),
  scope: z.enum(['headline', 'question']),
});
export type ActionImpactView = z.infer<typeof actionImpactViewSchema>;

export const actionItemViewSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(ACTION_KINDS),
  severity: z.enum(ACTION_SEVERITIES),
  status: z.enum(ACTION_ITEM_STATUSES),
  source: z.strictObject({
    type: z.enum(['health', 'grant-scan', 'answers', 'questions']),
    /** When the evidence first showed the source: a run's or scan's finish time. */
    date: isoTimestamp.nullable(),
  }),
  /** The web renders titles from its own copy by kind + params; `scanId` for fix-scan-issue. */
  params: z.record(z.string(), z.union([z.string(), z.number()])),
  /**
   * Directories: "cited in N answers in the last 4 weeks". `citations` is the number of answers that
   * cite the directory (the most any one of its hosts had, never a sum across subdomains), so one
   * answer is counted once however many of its links point there.
   */
  evidence: z.strictObject({ citations: count, weeks: z.literal(4) }).nullable(),
  /** fix-scan-issue: '/scans/<scanId>/issues'. */
  link: z.string().nullable(),
  /** `draftKindsFor`, minus 'faq' when FAQ drafts are unavailable or used up. */
  draftKinds: z.array(z.enum(ACTION_DRAFT_KINDS)),
  createdAt: isoTimestamp,
  /** "open since <date>". */
  openSince: isoTimestamp.nullable(),
  doneAt: isoTimestamp.nullable(),
  /** "Dismissed on <date>"; a server that does not send it shows the status with no date. */
  dismissedAt: isoTimestamp.nullable().optional(),
  /** The finishedAt of the check that proved the fix. */
  resolvedAt: isoTimestamp.nullable(),
  /** Answer-dependent kinds once done: "not yet seen in answers since <date>". */
  notSeenInAnswersSince: isoTimestamp.nullable(),
  impact: actionImpactViewSchema.nullable(),
});
export type ActionItemView = z.infer<typeof actionItemViewSchema>;

export const actionsListResponseSchema = z.strictObject({
  /** At most 100; an empty list renders the empty state. */
  items: z.array(actionItemViewSchema).max(ACTION_LIST_MAX_ITEMS),
  /** Access is active or in grace; false hides Done / Dismiss / Reopen. */
  writable: z.boolean(),
  draftsAvailable: z.boolean(),
  /** FAQ drafts left this service month, 0-10. */
  draftsLeftThisMonth: z.number().int().min(0).max(10),
  nextDraftSlotDate: isoTimestamp.nullable(),
  displayTimeZone: z.string().min(1),
});
export type ActionsListResponse = z.infer<typeof actionsListResponseSchema>;

export const actionDraftViewSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(ACTION_DRAFT_KINDS),
  contentText: z.string(),
  createdAt: isoTimestamp,
  modelId: z.string(),
});
export type ActionDraftView = z.infer<typeof actionDraftViewSchema>;

/** The body of a draft request: which kind of draft to write for the action. */
export const draftRequestSchema = z.strictObject({ kind: z.enum(ACTION_DRAFT_KINDS) });
export type DraftRequest = z.infer<typeof draftRequestSchema>;
