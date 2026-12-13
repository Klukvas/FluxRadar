// Checkout milestones in GA4's ecommerce shape, so the property's own funnel and
// monetisation reports work without custom definitions.
//
// Only live-mode checkouts are reported. While the Creem store runs in test
// mode every order is a test card, and a test purchase sent to GA becomes
// revenue in the property that can never be taken out again.
//
// Plausible also counts live checkout starts and confirmed purchases, each
// as a bare milestone name regardless of GA4 consent.

import { trackEvent } from './analytics';
import type { CheckoutConfig, CheckoutSession, CheckoutStatus } from './api';
import { plausibleGoal } from './plausible';

// What this page load already reported. A purchase seen again after a reload is
// left to GA's transaction_id deduplication; within one page these keep a second
// poll or a re-render from sending it twice.
const countedCheckouts = new Set<string>();
const reportedCheckouts = new Set<string>();
const reportedPurchases = new Set<string>();

/**
 * The purchases the cookieless count has already counted — a set of its own,
 * not `reportedPurchases` above, and that is the whole point of it.
 *
 * `reportedPurchases` is filled only when gtag actually took the event, because
 * `trackEvent` answers false without consent and a purchase that was never sent
 * must stay retryable. The cookieless counter has no consent to wait for, so a
 * guard built on that answer would never close for a buyer who refused cookies,
 * and every poll of the confirmation would count the same order again. This set
 * is filled the moment the counter is called, whatever gtag did.
 *
 * It holds for one page load, which is as far as a guard can reach without
 * writing a marker to the device — and nothing here may write one (the privacy
 * sweep in `funnel-analytics.test.ts` asserts that). The residual is therefore
 * a FRESH load of the return address with the order reference still on it —
 * a second tab, a bookmark, a link back from Creem's page — which rebuilds the
 * pending checkout out of the query, polls, and counts that order once more.
 * Reload and Back/Forward are not that case: the return address is rewritten to
 * the workspace path before the first poll (`pending-checkout.ts`), so a
 * reloaded success screen has no reference to re-confirm.
 */
const countedPurchases = new Set<string>();

function purchasedItems(plan: string): readonly Readonly<Record<string, string>>[] {
  return [{ item_id: plan, item_name: `FluxRadar ${plan}` }];
}

/**
 * How long the checkout redirect waits for gtag to hand `begin_checkout` over.
 * gtag never calls back when its script was blocked or has not loaded yet, and
 * the buyer must not wait on analytics for longer than a blink.
 */
export const BEGIN_CHECKOUT_DELIVERY_MS = 400;

/**
 * Reports the checkout the server just opened, then calls `proceed` — the
 * redirect to the provider — exactly once: when gtag has handed the event over,
 * after BEGIN_CHECKOUT_DELIVERY_MS at the latest, or at once when nothing was
 * sent (no consent, another host, a test-mode store, a session already reported).
 */
export function trackBeginCheckout(session: CheckoutSession, proceed: () => void): void {
  if (session.mode === 'live' && !countedCheckouts.has(session.reference)) {
    countedCheckouts.add(session.reference);
    plausibleGoal('checkout_started');
  }
  let proceeded = false;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  const proceedOnce = (): void => {
    if (proceeded) return;
    proceeded = true;
    if (fallback !== undefined) clearTimeout(fallback);
    proceed();
  };
  const sent =
    session.mode === 'live' &&
    !reportedCheckouts.has(session.reference) &&
    trackEvent(
      'begin_checkout',
      { currency: session.currency, value: session.amount, items: purchasedItems(session.plan) },
      { onDelivered: proceedOnce },
    );
  if (!sent) {
    proceedOnce();
    return;
  }
  reportedCheckouts.add(session.reference);
  if (!proceeded) fallback = setTimeout(proceedOnce, BEGIN_CHECKOUT_DELIVERY_MS);
}

/**
 * Sent when the server confirms the order. The purchase id is the transaction
 * id, so the confirmation being seen again after a reload is deduplicated by GA
 * instead of counted twice.
 */
export function trackPurchase(status: CheckoutStatus, config: CheckoutConfig | null): void {
  if (config?.mode !== 'live' || status.purchaseId === null) return;
  if (status.scanId === null || reportedPurchases.has(status.purchaseId)) return;
  const plans = Array.isArray(config.plans) ? config.plans : [];
  const price = plans.find((entry) => entry.plan === status.plan);
  const sent = trackEvent('purchase', {
    transaction_id: status.purchaseId,
    ...(price === undefined ? {} : { currency: price.currency, value: price.priceUsd }),
    items: purchasedItems(status.plan),
  });
  if (sent) reportedPurchases.add(status.purchaseId);
  countPurchase(status.purchaseId);
}

/**
 * The cookieless +1 for the same confirmed order: once per confirmed purchase,
 * whatever the buyer answered about cookies and however often the window polls.
 * Called last, so that nothing it does can reach the GA4 report above — it
 * cannot throw either (`plausibleGoal`), and this order means it would not
 * matter if it could.
 */
function countPurchase(purchaseId: string): void {
  if (countedPurchases.has(purchaseId)) return;
  countedPurchases.add(purchaseId);
  plausibleGoal('purchase');
}

/**
 * Reports a confirmed order once the store's config is known, whenever that is.
 * The confirmation window closes as soon as the order is confirmed, so the
 * report cannot wait on that window. A config that cannot be read sends no
 * purchase at all: without it, neither the live mode nor the price is known, and
 * a purchase with a guessed value would be revenue that cannot be corrected.
 */
export function reportPurchaseWhenConfigReady(
  status: CheckoutStatus,
  config: Promise<CheckoutConfig | null>,
): void {
  void config
    .then((value) => trackPurchase(status, value))
    .catch((error: unknown) => console.error('FluxRadar purchase report failed', error));
}

/** Test seam: forgets which checkouts and purchases this page load reported. */
export function resetCheckoutAnalyticsForTests(): void {
  reportedCheckouts.clear();
  countedCheckouts.clear();
  reportedPurchases.clear();
  countedPurchases.clear();
}
