// The refund block: what the customer can get back, and a confirmation before asking.

import { useState } from 'react';

import type { SubscriptionDetails } from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';
import { controlId, regionId } from './subscription-ids';
import { useFocusAfterRender } from './subscription-focus';
import { problemFor, type Feedback } from './subscription-problems';
import { SubscriptionAlert } from './SubscriptionAlert';
import { SubscriptionButton } from './SubscriptionButton';
import { SubscriptionPanel } from './SubscriptionPanel';

export function RefundPanel(props: {
  readonly copy: SubscriptionCopy;
  readonly refund: NonNullable<SubscriptionDetails['refund']>;
  readonly busy: boolean;
  readonly feedback: Feedback;
  readonly onRefund: () => void;
}) {
  const { copy, refund, feedback } = props;
  const [isConfirming, setConfirming] = useState(false);
  const focusAfterRender = useFocusAfterRender();
  const problem = problemFor(feedback, 'refund');
  const headingId = regionId('refund-panel');
  if (refund.requested) {
    return (
      <SubscriptionPanel title={copy.refundTitle} headingId={headingId}>
        <p role="status">{copy.refundRequested}</p>
      </SubscriptionPanel>
    );
  }
  return (
    <SubscriptionPanel title={copy.refundTitle} headingId={headingId}>
      <p>
        {refund.kind === 'annual-prorata'
          ? copy.refundAnnualBody
          : refund.automatic
            ? copy.refundAutomatic
            : copy.refundRequestBody}
      </p>
      {isConfirming ? (
        <div
          id={regionId('refund-group')}
          tabIndex={-1}
          role="group"
          aria-labelledby={`${regionId('refund-group')}-text`}
          className="subscription-confirm"
        >
          <p id={`${regionId('refund-group')}-text`}>{copy.refundConfirm(refund.automatic)}</p>
          <div className="button-row">
            <SubscriptionButton
              id={controlId('refund-confirm')}
              variant="danger"
              disabled={props.busy}
              onClick={() => {
                setConfirming(false);
                props.onRefund();
              }}
            >
              {copy.confirmRefund}
            </SubscriptionButton>
            <SubscriptionButton
              onClick={() => {
                setConfirming(false);
                focusAfterRender([controlId('refund')]);
              }}
            >
              {copy.keepSubscription}
            </SubscriptionButton>
          </div>
        </div>
      ) : (
        <div className="button-row">
          <SubscriptionButton
            id={controlId('refund')}
            disabled={props.busy}
            onClick={() => {
              setConfirming(true);
              focusAfterRender([regionId('refund-group')]);
            }}
          >
            {copy.refundAction}
          </SubscriptionButton>
        </div>
      )}
      {problem === null ? null : (
        <SubscriptionAlert
          message={problem}
          dismissLabel={copy.dismiss}
          onDismiss={feedback.onDismissProblem}
        />
      )}
    </SubscriptionPanel>
  );
}
