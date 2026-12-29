// The subscription: choose a plan and pay, then manage it. Its address is
// /monitoring/subscription.
//
// Every limit, price and refusal is the server's: this screen shows them in words
// and never decides one. Payment happens on the payment provider's own page.
//
// Keyboard focus is managed here, as on the question screen: a button that was
// pressed is disabled while its request runs and may be gone when it ends, so each
// change names where focus goes next (see subscription-ids.ts) and it is moved once
// the request is over. A refusal is shown next to the control that was used and
// stays until it is dismissed or the next change starts.

import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiRequestError } from '../api';
import { EmptyState, LoadingState, Window } from '../components';
import { formatDate } from '../format-date';
import type { Language } from '../i18n';
import { DowngradeKeepDialog, type KeepLimits } from './DowngradeKeepDialog';
import { MonitoringLink } from './MonitoringLink';
import type { CurrentActions } from './subscription-actions';
import { CurrentSubscription } from './SubscriptionCurrent';
import { endingText, pendingText } from './subscription-addon-text';
import { focusFirstPresent } from './subscription-focus';
import {
  CURRENT_HEADING_ID,
  EXTRA_SITES_ANCHOR_ID,
  EXTRA_SITES_HEADING_ID,
  INTRO_ID,
  LOAD_ERROR_ID,
  NOTICE_ID,
  PLANS_HEADING_ID,
  TITLE_ID,
  controlId,
  regionId,
} from './subscription-ids';
import { StartSubscription } from './SubscriptionStart';
import { SubscriptionButton } from './SubscriptionButton';
import { isSafeNavigationTarget } from './SubscriptionNavigation';
import type { Feedback, Outcome, Problem, ProblemScope } from './subscription-problems';
import {
  SUBSCRIPTION_TIER_ORDER,
  abandonSubscriptionCheckout,
  cancelSubscription,
  changeExtraSites,
  changeSubscriptionPlan,
  loadKeepCandidates,
  loadSubscription,
  loadSubscriptionOffers,
  openBillingPortal,
  requestSubscriptionRefund,
  resumeSubscription,
  startSubscriptionCheckout,
  type KeepCandidates,
  type KeepChoice,
  type SubscriptionDetails,
  type SubscriptionOffers,
  type SubscriptionTier,
  type SubscriptionView,
} from './subscription-api';
import { subscriptionCopy, type SubscriptionCopy } from './subscription-copy';
import '../styles/monitoring-base.css';
import '../styles/monitoring-subscription.css';

type LoadFailure = 'rate-limited' | 'other';

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly reason: LoadFailure }
  | { readonly kind: 'ready'; readonly view: SubscriptionView };

interface KeepRequest {
  readonly tier: SubscriptionTier;
  readonly limits: KeepLimits;
  readonly candidates: KeepCandidates;
  readonly current: SubscriptionDetails;
}

/** What one change does to focus and to the message shown for it. */
interface ActOptions {
  /** Where the result is shown. */
  readonly scope: ProblemScope;
  /** Where a refusal is shown, when it is not where the result goes (the keep dialog). */
  readonly problemScope?: ProblemScope;
  readonly focusOnSuccess: readonly string[];
  readonly focusOnFailure: readonly string[];
  /** What the customer is told once the change went through. */
  readonly outcome?: (view: SubscriptionView) => string | null;
  /** Used for a failure the screen has no sentence for; replaces the generic one. */
  readonly unknownFailure?: string;
}

/** After paying, the confirmation arrives by webhook: look again for a short while. */
const RETURN_POLL_MS = 3000;
const RETURN_POLL_ATTEMPTS = 20;

/** The server named a page the screen will not open. */
class UnsafeLinkError extends Error {}

/**
 * Changes that may already have moved money when the answer is lost or unclear: an
 * unknown failure there is "not confirmed", never "nothing was charged".
 */
const MONEY_CHANGE_SCOPES: readonly ProblemScope[] = ['plan', 'extra-sites'];
/** After these fail the view is read again, so the screen shows what the server holds. */
const RELOAD_AFTER_FAILURE_SCOPES: readonly ProblemScope[] = [...MONEY_CHANGE_SCOPES, 'checkout'];

function errorMessage(
  copy: SubscriptionCopy,
  caught: unknown,
  scope: ProblemScope,
  unknownFailure?: string,
): string {
  if (caught instanceof UnsafeLinkError) return copy.unsafeLink;
  // The write limiter answers 429 whatever the code says: one sentence, not a guess.
  if (caught instanceof ApiRequestError && caught.status === 429)
    return copy.errors.RATE_LIMITED ?? copy.genericError;
  const code = caught instanceof ApiRequestError ? caught.code : null;
  const fallback =
    unknownFailure ??
    (MONEY_CHANGE_SCOPES.includes(scope) ? copy.changeUnconfirmed : copy.genericError);
  return (code !== null ? copy.errors[code] : undefined) ?? fallback;
}

function loadFailureOf(caught: unknown): LoadFailure {
  return caught instanceof ApiRequestError && caught.status === 429 ? 'rate-limited' : 'other';
}

function isReturnFromPayment(): boolean {
  return new URLSearchParams(window.location.search).get('checkout') === 'return';
}

function defaultOpenUrl(url: string): void {
  if (!isSafeNavigationTarget(url)) throw new UnsafeLinkError('unsafe navigation target');
  window.location.assign(url);
}

function isDowngrade(from: SubscriptionTier, to: SubscriptionTier): boolean {
  return SUBSCRIPTION_TIER_ORDER.indexOf(to) < SUBSCRIPTION_TIER_ORDER.indexOf(from);
}

/** A subscription that has ended: nothing is live, so a new one can be bought. */
function hasEnded(view: SubscriptionView): boolean {
  const status = view.subscription?.status;
  return status === 'canceled' || status === 'paused';
}

/** A paused subscription the server lets the customer resume: it is resumed, not bought again. */
function isResumablePause(view: SubscriptionView): boolean {
  return view.subscription?.status === 'paused' && view.subscription.canResume;
}

/** The plans are offered to someone with nothing to resume or manage, and next to a payment that waits. */
function showsPlans(view: SubscriptionView): boolean {
  if (view.subscription === null) return true;
  return hasEnded(view) && !isResumablePause(view);
}

/** True while keyboard focus is on the page itself or the screen's heading, i.e. nowhere the customer chose. */
function isFocusFree(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active.id === TITLE_ID;
}

/** The lead text says what this screen can do right now, not what it does for a new customer. */
function introFor(copy: SubscriptionCopy, view: SubscriptionView | null): string {
  if (view === null) return copy.introUnknown;
  const isPlanOffered = showsPlans(view);
  if (isPlanOffered && view.openCheckout?.kind === 'base') return copy.introOpenCheckout;
  if (view.subscription === null) return copy.introNew;
  if (isResumablePause(view)) return copy.introPaused;
  return hasEnded(view) ? copy.introEnded : copy.introManage;
}

export function SubscriptionScreen(props: {
  readonly language: Language;
  /** Where the customer goes to pay or manage billing; the page itself by default. */
  readonly openUrl?: (url: string) => void;
}) {
  const { language } = props;
  const openUrl = props.openUrl ?? defaultOpenUrl;
  const copy = subscriptionCopy[language];
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [offers, setOffers] = useState<SubscriptionOffers | null>(null);
  const [offersFailed, setOffersFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [keepRequest, setKeepRequest] = useState<KeepRequest | null>(null);
  const [pendingFocus, setPendingFocus] = useState<readonly string[] | null>(null);
  const [waitingForPayment, setWaitingForPayment] = useState(isReturnFromPayment);
  const [pollTick, setPollTick] = useState(0);
  const polls = useRef(0);
  // A synchronous guard: `busy` only disables the buttons after the next render, so a
  // fast double submit would otherwise send two requests.
  const isRunning = useRef(false);
  const lastFocus = useRef<readonly string[]>([]);

  const loadOffers = useCallback(async () => {
    try {
      setOffers(await loadSubscriptionOffers());
      setOffersFailed(false);
    } catch {
      setOffers(null);
      setOffersFailed(true);
    }
  }, []);

  const load = useCallback(
    async (isRetry: boolean) => {
      setState({ kind: 'loading' });
      try {
        const [view] = await Promise.all([loadSubscription(), loadOffers()]);
        setState({ kind: 'ready', view });
        if (isRetry) setPendingFocus([TITLE_ID]);
      } catch (caught) {
        setState({ kind: 'failed', reason: loadFailureOf(caught) });
        // The first load may fail while the customer is already somewhere else.
        if (isRetry || isFocusFree()) setPendingFocus([LOAD_ERROR_ID]);
      }
    },
    [loadOffers],
  );

  // Arriving on the screen puts focus on its heading, so a keyboard or screen reader
  // user starts here and not on whatever the previous screen left behind.
  useEffect(() => {
    document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  // An address ending in `#subscription-extra-sites` (the Agency "add extra sites" link) opens the
  // screen on that panel. The panel exists only once the subscription has loaded, and only for an
  // Agency account, so this waits for it and does it once: a later reload must not pull the
  // reader back from where they have scrolled to.
  const hasHandledAnchor = useRef(false);
  useEffect(() => {
    if (hasHandledAnchor.current || state.kind !== 'ready') return;
    hasHandledAnchor.current = true;
    if (window.location.hash !== `#${EXTRA_SITES_ANCHOR_ID}`) return;
    const panel = document.getElementById(EXTRA_SITES_ANCHOR_ID);
    if (panel === null) return;
    panel.scrollIntoView?.({ block: 'start' });
    document.getElementById(EXTRA_SITES_HEADING_ID)?.focus({ preventScroll: true });
  }, [state.kind]);

  useEffect(() => {
    // A disabled button cannot take focus, so wait until the request is over.
    if (pendingFocus === null || busy) return;
    focusFirstPresent(pendingFocus);
    setPendingFocus(null);
  }, [pendingFocus, state, busy]);

  // The payment that is being confirmed: no subscription yet, or an extra-sites payment still open.
  const isConfirmingPayment =
    state.kind === 'ready' &&
    (state.view.subscription === null || state.view.openCheckout !== null);
  useEffect(() => {
    if (!waitingForPayment) return undefined;
    if (state.kind === 'ready' && !isConfirmingPayment) {
      setWaitingForPayment(false);
      return undefined;
    }
    if (polls.current >= RETURN_POLL_ATTEMPTS) {
      setWaitingForPayment(false);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      polls.current += 1;
      loadSubscription()
        .then((view) => setState({ kind: 'ready', view }))
        .catch(() => undefined)
        .finally(() => setPollTick((tick) => tick + 1));
    }, RETURN_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [waitingForPayment, isConfirmingPayment, state.kind, pollTick]);

  /** Runs one change; resolves true when it went through. */
  async function act(
    action: () => Promise<SubscriptionView | void>,
    options: ActOptions,
  ): Promise<boolean> {
    if (isRunning.current) return false;
    isRunning.current = true;
    setBusy(true);
    setProblem(null);
    setOutcome(null);
    try {
      const view = await action();
      if (view !== undefined) {
        setState({ kind: 'ready', view });
        const message = options.outcome?.(view) ?? null;
        if (message !== null) setOutcome({ scope: options.scope, message });
        lastFocus.current = options.focusOnSuccess;
        setPendingFocus(options.focusOnSuccess);
      }
      return true;
    } catch (caught) {
      lastFocus.current = options.focusOnFailure;
      setProblem({
        scope: options.problemScope ?? options.scope,
        message: errorMessage(copy, caught, options.scope, options.unknownFailure),
      });
      setPendingFocus(options.focusOnFailure);
      // Still busy while it reads, so a second click cannot start another change on stale numbers.
      if (RELOAD_AFTER_FAILURE_SCOPES.includes(options.scope)) await refreshQuietly();
      return false;
    } finally {
      isRunning.current = false;
      setBusy(false);
    }
  }

  /** Reads the subscription again without the loading screen; a failed read leaves what is shown. */
  async function refreshQuietly(): Promise<void> {
    try {
      setState({ kind: 'ready', view: await loadSubscription() });
    } catch {
      // The change's own failure is already on screen; the view simply stays as it was.
    }
  }

  function dismissProblem(): void {
    setProblem(null);
    // The button that was pressed is still there: the customer carries on from it.
    focusFirstPresent(lastFocus.current);
  }

  const feedback: Feedback = { problem, outcome, onDismissProblem: dismissProblem };
  const view = state.kind === 'ready' ? state.view : null;
  const current = view?.subscription ?? null;

  async function startCheckout(
    tier: SubscriptionTier,
    period: 'month' | 'year',
    extraSiteUnits?: number,
  ): Promise<void> {
    if (view === null) return;
    const isExtra = extraSiteUnits !== undefined;
    await act(
      async () => {
        const result = await startSubscriptionCheckout({
          tier,
          billingPeriod: period,
          noticeVersion: view.terms.noticeVersion,
          renewalTermsVersion: view.terms.renewalTermsVersion,
          ...(isExtra ? { extraSiteUnits } : {}),
        });
        openUrl(result.checkoutUrl);
      },
      {
        scope: isExtra ? 'extra-sites' : 'checkout',
        focusOnSuccess: [],
        focusOnFailure: [controlId(isExtra ? 'extra-buy' : 'subscribe')],
      },
    );
  }

  /** Reopens a payment that is already started; a link the screen will not open is reported. */
  function continuePayment(url: string): void {
    setProblem(null);
    lastFocus.current = [controlId('continue')];
    try {
      openUrl(url);
    } catch (caught) {
      setProblem({ scope: 'open-checkout', message: errorMessage(copy, caught, 'open-checkout') });
      setPendingFocus([controlId('continue')]);
    }
  }

  async function changePlan(from: SubscriptionDetails, target: SubscriptionTier): Promise<void> {
    const offer = offers?.tiers.find((entry) => entry.tier === target);
    const periodEnd = formatDate(from.currentPeriodEnd, language);
    const planOptions = (focusOnFailure: string): ActOptions => ({
      scope: 'plan',
      focusOnSuccess: [regionId('plan-result'), CURRENT_HEADING_ID, TITLE_ID],
      focusOnFailure: [focusOnFailure, controlId('plan-change')],
      outcome: (after) => {
        if (target === from.tier) return copy.pendingChangeCleared;
        if (isDowngrade(from.tier, target)) return copy.downgradeScheduled(target, periodEnd);
        // The payment went out; the new plan is only claimed once the server's own view shows it.
        return after.subscription?.tier === target
          ? copy.planChanged(target)
          : copy.changeUnconfirmed;
      },
    });
    const failureTarget = target === from.tier ? controlId('plan-keep') : controlId('plan-change');
    if (!isDowngrade(from.tier, target) || offer === undefined) {
      await act(() => changeSubscriptionPlan(target), planOptions(failureTarget));
      return;
    }
    await act(async () => {
      const candidates = await loadKeepCandidates();
      const limits = { siteLimit: offer.siteLimit, questionLimit: offer.questionLimit };
      const needsChoice =
        candidates.sites.length > limits.siteLimit ||
        candidates.questions.length > limits.questionLimit;
      if (!needsChoice) return changeSubscriptionPlan(target);
      setKeepRequest({ tier: target, limits, candidates, current: from });
      return undefined;
    }, planOptions(failureTarget));
  }

  function closeKeepDialog(): void {
    setKeepRequest(null);
    setProblem(null);
    setPendingFocus([controlId('plan-change'), CURRENT_HEADING_ID, TITLE_ID]);
  }

  async function confirmKeep(choice: KeepChoice): Promise<void> {
    if (keepRequest === null) return;
    const { tier, current: from } = keepRequest;
    const periodEnd = formatDate(from.currentPeriodEnd, language);
    await act(
      async () => {
        const view = await changeSubscriptionPlan(tier, choice);
        // Closed in the same render that shows the result, so focus is not pulled back to the page.
        setKeepRequest(null);
        return view;
      },
      {
        scope: 'plan',
        problemScope: 'keep',
        focusOnSuccess: [regionId('plan-result'), CURRENT_HEADING_ID, TITLE_ID],
        focusOnFailure: [controlId('keep-confirm')],
        outcome: () => copy.downgradeScheduled(tier, periodEnd),
      },
    );
  }

  const extraSitesOutcome =
    (requested: number, previous: number) =>
    (after: SubscriptionView): string | null => {
      const details = after.subscription;
      if (details === null) return null;
      if (details.pendingExtraSiteUnits === 0) return endingText(copy, details, language);
      if (details.pendingExtraSiteUnits !== null) {
        return pendingText(copy, details, language, details.pendingExtraSiteUnits);
      }
      if (requested > previous) {
        // An increase is charged at once; the number is claimed only when the view shows it.
        return details.extraSiteUnits === requested
          ? copy.extraSitesCharged(requested)
          : copy.changeUnconfirmed;
      }
      return copy.extraSitesUpdated(details.extraSiteUnits);
    };

  const actions: CurrentActions = {
    changePlan: (tier) => {
      if (current !== null) void changePlan(current, tier);
    },
    setExtraSites: (units) =>
      void act(() => changeExtraSites(units), {
        scope: 'extra-sites',
        focusOnSuccess: [regionId('extra-result'), controlId('extra-apply')],
        focusOnFailure: [controlId('extra-apply')],
        outcome: extraSitesOutcome(units, current?.extraSiteUnits ?? 0),
      }),
    buyExtraSites: (units) => {
      if (current !== null) void startCheckout('Agency', current.billingPeriod, units);
    },
    continuePayment,
    recheck: () =>
      void act(loadSubscription, {
        scope: 'open-checkout',
        focusOnSuccess: [controlId('recheck'), TITLE_ID],
        focusOnFailure: [controlId('recheck')],
        // The look itself failed: it says nothing about whether the payment went through.
        unknownFailure: copy.recheckFailed,
      }),
    abandonCheckout: () =>
      void act(abandonSubscriptionCheckout, {
        scope: 'open-checkout',
        focusOnSuccess: [PLANS_HEADING_ID, CURRENT_HEADING_ID, TITLE_ID],
        focusOnFailure: [controlId('abandon')],
      }),
    cancel: () =>
      void act(cancelSubscription, {
        scope: 'cancel',
        focusOnSuccess: [NOTICE_ID, CURRENT_HEADING_ID, TITLE_ID],
        focusOnFailure: [controlId('cancel')],
      }),
    resume: () =>
      void act(resumeSubscription, {
        scope: 'resume',
        focusOnSuccess: [regionId('resume-result'), CURRENT_HEADING_ID, TITLE_ID],
        focusOnFailure: [controlId('resume')],
        outcome: () => copy.resumeDone,
      }),
    refund: () =>
      void act(requestSubscriptionRefund, {
        scope: 'refund',
        focusOnSuccess: [regionId('refund-panel'), NOTICE_ID, CURRENT_HEADING_ID, TITLE_ID],
        focusOnFailure: [controlId('refund')],
      }),
    openPortal: () =>
      void act(
        async () => {
          const link = await openBillingPortal();
          openUrl(link.url);
        },
        { scope: 'portal', focusOnSuccess: [], focusOnFailure: [controlId('portal')] },
      ),
  };

  return (
    <Window title={copy.windowTitle} className="monitoring-window subscription-screen">
      <main className="subscription-main" aria-labelledby={TITLE_ID}>
        <div className="subscription-back">
          <MonitoringLink to="/monitoring">
            <span aria-hidden="true">{'← '}</span>
            {copy.backToSites}
          </MonitoringLink>
        </div>
        <h2 id={TITLE_ID} tabIndex={-1} className="subscription-title">
          {copy.pageTitle}
        </h2>
        <p id={INTRO_ID} tabIndex={-1}>
          {introFor(copy, view)}
        </p>
        {state.kind === 'loading' ? (
          <div role="status" aria-label={copy.loading}>
            <LoadingState />
          </div>
        ) : null}
        {state.kind === 'failed' ? (
          <div id={LOAD_ERROR_ID} tabIndex={-1} role="alert" className="subscription-load-error">
            <EmptyState
              title={state.reason === 'rate-limited' ? copy.loadRateLimited : copy.loadFailed}
              action={
                <SubscriptionButton onClick={() => void load(true)}>
                  {copy.retry}
                </SubscriptionButton>
              }
            />
          </div>
        ) : null}
        {view !== null && current !== null ? (
          <CurrentSubscription
            copy={copy}
            language={language}
            details={current}
            openCheckout={view.openCheckout}
            offers={offers}
            offersFailed={offersFailed}
            onRetryOffers={() => void loadOffers()}
            busy={busy}
            waiting={waitingForPayment}
            feedback={feedback}
            actions={actions}
          />
        ) : null}
        {view !== null && showsPlans(view) ? (
          <StartSubscription
            copy={copy}
            language={language}
            view={view}
            offers={offers}
            offersFailed={offersFailed}
            onRetryOffers={() => void loadOffers()}
            busy={busy}
            waiting={waitingForPayment}
            resubscribe={current !== null}
            feedback={feedback}
            onSubscribe={(tier, period) => void startCheckout(tier, period)}
            onContinue={continuePayment}
            onAbandon={actions.abandonCheckout}
            onRecheck={actions.recheck}
          />
        ) : null}
      </main>
      {keepRequest !== null ? (
        <DowngradeKeepDialog
          copy={copy}
          tier={keepRequest.tier}
          limits={keepRequest.limits}
          candidates={keepRequest.candidates}
          busy={busy}
          problem={problem?.scope === 'keep' ? problem.message : null}
          onDismissProblem={dismissProblem}
          onConfirm={(choice) => void confirmKeep(choice)}
          onCancel={closeKeepDialog}
        />
      ) : null}
    </Window>
  );
}
