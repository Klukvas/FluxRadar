// Which drafts fit which action. Pinned here so the list and the draft routes agree:
// the list offers exactly these kinds, and a draft request for any other kind answers
// 409 DRAFT_KIND_NOT_APPLICABLE.

import type { ActionDraftKind, ActionKind } from '@fluxradar/contracts';

export type ActionParams = Readonly<Record<string, string | number>>;

/** The health finding kind a `fix-health` action stands for. */
export const STRUCTURED_DATA_FINDING_KIND = 'structured-data-missing';

/**
 * `faq` → page-for-question; `schema` → fix-health (structured-data-missing) or
 * page-for-question; `llms-txt` → add-llms-txt. Anything else has no draft.
 */
export function draftKindsFor(kind: ActionKind, params: ActionParams): readonly ActionDraftKind[] {
  switch (kind) {
    case 'page-for-question':
      return ['faq', 'schema'];
    case 'fix-health':
      return params.findingKind === STRUCTURED_DATA_FINDING_KIND ? ['schema'] : [];
    case 'add-llms-txt':
      return ['llms-txt'];
    case 'fix-scan-issue':
    case 'appear-in-directory':
      return [];
  }
}

export function isDraftKindApplicable(
  kind: ActionKind,
  params: ActionParams,
  draftKind: ActionDraftKind,
): boolean {
  return draftKindsFor(kind, params).includes(draftKind);
}
