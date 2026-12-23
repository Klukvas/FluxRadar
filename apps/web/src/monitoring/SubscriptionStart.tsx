// What a customer without a live subscription sees below the intro: a payment that is
// waiting, or the plans. Also used under an ended subscription, to subscribe again.

import type { Language } from '../i18n';
import type { SubscriptionCopy } from './subscription-copy';
import type {
  SubscriptionBillingPeriod,
  SubscriptionOffers,
  SubscriptionTier,
  SubscriptionView,
} from './subscription-api';
import { controlId } from './subscription-ids';
import { PlanPicker } from './SubscriptionPlanPicker';
import { SubscriptionAlert } from './SubscriptionAlert';
import { SubscriptionButton } from './SubscriptionButton';
import { SubscriptionPanel } from './SubscriptionPanel';
import { problemFor, type Feedback } from './subscription-problems';

/** The notice shown while a payment is being confirmed, with a way to look again. */
export function PaymentWaiting(props: {
  readonly copy: SubscriptionCopy;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly feedback: Feedback;
  readonly onRecheck: () => void;
}) {
  const { copy, feedback } = props;
  return (
    <SubscriptionPanel>
      <p role="status">{copy.returnedNotice}</p>
      {props.problem === null ? null : (
        <SubscriptionAlert
          message={props.problem}
          dismissLabel={copy.dismiss}
          onDismiss={feedback.onDismissProblem}
        />
      )}
      <div className="button-row">
        <SubscriptionButton
          id={controlId('recheck')}
          disabled={props.busy}
          onClick={props.onRecheck}
        >
          {copy.checkAgain}
        </SubscriptionButton>
      </div>
    </SubscriptionPanel>
  );
}

export function StartSubscription(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly view: SubscriptionView;
  readonly offers: SubscriptionOffers | null;
  readonly offersFailed: boolean;
  readonly onRetryOffers: () => void;
  readonly busy: boolean;
  readonly waiting: boolean;
  readonly resubscribe: boolean;
  readonly feedback: Feedback;
  readonly onSubscribe: (tier: SubscriptionTier, period: SubscriptionBillingPeriod) => void;
  readonly onContinue: (url: string) => void;
  readonly onAbandon: () => void;
  readonly onRecheck: () => void;
}) {
  const { copy, view, feedback } = props;
  const open = view.openCheckout;
  const problem = problemFor(feedback, 'open-checkout');
  // Back from the payment page: only the waiting notice, so nothing here can cancel a
  // payment that is being confirmed or start a second one.
  if (props.waiting) {
    return (
      <PaymentWaiting
        copy={copy}
        busy={props.busy}
        problem={problem}
        feedback={feedback}
        onRecheck={props.onRecheck}
      />
    );
  }
  return (
    <>
      {open !== null && open.kind === 'base' ? (
        <SubscriptionPanel title={copy.openCheckoutTitle}>
          <p>{copy.openCheckoutBody(open.tier, copy.periodNames[open.billingPeriod])}</p>
          {problem === null ? null : (
            <SubscriptionAlert
              message={problem}
              dismissLabel={copy.dismiss}
              onDismiss={feedback.onDismissProblem}
            />
          )}
          <div className="button-row">
            {open.checkoutUrl !== null ? (
              <SubscriptionButton
                id={controlId('continue')}
                variant="primary"
                onClick={() => props.onContinue(open.checkoutUrl ?? '')}
              >
                {copy.continuePayment}
              </SubscriptionButton>
            ) : null}
            <SubscriptionButton
              id={controlId('abandon')}
              disabled={props.busy}
              onClick={props.onAbandon}
            >
              {copy.abandonCheckout}
            </SubscriptionButton>
          </div>
          <p className="muted">{copy.abandonCheckoutNote}</p>
        </SubscriptionPanel>
      ) : (
        <PlanPicker
          copy={copy}
          language={props.language}
          offers={props.offers}
          offersFailed={props.offersFailed}
          onRetryOffers={props.onRetryOffers}
          terms={view.terms}
          busy={props.busy}
          resubscribe={props.resubscribe}
          feedback={feedback}
          onSubscribe={props.onSubscribe}
        />
      )}
    </>
  );
}
