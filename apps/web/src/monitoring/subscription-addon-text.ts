// What the extra-sites panel says about the add-on's own billing period. The add-on renews
// on its own date, so when the server knows it, the words name it; with no date they keep
// the general wording ("the end of the extra-sites billing period").

import { formatDate } from '../format-date';
import type { Language } from '../i18n';
import type { SubscriptionDetails } from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';

/**
 * The add-on's period end, formatted. Named only while the add-on is paid and the date is
 * still ahead: a past-due or lapsed add-on has no such date to promise, so the words stay
 * general. Null when the server did not state one either.
 */
export function addonEndDate(
  details: SubscriptionDetails,
  language: Language,
  now: number = Date.now(),
): string | null {
  const end = details.addonCurrentPeriodEnd ?? null;
  if (end === null) return null;
  const isPaid = details.addonStatus === 'active' || details.addonStatus === 'scheduled_cancel';
  return isPaid && new Date(end).getTime() > now ? formatDate(end, language) : null;
}

/**
 * The date the extra sites end when the plan moves down from Agency: their own period end
 * when it comes before the plan's, otherwise the plan date the confirm already names.
 */
export function addonEndBeforePlan(
  details: SubscriptionDetails,
  language: Language,
): string | null {
  const end = details.addonCurrentPeriodEnd ?? null;
  if (end === null || addonEndDate(details, language) === null) return null;
  const isBeforePlan = new Date(end).getTime() < new Date(details.currentPeriodEnd).getTime();
  return isBeforePlan ? formatDate(end, language) : null;
}

export function endingText(
  copy: SubscriptionCopy,
  details: SubscriptionDetails,
  language: Language,
): string {
  const date = addonEndDate(details, language);
  return date === null ? copy.extraSitesEnding : copy.extraSitesEndingOn(date);
}

export function pendingText(
  copy: SubscriptionCopy,
  details: SubscriptionDetails,
  language: Language,
  units: number,
): string {
  const date = addonEndDate(details, language);
  return date === null ? copy.extraSitesPending(units) : copy.extraSitesPendingOn(units, date);
}

export function decreaseNoteText(
  copy: SubscriptionCopy,
  details: SubscriptionDetails,
  language: Language,
): string {
  const date = addonEndDate(details, language);
  return date === null ? copy.extraSitesDecreaseNote : copy.extraSitesDecreaseNoteOn(date);
}

export function removeConfirmText(
  copy: SubscriptionCopy,
  details: SubscriptionDetails,
  language: Language,
): string {
  // The view carries no paid end for a past-due add-on (the period end Creem states may have
  // moved on a failed renewal), and the server ends an unpaid one at once: say so for every one.
  if (details.addonStatus === 'past_due') return copy.extraSitesRemoveConfirmLapsed;
  const date = addonEndDate(details, language);
  return date === null ? copy.extraSitesRemoveConfirm : copy.extraSitesRemoveConfirmOn(date);
}
