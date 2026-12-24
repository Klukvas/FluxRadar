// Whether drafts work for a site, and how many FAQ slots are left this service month.
// Stub: the drafts package fills it in. The action list calls it, so until then every
// list reports drafts as unavailable and the web hides the draft dialog.
/* eslint-disable @typescript-eslint/no-unused-vars -- stub signatures pinned for the owning package to fill in */

import type { ActionReadDeps } from '../actions/top-actions.ts';

export interface DraftAvailability {
  /** Drafts work for this site at all. */
  readonly available: boolean;
  /** FAQ slots left, 0-10; the deterministic drafts are free. */
  readonly leftThisMonth: number;
  /** The next service month's start when no FAQ slot is left. */
  readonly nextSlotDate: string | null;
}

export function draftAvailability(
  _deps: ActionReadDeps,
  _siteId: string,
): Promise<DraftAvailability> {
  return Promise.resolve({ available: false, leftThisMonth: 0, nextSlotDate: null });
}
