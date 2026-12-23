// The payment portal and the cancellation of a live subscription, with a confirmation
// before anything is cancelled.

import { useState } from 'react';

import { formatDate } from '../format-date';
import type { Language } from '../i18n';
import type { CurrentActions } from './subscription-actions';
import type { SubscriptionDetails } from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';
import { controlId, regionId } from './subscription-ids';
import { useFocusAfterRender } from './subscription-focus';
import { problemFor, type Feedback } from './subscription-problems';
import { SubscriptionAlert } from './SubscriptionAlert';
import { SubscriptionButton } from './SubscriptionButton';
import { PortalButton } from './SubscriptionStateNotice';
import { SubscriptionPanel } from './SubscriptionPanel';

/** A past-due plan inside its paid period keeps access to its end, so only an ended one stops at once. */
function hasPaidPeriodEnded(details: SubscriptionDetails): boolean {
  return new Date(details.currentPeriodEnd).getTime() <= Date.now();
}

export function ManageSubscription(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly busy: boolean;
  readonly feedback: Feedback;
  readonly actions: CurrentActions;
}) {
  const { copy, details, feedback, actions } = props;
  const [isConfirming, setConfirming] = useState(false);
  const focusAfterRender = useFocusAfterRender();
  const isLive = details.status === 'active' || details.status === 'past_due';
  const cancelProblem = problemFor(feedback, 'cancel');
  const groupId = regionId('cancel-group');
  return (
    <SubscriptionPanel>
      {/* A past-due notice already carries the portal button; a second one repeated it. */}
      {details.status === 'past_due' ? null : (
        <PortalButton copy={copy} busy={props.busy} feedback={feedback} actions={actions} />
      )}
      {isLive ? (
        isConfirming ? (
          <div
            id={groupId}
            tabIndex={-1}
            role="group"
            aria-labelledby={`${groupId}-text`}
            className="subscription-confirm"
          >
            <p id={`${groupId}-text`}>
              {details.status === 'past_due' && hasPaidPeriodEnded(details)
                ? copy.cancelConfirmPastDue
                : copy.cancelConfirm(formatDate(details.currentPeriodEnd, props.language))}
            </p>
            <div className="button-row">
              <SubscriptionButton
                id={controlId('cancel-confirm')}
                variant="danger"
                disabled={props.busy}
                onClick={() => {
                  setConfirming(false);
                  actions.cancel();
                }}
              >
                {copy.confirmCancel}
              </SubscriptionButton>
              <SubscriptionButton
                onClick={() => {
                  setConfirming(false);
                  focusAfterRender([controlId('cancel')]);
                }}
              >
                {copy.keepSubscription}
              </SubscriptionButton>
            </div>
          </div>
        ) : (
          <div className="button-row">
            <SubscriptionButton
              id={controlId('cancel')}
              disabled={props.busy}
              onClick={() => {
                setConfirming(true);
                focusAfterRender([groupId]);
              }}
            >
              {copy.cancelAction}
            </SubscriptionButton>
          </div>
        )
      ) : null}
      {cancelProblem === null ? null : (
        <SubscriptionAlert
          message={cancelProblem}
          dismissLabel={copy.dismiss}
          onDismiss={feedback.onDismissProblem}
        />
      )}
      {details.status === 'past_due' ? null : <p className="muted">{copy.portalNote}</p>}
    </SubscriptionPanel>
  );
}
