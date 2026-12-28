import { counted, endSentence } from './subscription-plural';
import type { SubscriptionCopy } from './subscription-copy-types';

const SITES = ['site', 'sites', 'sites'] as const;
const QUESTIONS = ['question', 'questions', 'questions'] as const;
const EXTRA_SITES = ['extra site', 'extra sites', 'extra sites'] as const;

export const EN: SubscriptionCopy = {
  windowTitle: 'Subscription',
  pageTitle: 'Subscription',
  backToSites: 'Back to monitored sites',
  introNew:
    'Monitoring checks your sites on a schedule and asks the AI assistants about them every week. Pick the plan that fits.',
  introManage:
    'Your plan, its limits and what happens next: change it, cancel it or update the card.',
  introEnded: 'Your subscription has ended. Pick a plan to start monitoring again.',
  introPaused: 'Your subscription is paused. Resume it to start monitoring again.',
  introOpenCheckout:
    'A payment is waiting. Continue to finish it, or cancel it to choose a different plan.',
  introUnknown: 'Your plan, its limits and billing are on this page.',
  loading: 'Loading your subscription…',
  loadFailed: 'Your subscription could not be loaded.',
  loadRateLimited: 'Too many requests just now. Wait a minute and try again.',
  retry: 'Try again',
  dismiss: 'Close',
  genericError: 'Something went wrong. Try again in a moment.',
  recheckFailed: 'Could not check the payment just now. Try again in a moment.',
  changeUnconfirmed:
    'We could not confirm the change. Reload to see your plan — you are never charged twice.',
  unsafeLink:
    'The payment page link did not look right, so it was not opened. Try again in a moment.',
  errors: {
    SUBSCRIPTION_NOT_AVAILABLE: 'Subscriptions are not available right now. Try again later.',
    SUBSCRIPTION_EXISTS:
      'You already have a subscription. Reload the page to see it, or use the payment method link to manage it.',
    CHECKOUT_OPEN: 'A payment is already open. Continue it or cancel it first.',
    PLAN_CHANGE_LOCKED:
      'The plan change is already on its way and cannot be changed before the period ends.',
    PLAN_CHANGE_UNAVAILABLE: 'The plan cannot be changed right now.',
    PLAN_CHANGE_IN_PROGRESS:
      'A plan change is already being processed. Wait a moment and reload to see your plan — you are never charged twice.',
    SAME_PLAN: 'That is already your plan.',
    RESUME_FIRST: 'Resume the subscription first, then change the plan.',
    TERMS_OUTDATED: 'The terms were updated. Reload the page and review them.',
    SUBSCRIPTION_NOT_CANCELLABLE: 'This subscription cannot be cancelled here.',
    SUBSCRIPTION_NOT_RESUMABLE: 'This subscription cannot be resumed.',
    BASE_PLAN_REQUIRED: 'Extra sites need an active Agency plan.',
    ADDON_MISSING: 'There are no extra sites on this plan yet. Add them first.',
    ADDON_ENDING:
      'The extra sites are ending, so their number cannot be changed. You can add sites again after they end.',
    ADDON_CHANGE_PENDING:
      'A decrease of the extra sites is already waiting for the end of their billing period. Raise the number after that date.',
    ADDON_EXISTS: 'Extra sites are already added. Change their number instead.',
    PERIOD_MISMATCH: 'Extra sites are billed in the same period as your plan.',
    ADDON_UNREADABLE: 'Extra sites cannot be changed right now. Try again later.',
    REFUND_NOT_AVAILABLE: 'A refund is not available for this subscription.',
    REFUND_ALREADY_REQUESTED: 'A refund has already been requested.',
    VALIDATION_ERROR: 'Please check your choice and try again.',
    RATE_LIMITED: 'Too many attempts. Wait a minute and try again.',
  },
  offersFailed: 'The plans and prices could not be loaded.',
  unavailable: 'Subscriptions are not open for purchase yet.',
  plansTitle: 'Plans',
  resubscribeTitle: 'Subscribe again',
  periodLabel: 'Billing period',
  periodNames: { month: 'Monthly', year: 'Yearly' },
  price: (amount, period) => `${amount} per ${period === 'month' ? 'month' : 'year'}`,
  approximateLocal: (amount) => amount,
  tierLimits: ({ sites, questions, weekly }) =>
    `${counted('en', sites, SITES)}, ${counted('en', questions, QUESTIONS)}, ${weekly} asked every week`,
  choosePlan: 'Choose',
  chosenPlan: 'Chosen',
  termsTitle: 'Before you pay',
  terms: (amount, period) =>
    `You pay ${amount} every ${period === 'month' ? 'month' : 'year'}. The subscription renews automatically for the same period until you cancel.`,
  cancelTerms:
    'Cancel any time on this page. You keep access until the end of the period you paid for.',
  refundTerms:
    'Monthly plans: a full refund within 14 days of the first payment, on your first subscription only. Yearly plans: a refund for the unused time on request.',
  refundTermsAgain:
    "Yearly plans: a refund for the unused time on request. A full refund on a monthly plan is for a customer's first subscription only.",
  currencyNote: 'Prices are in US dollars. Your bank may show the amount in your local currency.',
  expressConsent:
    'I want monitoring to start right away. I understand that once it has started, a right to withdraw from the purchase that my local law may give me no longer applies.',
  aiNoticeQuestions: (services) =>
    `By continuing to payment, you instruct FluxRadar to send questions about your business and market to these AI services: ${services}.`,
  aiNoticeSiteData:
    "OpenAI also receives details from your business profile and the titles and addresses of your pages, to suggest questions and write drafts. It also receives every assistant's answer, to list the businesses and sites it names. For the monthly audit, Anthropic also receives your profile and text from your public pages, and checks the Claude and ChatGPT answers against them, including the tone in which they describe your business.",
  aiServiceNames: {
    openai: 'OpenAI (ChatGPT)',
    perplexity: 'Perplexity',
    google: 'Google (Gemini, without web search)',
    anthropic: 'Anthropic (Claude)',
  },
  aiPrivacyLink: 'Privacy policy',
  aiPrivacyNewTab: 'opens in a new tab',
  subscribe: 'Continue to payment',
  openCheckoutTitle: 'A payment is waiting',
  openCheckoutBody: (tier, period) =>
    `You started a ${tier} ${period.toLowerCase()} subscription and have not finished paying.`,
  openExtraSitesCheckoutBody: 'You started adding extra sites and have not finished paying.',
  continuePayment: 'Continue to payment',
  abandonCheckout: 'Cancel this payment',
  abandonCheckoutNote: 'If you already paid, do not cancel — it can take a minute to show here.',
  returnedNotice:
    'Thank you. We are waiting for the payment to be confirmed, which usually takes under a minute.',
  checkAgain: 'Check again',
  currentTitle: 'Your subscription',
  planLine: (tier, period) => `${tier}, ${period.toLowerCase()}`,
  statusNames: {
    incomplete: 'Waiting for payment',
    active: 'Active',
    past_due: 'Payment problem',
    scheduled_cancel: 'Ends at the end of the period',
    canceled: 'Cancelled',
    paused: 'Paused',
  },
  renewsOn: (date, period) =>
    `Renews automatically on ${date}, then every ${period === 'month' ? 'month' : 'year'}.`,
  limitsLine: ({ sites, questions }) =>
    `Up to ${counted('en', sites, SITES)} and ${counted('en', questions, QUESTIONS)}.`,
  scheduledCancelTitle: 'Cancelled, still active',
  scheduledCancelBody: (date) =>
    `The subscription will not renew. Monitoring keeps working until ${date}, and then stops. You can resume it before then.`,
  scheduledCancelEndedTitle: 'Cancelled',
  scheduledCancelEndedBody:
    'The subscription was cancelled and the period you paid for is over, so monitoring has stopped.',
  resume: 'Resume subscription',
  resumeDone: 'The subscription is resumed and will renew as before.',
  pastDueTitle: 'The last payment did not go through',
  pastDueBody: (date) =>
    `${endSentence(`Weekly checks continue until ${date}`)} If the payment is not fixed by then, your sites are paused. Nothing is deleted. Update your payment method to fix it.`,
  pastDueEndedTitle: 'Monitoring is paused',
  pastDueEndedBody:
    'The last payment was not fixed in time, so your sites are paused. Nothing is deleted. Update your payment method and monitoring continues.',
  pausedTitle: 'Subscription paused',
  pausedBody:
    'The subscription is paused and monitoring has stopped. Your sites and history are kept.',
  canceledTitle: 'Subscription ended',
  canceledBody: 'The subscription has ended. Your sites and history are kept for a while.',
  pendingChange: (tier, date) => endSentence(`Switches to ${tier} on ${date}`),
  changeLocked:
    'The change is already scheduled with the payment provider and cannot be altered now.',
  changePlanTitle: 'Change plan',
  changePlanHint:
    'A bigger plan starts right away and you pay the difference for the rest of the period. A smaller plan starts when the current period ends.',
  changePlanAction: 'Change plan',
  noOtherPlan: 'No other plan is open for purchase.',
  newPlanLabel: 'New plan',
  planOption: (tier, price) => `${tier}: ${price}`,
  cancelPendingChange: 'Keep the current plan',
  upgradeConfirm: (tier, price) =>
    `Switch to ${tier} now? It costs ${price}. You pay the difference for the rest of this period right now, and ${tier} starts at once.`,
  confirmUpgrade: (tier) => `Switch to ${tier} and pay`,
  downgradeExtraSitesConfirm: (tier, date, units, extraSitesEndDate = null) =>
    endSentence(
      extraSitesEndDate === null
        ? `Switch to ${tier} at the end of the period? Your ${counted('en', units, EXTRA_SITES)} end then too, because extra sites are only part of the Agency plan. Until ${date} nothing changes`
        : `Switch to ${tier} at the end of the period? Your ${counted('en', units, EXTRA_SITES)} end on ${extraSitesEndDate}, when their own billing period ends, because extra sites are only part of the Agency plan. Until ${date} the plan itself does not change`,
    ),
  confirmDowngrade: (tier) => `Schedule the switch to ${tier}`,
  planChanged: (tier) => `You are on ${tier} now. The difference for this period was charged.`,
  downgradeScheduled: (tier, date) =>
    endSentence(`Done. The plan switches to ${tier} on ${date}, and until then nothing changes`),
  pendingChangeCleared: 'The scheduled change is cancelled. You stay on your current plan.',
  extraSitesTitle: 'Extra sites',
  extraSitesHint: (price, period) =>
    `Add sites to the Agency plan: ${price} per site per ${period === 'month' ? 'month' : 'year'}. Extra sites are a separate charge with their own renewal date, not part of your plan's payment.`,
  extraSitesNone: 'You have no extra sites yet.',
  extraSitesCurrent: (units) => `You have ${counted('en', units, EXTRA_SITES)}.`,
  extraSitesLabel: 'Extra sites in total',
  extraSitesAddLabel: 'Extra sites to add',
  extraSitesApply: 'Update extra sites',
  extraSitesBuy: 'Continue to payment',
  extraSitesTerms: (total, period) =>
    `You pay ${total} now, in full. The extra sites then renew on their own date, every ${period === 'month' ? 'month' : 'year'}, until you remove them. This is a separate charge from your plan.`,
  extraSitesIncreaseConfirm: (added, unitPrice, extraAmount, period) =>
    `Add ${counted('en', added, EXTRA_SITES)}? That is ${added} × ${unitPrice} = ${extraAmount} more per ${period === 'month' ? 'month' : 'year'}. The part of it for the rest of the current extra-sites period is charged now, and the new sites start at once. The extra sites keep renewing on their own date.`,
  confirmExtraSitesAdd: 'Add the sites and pay',
  extraSitesRemoveConfirm:
    'Remove all extra sites? They end at the end of the extra-sites billing period, and you keep them until then. This cannot be undone on this screen. You can buy extra sites again after that period ends.',
  extraSitesRemoveConfirmLapsed:
    'Remove all extra sites? Their payment is overdue, so they end now. This cannot be undone on this screen. You can buy extra sites again afterwards.',
  confirmExtraSitesRemove: 'Yes, remove them',
  extraSitesCharged: (units) =>
    `Done. You have ${counted('en', units, EXTRA_SITES)}. The part for the rest of this extra-sites period was charged now.`,
  extraSitesDecreaseNote:
    'Fewer extra sites start at the end of the extra-sites billing period. You keep all of them until then.',
  extraSitesPriceUnavailable:
    'The price of an extra site is not available right now, so more sites cannot be added. You can still reduce the number.',
  extraSitesPending: (units) =>
    `Changes to ${counted('en', units, EXTRA_SITES)} at the end of the extra-sites billing period. You keep the current number until then.`,
  extraSitesUpdated: (units) => `Done. You have ${counted('en', units, EXTRA_SITES)}.`,
  extraSitesEnding: 'The extra sites end at the end of the extra-sites billing period.',
  extraSitesEndingOn: (date) => endSentence(`The extra sites end on ${date}`),
  extraSitesDecreaseNoteOn: (date) =>
    endSentence(
      `Fewer extra sites start on ${date}, when the extra-sites billing period ends. You keep all of them until then`,
    ),
  extraSitesPendingOn: (units, date) =>
    endSentence(
      `Changes to ${counted('en', units, EXTRA_SITES)} on ${date}, when the extra-sites billing period ends. You keep the current number until then`,
    ),
  extraSitesRemoveConfirmOn: (date) =>
    `Remove all extra sites? They end on ${date}, and you keep them until then. This cannot be undone on this screen. You can buy extra sites again after that date.`,
  extraSitesHeld: 'Your extra sites are paid and start as soon as the plan is active.',
  cancelAction: 'Cancel subscription',
  cancelConfirm: (date) =>
    endSentence(
      `Cancel the subscription? It will not renew, and monitoring keeps working until ${date}`,
    ),
  cancelConfirmPastDue:
    'Cancel the subscription? Monitoring stops now and the subscription will not renew.',
  confirmCancel: 'Yes, cancel',
  keepSubscription: 'Keep it',
  back: 'Back',
  portalAction: 'Payment method and invoices',
  portalNote: 'Opens the payment provider page where you can update your card and see invoices.',
  refundTitle: 'Refund',
  refundAutomatic:
    'You are inside the 14 days after your first payment. You can get it back in full; the subscription then ends at once.',
  refundRequestBody: 'You can ask for a full refund of this period.',
  refundAnnualBody:
    'For a yearly plan we refund the unused time. Send the request and we will handle it by hand. When the refund is issued, the subscription ends at once and monitoring stops; until then it keeps working.',
  refundAction: 'Request a refund',
  refundConfirm: (automatic) =>
    automatic
      ? 'Refund the payment in full? The subscription ends at once and monitoring stops.'
      : 'Send the refund request? We will review it and refund the unused time by hand. When the refund is issued, the subscription ends at once and monitoring stops; until then it keeps working.',
  confirmRefund: 'Yes, refund',
  refundRequested: 'Your refund request is received.',
  keepDialog: {
    title: 'Choose what stays active',
    body: (tier, { sites, questions }) =>
      `${tier} allows ${counted('en', sites, SITES)} and ${counted('en', questions, QUESTIONS)}. Pick what stays on. The rest is paused, not deleted.`,
    sitesHeading: 'Sites',
    questionsHeading: 'Questions',
    counter: (chosen, max) => `${chosen} of ${max} chosen`,
    confirm: 'Schedule the change',
    cancel: 'Back',
    loading: 'Loading your sites and questions…',
  },
};
