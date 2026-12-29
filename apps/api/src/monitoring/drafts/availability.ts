// Whether drafts work for a site, and how many FAQ slots are left this service month.
// The action list calls it: `draftKinds` loses `faq` when no slot is left, and the web hides
// the draft dialog when drafts do not work at all.
//
// Schema and llms.txt drafts are free, so they work whenever the site is on and the plan has
// access. FAQ drafts also need money: none in grace (unpaid time never creates spend) and none
// while the draft model fails the bound check (draft-deps.ts).

import { allowsMonthlyWork } from '../../subscriptions/access.ts';
import type { ActionReadDeps } from '../actions/top-actions.ts';
import { loadPlan, monthKeyOf, serviceMonthEnd } from '../questions/store.ts';
import { FAQ_DRAFTS_PER_SERVICE_MONTH, usedDraftSlots } from './draft-slots.ts';

export interface DraftAvailability {
  /** Drafts work for this site at all. */
  readonly available: boolean;
  /** FAQ slots left, 0-10; the deterministic drafts are free. */
  readonly leftThisMonth: number;
  /** The next service month's start when no FAQ slot is left. */
  readonly nextSlotDate: string | null;
}

const UNAVAILABLE: DraftAvailability = { available: false, leftThisMonth: 0, nextSlotDate: null };
const FREE_DRAFTS_ONLY: DraftAvailability = {
  available: true,
  leftThisMonth: 0,
  nextSlotDate: null,
};

/**
 * FAQ drafts count only when the reader was told they work (`deps.faqDraftsEnabled`, built from the
 * same runtime plan as the draft routes); a reader that was told nothing offers the free drafts only.
 */
export function draftAvailability(
  deps: ActionReadDeps,
  siteId: string,
): Promise<DraftAvailability> {
  return draftAvailabilityFor(deps, siteId, { faqEnabled: deps.faqDraftsEnabled === true });
}

/** The same, with the bound check's answer handed in. */
export async function draftAvailabilityFor(
  deps: ActionReadDeps,
  siteId: string,
  options: { readonly faqEnabled: boolean },
): Promise<DraftAvailability> {
  const site = await deps.prisma.monitoredSite.findUnique({
    where: { id: siteId },
    select: { accountId: true, domain: true, status: true },
  });
  if (site === null || site.status !== 'active') return UNAVAILABLE;
  const now = deps.now();
  const plan = await loadPlan(deps.prisma, site.accountId, now, deps.graceDays);
  if (plan.subscription === null || plan.access.state === 'none') return UNAVAILABLE;
  if (!options.faqEnabled || !allowsMonthlyWork(plan.access)) return FREE_DRAFTS_ONLY;
  const used = await usedDraftSlots(deps.prisma, {
    accountId: site.accountId,
    domain: site.domain,
    serviceMonth: monthKeyOf(plan.subscription, now),
  });
  const left = Math.max(0, FAQ_DRAFTS_PER_SERVICE_MONTH - used);
  return {
    available: true,
    leftThisMonth: left,
    nextSlotDate: left === 0 ? serviceMonthEnd(plan.subscription, now).toISOString() : null,
  };
}
