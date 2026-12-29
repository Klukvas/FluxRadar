// The element ids keyboard focus is moved to on the subscription screen.

export const TITLE_ID = 'subscription-title';
export const INTRO_ID = 'subscription-intro';
export const LOAD_ERROR_ID = 'subscription-load-error';
export const CURRENT_HEADING_ID = 'subscription-current-heading';
export const NOTICE_ID = 'subscription-notice';
export const PLANS_HEADING_ID = 'subscription-plans-heading';
/** The extra-sites panel; an address ending in `#subscription-extra-sites` opens the screen on it. */
export const EXTRA_SITES_ANCHOR_ID = 'subscription-extra-sites';
export const EXTRA_SITES_HEADING_ID = 'subscription-extra-sites-heading';

export type ControlName =
  | 'subscribe'
  | 'continue'
  | 'abandon'
  | 'recheck'
  | 'resume'
  | 'portal'
  | 'plan-select'
  | 'plan-change'
  | 'plan-confirm'
  | 'plan-keep'
  | 'extra-units'
  | 'extra-apply'
  | 'extra-confirm'
  | 'extra-buy'
  | 'cancel'
  | 'cancel-confirm'
  | 'refund'
  | 'refund-confirm'
  | 'keep-confirm';

export type RegionName =
  | 'plan-confirm-group'
  | 'plan-result'
  | 'extra-result'
  | 'extra-confirm-group'
  | 'cancel-group'
  | 'refund-group'
  | 'refund-panel'
  | 'resume-result';

export const controlId = (name: ControlName): string => `subscription-${name}`;
export const regionId = (name: RegionName): string => `subscription-${name}`;
