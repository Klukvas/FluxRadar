// A customer's existing subscription: what it is, what state it is in, and what they
// can do with it (change plan, extra sites, cancel, resume, refund, payment portal).
// Every limit and every decision is the server's; these panels show them in words.

import { formatDate } from '../format-date';
import { StatusChip } from '../components';
import type { Language } from '../i18n';
import type { CurrentActions } from './subscription-actions';
import type { OpenCheckout, SubscriptionDetails, SubscriptionOffers } from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';
import { CURRENT_HEADING_ID, controlId, regionId } from './subscription-ids';
import { ChangePlan } from './SubscriptionChangePlan';
import { ExtraSites } from './SubscriptionExtraSites';
import { ManageSubscription } from './SubscriptionManage';
import { SubscriptionAlert } from './SubscriptionAlert';
import { SubscriptionButton } from './SubscriptionButton';
import { SubscriptionPanel } from './SubscriptionPanel';
import { RefundPanel } from './SubscriptionRefund';
import { PaymentWaiting } from './SubscriptionStart';
import { StateNotice } from './SubscriptionStateNotice';
import { outcomeFor, problemFor, type Feedback } from './subscription-problems';

function ExtraSitesPayment(props: {
  readonly copy: SubscriptionCopy;
  readonly checkout: OpenCheckout;
  readonly busy: boolean;
  readonly waiting: boolean;
  readonly feedback: Feedback;
  readonly actions: CurrentActions;
}) {
  const { copy, checkout, feedback, actions } = props;
  const problem = problemFor(feedback, 'open-checkout');
  // Back from the payment page: no way to cancel a payment that is being confirmed.
  if (props.waiting) {
    return (
      <PaymentWaiting
        copy={copy}
        busy={props.busy}
        problem={problem}
        feedback={feedback}
        onRecheck={actions.recheck}
      />
    );
  }
  return (
    <SubscriptionPanel title={copy.openCheckoutTitle}>
      <p>{copy.openExtraSitesCheckoutBody}</p>
      {problem === null ? null : (
        <SubscriptionAlert
          message={problem}
          dismissLabel={copy.dismiss}
          onDismiss={feedback.onDismissProblem}
        />
      )}
      <div className="button-row">
        {checkout.checkoutUrl === null ? null : (
          <SubscriptionButton
            id={controlId('continue')}
            variant="primary"
            onClick={() => actions.continuePayment(checkout.checkoutUrl ?? '')}
          >
            {copy.continuePayment}
          </SubscriptionButton>
        )}
        <SubscriptionButton
          id={controlId('abandon')}
          disabled={props.busy}
          onClick={actions.abandonCheckout}
        >
          {copy.abandonCheckout}
        </SubscriptionButton>
      </div>
      <p className="muted">{copy.abandonCheckoutNote}</p>
    </SubscriptionPanel>
  );
}

export function CurrentSubscription(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly openCheckout: OpenCheckout | null;
  readonly offers: SubscriptionOffers | null;
  readonly offersFailed: boolean;
  readonly onRetryOffers: () => void;
  readonly busy: boolean;
  readonly waiting: boolean;
  readonly feedback: Feedback;
  readonly actions: CurrentActions;
}) {
  const { copy, language, details, feedback, actions } = props;
  const isLive = details.status === 'active' || details.status === 'past_due';
  const canManage = isLive || details.status === 'scheduled_cancel';
  const periodEnd = formatDate(details.currentPeriodEnd, language);
  const resumed = outcomeFor(feedback, 'resume');
  const extraSitesPayment = props.openCheckout?.kind === 'extra-sites' ? props.openCheckout : null;
  return (
    <>
      <SubscriptionPanel title={copy.currentTitle} headingId={CURRENT_HEADING_ID}>
        <div className="subscription-head">
          <strong>{copy.planLine(details.tier, copy.periodNames[details.billingPeriod])}</strong>
          <StatusChip
            status={details.status === 'active' ? 'Completed' : 'Paused'}
            label={copy.statusNames[details.status]}
          />
        </div>
        {resumed === null ? null : (
          <p
            id={regionId('resume-result')}
            tabIndex={-1}
            role="status"
            className="subscription-result"
          >
            {resumed}
          </p>
        )}
        <p>{copy.limitsLine({ sites: details.siteLimit, questions: details.questionLimit })}</p>
        {details.status === 'active' ? (
          <p>{copy.renewsOn(periodEnd, details.billingPeriod)}</p>
        ) : null}
      </SubscriptionPanel>
      <StateNotice
        copy={copy}
        language={language}
        details={details}
        busy={props.busy}
        feedback={feedback}
        actions={actions}
      />
      {details.status === 'active' ? (
        <ChangePlan
          copy={copy}
          language={language}
          details={details}
          offers={props.offers}
          offersFailed={props.offersFailed}
          onRetryOffers={props.onRetryOffers}
          busy={props.busy}
          feedback={feedback}
          actions={actions}
        />
      ) : null}
      {extraSitesPayment !== null ? (
        <ExtraSitesPayment
          copy={copy}
          checkout={extraSitesPayment}
          busy={props.busy}
          waiting={props.waiting}
          feedback={feedback}
          actions={actions}
        />
      ) : isLive ? (
        <ExtraSites
          copy={copy}
          language={language}
          details={details}
          offers={props.offers}
          busy={props.busy}
          feedback={feedback}
          actions={actions}
        />
      ) : null}
      {details.refund !== null && canManage ? (
        <RefundPanel
          copy={copy}
          refund={details.refund}
          busy={props.busy}
          feedback={feedback}
          onRefund={actions.refund}
        />
      ) : null}
      {canManage ? (
        <ManageSubscription
          copy={copy}
          language={language}
          details={details}
          busy={props.busy}
          feedback={feedback}
          actions={actions}
        />
      ) : null}
    </>
  );
}
