// The shape of the subscription screen's words; each language fills it in.

import type { NoticeProvider } from './subscription-copy-providers';
import type {
  SubscriptionBillingPeriod,
  SubscriptionStatus,
  SubscriptionTier,
} from './subscription-api';

export interface SubscriptionCopy {
  readonly windowTitle: string;
  readonly pageTitle: string;
  readonly backToSites: string;
  /** The lead text, one per situation: choosing a plan, managing one, or starting again. */
  readonly introNew: string;
  readonly introManage: string;
  readonly introEnded: string;
  /** A paused subscription the server lets the customer resume: no plan to pick. */
  readonly introPaused: string;
  /** A payment was started and not finished. */
  readonly introOpenCheckout: string;
  /** Before the subscription is known (loading) or when it could not be read. */
  readonly introUnknown: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly loadRateLimited: string;
  readonly retry: string;
  readonly dismiss: string;
  readonly genericError: string;
  /** The look at a payment just made failed: it says nothing about a charge either way. */
  readonly recheckFailed: string;
  /** A plan or extra-sites change whose result is not known: never "nothing was charged". */
  readonly changeUnconfirmed: string;
  /** The server sent a link that is not a Creem page: nothing is opened. */
  readonly unsafeLink: string;
  readonly errors: Readonly<Record<string, string>>;
  /** The public prices could not be read, so plans and their prices are unknown. */
  readonly offersFailed: string;
  readonly unavailable: string;
  readonly plansTitle: string;
  readonly resubscribeTitle: string;
  readonly periodLabel: string;
  readonly periodNames: Readonly<Record<SubscriptionBillingPeriod, string>>;
  readonly price: (amount: string, period: SubscriptionBillingPeriod) => string;
  /** The rough amount in local money that goes next to a dollar price; the charge is in dollars. */
  readonly approximateLocal: (amount: string) => string;
  readonly tierLimits: (limits: { sites: number; questions: number; weekly: number }) => string;
  readonly choosePlan: string;
  readonly chosenPlan: string;
  readonly termsTitle: string;
  readonly terms: (amount: string, period: SubscriptionBillingPeriod) => string;
  readonly cancelTerms: string;
  readonly refundTerms: string;
  /** The same terms for someone subscribing again: the 14-day refund is for a first subscription only. */
  readonly refundTermsAgain: string;
  readonly currencyNote: string;
  readonly expressConsent: string;
  /** What continuing to payment sends to the AI services; the names are filled in as a list. */
  readonly aiNoticeQuestions: (services: string) => string;
  readonly aiNoticeSiteData: string;
  readonly aiServiceNames: Readonly<Record<NoticeProvider, string>>;
  readonly aiPrivacyLink: string;
  /** Said to screen readers only: the link leaves the chosen plan and the tick where they are. */
  readonly aiPrivacyNewTab: string;
  readonly subscribe: string;
  readonly openCheckoutTitle: string;
  readonly openCheckoutBody: (tier: string, period: string) => string;
  readonly openExtraSitesCheckoutBody: string;
  readonly continuePayment: string;
  readonly abandonCheckout: string;
  /** Next to cancelling an open payment: the customer may have paid already. */
  readonly abandonCheckoutNote: string;
  readonly returnedNotice: string;
  readonly checkAgain: string;
  readonly currentTitle: string;
  readonly planLine: (tier: SubscriptionTier, period: string) => string;
  readonly statusNames: Readonly<Record<SubscriptionStatus, string>>;
  readonly renewsOn: (date: string, period: SubscriptionBillingPeriod) => string;
  readonly limitsLine: (limits: { sites: number; questions: number }) => string;
  readonly scheduledCancelTitle: string;
  readonly scheduledCancelBody: (date: string) => string;
  /** The paid period is over, so there is no date to name and nothing to resume. */
  readonly scheduledCancelEndedTitle: string;
  readonly scheduledCancelEndedBody: string;
  readonly resume: string;
  readonly resumeDone: string;
  readonly pastDueTitle: string;
  readonly pastDueBody: (date: string) => string;
  readonly pastDueEndedTitle: string;
  readonly pastDueEndedBody: string;
  readonly pausedTitle: string;
  readonly pausedBody: string;
  readonly canceledTitle: string;
  readonly canceledBody: string;
  readonly pendingChange: (tier: string, date: string) => string;
  readonly changeLocked: string;
  readonly changePlanTitle: string;
  readonly changePlanHint: string;
  readonly changePlanAction: string;
  readonly noOtherPlan: string;
  readonly newPlanLabel: string;
  readonly planOption: (tier: string, price: string) => string;
  readonly cancelPendingChange: string;
  readonly upgradeConfirm: (tier: string, price: string) => string;
  readonly confirmUpgrade: (tier: string) => string;
  /** Moving down from Agency while extra sites exist: they end with the period. */
  readonly downgradeExtraSitesConfirm: (
    tier: string,
    date: string,
    units: number,
    /** When the extra sites' own billing period ends, if that is before the plan date. */
    extraSitesEndDate?: string | null,
  ) => string;
  readonly confirmDowngrade: (tier: string) => string;
  readonly planChanged: (tier: string) => string;
  readonly downgradeScheduled: (tier: string, date: string) => string;
  readonly pendingChangeCleared: string;
  readonly extraSitesTitle: string;
  readonly extraSitesHint: (price: string, period: SubscriptionBillingPeriod) => string;
  readonly extraSitesNone: string;
  readonly extraSitesCurrent: (units: number) => string;
  readonly extraSitesLabel: string;
  readonly extraSitesAddLabel: string;
  readonly extraSitesApply: string;
  readonly extraSitesBuy: string;
  readonly extraSitesTerms: (total: string, period: SubscriptionBillingPeriod) => string;
  readonly extraSitesIncreaseConfirm: (
    added: number,
    unitPrice: string,
    extraAmount: string,
    period: SubscriptionBillingPeriod,
  ) => string;
  readonly confirmExtraSitesAdd: string;
  readonly extraSitesRemoveConfirm: string;
  /** The add-on is past due and unpaid: removing it ends the extra sites now, not at a period end. */
  readonly extraSitesRemoveConfirmLapsed: string;
  readonly confirmExtraSitesRemove: string;
  readonly extraSitesCharged: (units: number) => string;
  readonly extraSitesDecreaseNote: string;
  readonly extraSitesPriceUnavailable: string;
  readonly extraSitesPending: (units: number) => string;
  readonly extraSitesUpdated: (units: number) => string;
  readonly extraSitesEnding: string;
  /** The same with the date the extra sites' own billing period ends. */
  readonly extraSitesEndingOn: (date: string) => string;
  readonly extraSitesDecreaseNoteOn: (date: string) => string;
  readonly extraSitesPendingOn: (units: number, date: string) => string;
  readonly extraSitesRemoveConfirmOn: (date: string) => string;
  readonly extraSitesHeld: string;
  readonly cancelAction: string;
  readonly cancelConfirm: (date: string) => string;
  /** Cancelling while a payment is failing ends monitoring now; there is no date to keep. */
  readonly cancelConfirmPastDue: string;
  readonly confirmCancel: string;
  readonly keepSubscription: string;
  readonly back: string;
  readonly portalAction: string;
  readonly portalNote: string;
  readonly refundTitle: string;
  readonly refundAutomatic: string;
  readonly refundRequestBody: string;
  readonly refundAnnualBody: string;
  readonly refundAction: string;
  readonly refundConfirm: (automatic: boolean) => string;
  readonly confirmRefund: string;
  readonly refundRequested: string;
  readonly keepDialog: {
    readonly title: string;
    readonly body: (tier: string, limits: { sites: number; questions: number }) => string;
    readonly sitesHeading: string;
    readonly questionsHeading: string;
    readonly counter: (chosen: number, max: number) => string;
    readonly confirm: string;
    readonly cancel: string;
    readonly loading: string;
  };
}
