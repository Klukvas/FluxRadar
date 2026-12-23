// "What to fix" items and drafts. Filled in by the actions package.

export const ACTION_ITEM_STATUSES = ['open', 'done', 'dismissed'] as const;
export type ActionItemStatus = (typeof ACTION_ITEM_STATUSES)[number];

export const ACTION_DRAFT_KINDS = ['faq', 'schema', 'llms-txt'] as const;
export type ActionDraftKind = (typeof ACTION_DRAFT_KINDS)[number];
