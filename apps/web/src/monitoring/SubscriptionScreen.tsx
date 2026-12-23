// The subscription: choose a plan and pay, then manage it. Its address is
// /monitoring/subscription.
//
// Every limit, price and refusal is the server's: this screen shows them in words
// and never decides one. Payment happens on the payment provider's own page.

import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiRequestError } from '../api';
import { Button, EmptyState, LoadingState, Notice, Panel, Window } from '../components';
import type { Language } from '../i18n';
import { DowngradeKeepDialog, type KeepLimits } from './DowngradeKeepDialog';
import { CurrentSubscription, type CurrentActions } from './SubscriptionCurrent';
import { isSafeNavigationTarget } from './SubscriptionNavigation';
import { PlanPicker } from './SubscriptionPlanPicker';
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
  type SubscriptionOffers,
  type SubscriptionTier,
  type SubscriptionView,
} from './subscription-api';
import { subscriptionCopy, type SubscriptionCopy } from './subscription-copy';
import '../styles/monitoring-base.css';
import '../styles/monitoring-subscription.css';

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly view: SubscriptionView };

interface KeepRequest {
  readonly tier: SubscriptionTier;
  readonly limits: KeepLimits;
  readonly candidates: KeepCandidates;
}

/** After paying, the confirmation arrives by webhook: look again for a short while. */
const RETURN_POLL_MS = 3000;
const RETURN_POLL_ATTEMPTS = 20;

/** The server named a page the screen will not open. */
class UnsafeLinkError extends Error {}

function errorMessage(copy: SubscriptionCopy, caught: unknown): string {
  if (caught instanceof UnsafeLinkError) return copy.unsafeLink;
  const code = caught instanceof ApiRequestError ? caught.code : null;
  return (code !== null ? copy.errors[code] : undefined) ?? copy.genericError;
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
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [keepRequest, setKeepRequest] = useState<KeepRequest | null>(null);
  const [waitingForPayment, setWaitingForPayment] = useState(isReturnFromPayment);
  const [pollTick, setPollTick] = useState(0);
  const polls = useRef(0);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const [view, loadedOffers] = await Promise.all([
        loadSubscription(),
        loadSubscriptionOffers(),
      ]);
      setOffers(loadedOffers);
      setState({ kind: 'ready', view });
    } catch {
      setState({ kind: 'failed' });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const hasSubscription = state.kind === 'ready' && state.view.subscription !== null;
  useEffect(() => {
    if (!waitingForPayment) return undefined;
    if (hasSubscription || polls.current >= RETURN_POLL_ATTEMPTS) {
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
  }, [waitingForPayment, hasSubscription, pollTick]);

  async function act(action: () => Promise<SubscriptionView | void>): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      const view = await action();
      if (view !== undefined) setState({ kind: 'ready', view });
    } catch (caught) {
      setProblem(errorMessage(copy, caught));
    } finally {
      setBusy(false);
    }
  }

  async function startCheckout(
    view: SubscriptionView,
    tier: SubscriptionTier,
    period: 'month' | 'year',
  ) {
    await act(async () => {
      const result = await startSubscriptionCheckout({
        tier,
        billingPeriod: period,
        noticeVersion: view.terms.noticeVersion,
        renewalTermsVersion: view.terms.renewalTermsVersion,
      });
      openUrl(result.checkoutUrl);
    });
  }

  /** Reopens a payment that is already started; a link the screen will not open is reported. */
  function continueToPayment(url: string): void {
    setProblem(null);
    try {
      openUrl(url);
    } catch (caught) {
      setProblem(errorMessage(copy, caught));
    }
  }

  async function requestPlan(current: SubscriptionTier, target: SubscriptionTier) {
    const offer = offers?.tiers.find((entry) => entry.tier === target);
    if (!isDowngrade(current, target) || offer === undefined) {
      await act(() => changeSubscriptionPlan(target));
      return;
    }
    await act(async () => {
      const candidates = await loadKeepCandidates();
      const limits = { siteLimit: offer.siteLimit, questionLimit: offer.questionLimit };
      const needsChoice =
        candidates.sites.length > limits.siteLimit ||
        candidates.questions.length > limits.questionLimit;
      if (!needsChoice) return changeSubscriptionPlan(target);
      setKeepRequest({ tier: target, limits, candidates });
      return undefined;
    });
  }

  async function confirmKeep(choice: KeepChoice) {
    if (keepRequest === null) return;
    const tier = keepRequest.tier;
    await act(async () => {
      const view = await changeSubscriptionPlan(tier, choice);
      setKeepRequest(null);
      return view;
    });
  }

  const actions: CurrentActions = {
    changePlan: (tier) => {
      if (state.kind === 'ready' && state.view.subscription !== null) {
        void requestPlan(state.view.subscription.tier, tier);
      }
    },
    setExtraSites: (units) => void act(() => changeExtraSites(units)),
    cancel: () => void act(cancelSubscription),
    resume: () => void act(resumeSubscription),
    refund: () => void act(requestSubscriptionRefund),
    openPortal: () =>
      void act(async () => {
        const link = await openBillingPortal();
        openUrl(link.url);
      }),
  };

  return (
    <Window title={copy.windowTitle} className="monitoring-window subscription-screen">
      <p>{copy.intro}</p>
      {state.kind === 'loading' ? (
        <div role="status" aria-label={copy.loading}>
          <LoadingState />
        </div>
      ) : null}
      {state.kind === 'failed' ? (
        <EmptyState
          title={copy.loadFailed}
          action={<Button onClick={() => void load()}>{copy.retry}</Button>}
        />
      ) : null}
      {state.kind === 'ready' ? (
        state.view.subscription !== null ? (
          <CurrentSubscription
            copy={copy}
            language={language}
            details={state.view.subscription}
            offers={offers}
            busy={busy}
            problem={problem}
            onCloseProblem={() => setProblem(null)}
            actions={actions}
          />
        ) : (
          <NewSubscription
            copy={copy}
            language={language}
            view={state.view}
            offers={offers}
            busy={busy}
            problem={problem}
            waiting={waitingForPayment}
            onCloseProblem={() => setProblem(null)}
            onSubscribe={(tier, period) => void startCheckout(state.view, tier, period)}
            onContinue={continueToPayment}
            onAbandon={() => void act(abandonSubscriptionCheckout)}
          />
        )
      ) : null}
      {keepRequest !== null ? (
        <DowngradeKeepDialog
          copy={copy}
          tier={keepRequest.tier}
          limits={keepRequest.limits}
          candidates={keepRequest.candidates}
          busy={busy}
          onConfirm={(choice) => void confirmKeep(choice)}
          onCancel={() => setKeepRequest(null)}
        />
      ) : null}
    </Window>
  );
}

function NewSubscription(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly view: SubscriptionView;
  readonly offers: SubscriptionOffers | null;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly waiting: boolean;
  readonly onCloseProblem: () => void;
  readonly onSubscribe: (tier: SubscriptionTier, period: 'month' | 'year') => void;
  readonly onContinue: (url: string) => void;
  readonly onAbandon: () => void;
}) {
  const { copy, view } = props;
  const open = view.openCheckout;
  return (
    <>
      {props.problem !== null ? (
        <Notice message={props.problem} onClose={props.onCloseProblem} closeLabel="OK" />
      ) : null}
      {props.waiting ? (
        <Panel>
          <p role="status">{copy.returnedNotice}</p>
        </Panel>
      ) : null}
      {open !== null && open.kind === 'base' ? (
        <Panel title={copy.openCheckoutTitle}>
          <p>{copy.openCheckoutBody(open.tier, copy.periodNames[open.billingPeriod])}</p>
          <div className="button-row">
            {open.checkoutUrl !== null ? (
              <Button variant="primary" onClick={() => props.onContinue(open.checkoutUrl ?? '')}>
                {copy.continuePayment}
              </Button>
            ) : null}
            <Button disabled={props.busy} onClick={props.onAbandon}>
              {copy.abandonCheckout}
            </Button>
          </div>
        </Panel>
      ) : (
        <PlanPicker
          copy={copy}
          language={props.language}
          offers={props.offers}
          terms={view.terms}
          busy={props.busy}
          onSubscribe={props.onSubscribe}
        />
      )}
    </>
  );
}
