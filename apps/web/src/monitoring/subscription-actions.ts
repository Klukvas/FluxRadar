// What the panels of a live subscription can ask the screen to do. The screen runs each
// one, says what went wrong next to the control that asked, and moves focus.

import type { SubscriptionTier } from './subscription-api';

export interface CurrentActions {
  readonly changePlan: (tier: SubscriptionTier) => void;
  readonly setExtraSites: (units: number) => void;
  readonly buyExtraSites: (units: number) => void;
  readonly continuePayment: (url: string) => void;
  /** Reads the subscription again while a payment is being confirmed. */
  readonly recheck: () => void;
  readonly abandonCheckout: () => void;
  readonly cancel: () => void;
  readonly resume: () => void;
  readonly refund: () => void;
  readonly openPortal: () => void;
}
