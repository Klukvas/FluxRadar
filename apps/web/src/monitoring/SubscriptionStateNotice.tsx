// What the customer is told about a subscription that is not simply active: it ends
// soon, a payment failed, it is paused, or it is over.

import { formatDate } from '../format-date';
import type { Language } from '../i18n';
import type { CurrentActions } from './subscription-actions';
import type { SubscriptionDetails } from './subscription-api';
import type { SubscriptionCopy } from './subscription-copy';
import { NOTICE_ID, controlId } from './subscription-ids';
import { problemFor, type Feedback } from './subscription-problems';
import { SubscriptionAlert } from './SubscriptionAlert';
import { SubscriptionButton } from './SubscriptionButton';
import { SubscriptionPanel } from './SubscriptionPanel';

export function PortalButton(props: {
  readonly copy: SubscriptionCopy;
  readonly busy: boolean;
  readonly feedback: Feedback;
  readonly actions: CurrentActions;
  readonly primary?: boolean;
}) {
  const { copy, feedback } = props;
  const problem = problemFor(feedback, 'portal');
  return (
    <>
      {problem === null ? null : (
        <SubscriptionAlert
          message={problem}
          dismissLabel={copy.dismiss}
          onDismiss={feedback.onDismissProblem}
        />
      )}
      <div className="button-row">
        <SubscriptionButton
          id={controlId('portal')}
          variant={props.primary === true ? 'primary' : 'default'}
          disabled={props.busy}
          onClick={props.actions.openPortal}
        >
          {copy.portalAction}
        </SubscriptionButton>
      </div>
    </>
  );
}

/** Resuming a subscription that will end or is paused: one flow, one place for its refusal. */
function ResumeButton(props: {
  readonly copy: SubscriptionCopy;
  readonly busy: boolean;
  readonly feedback: Feedback;
  readonly actions: CurrentActions;
}) {
  const { copy, feedback } = props;
  const problem = problemFor(feedback, 'resume');
  return (
    <>
      {problem === null ? null : (
        <SubscriptionAlert
          message={problem}
          dismissLabel={copy.dismiss}
          onDismiss={feedback.onDismissProblem}
        />
      )}
      <div className="button-row">
        <SubscriptionButton
          id={controlId('resume')}
          variant="primary"
          disabled={props.busy}
          onClick={props.actions.resume}
        >
          {copy.resume}
        </SubscriptionButton>
      </div>
    </>
  );
}

export function StateNotice(props: {
  readonly copy: SubscriptionCopy;
  readonly language: Language;
  readonly details: SubscriptionDetails;
  readonly busy: boolean;
  readonly feedback: Feedback;
  readonly actions: CurrentActions;
}) {
  const { copy, language, details, feedback, actions } = props;
  if (details.status === 'scheduled_cancel') {
    // canResume is false once the paid period is over: no date to promise, nothing to resume.
    if (!details.canResume) {
      return (
        <SubscriptionPanel title={copy.scheduledCancelEndedTitle} headingId={NOTICE_ID}>
          <p role="status">{copy.scheduledCancelEndedBody}</p>
        </SubscriptionPanel>
      );
    }
    return (
      <SubscriptionPanel title={copy.scheduledCancelTitle} headingId={NOTICE_ID}>
        <p role="status">
          {copy.scheduledCancelBody(formatDate(details.currentPeriodEnd, language))}
        </p>
        <ResumeButton copy={copy} busy={props.busy} feedback={feedback} actions={actions} />
      </SubscriptionPanel>
    );
  }
  if (details.status === 'past_due') {
    const graceOver = details.accessState === 'none';
    return (
      <SubscriptionPanel
        title={graceOver ? copy.pastDueEndedTitle : copy.pastDueTitle}
        headingId={NOTICE_ID}
      >
        <p role="status">
          {graceOver
            ? copy.pastDueEndedBody
            : copy.pastDueBody(formatDate(details.graceEndsAt, language))}
        </p>
        <PortalButton copy={copy} busy={props.busy} feedback={feedback} actions={actions} primary />
      </SubscriptionPanel>
    );
  }
  if (details.status === 'paused') {
    return (
      <SubscriptionPanel title={copy.pausedTitle} headingId={NOTICE_ID}>
        <p role="status">{copy.pausedBody}</p>
        {details.canResume ? (
          <ResumeButton copy={copy} busy={props.busy} feedback={feedback} actions={actions} />
        ) : null}
        <PortalButton copy={copy} busy={props.busy} feedback={feedback} actions={actions} />
      </SubscriptionPanel>
    );
  }
  if (details.status === 'canceled') {
    return (
      <SubscriptionPanel title={copy.canceledTitle} headingId={NOTICE_ID}>
        <p role="status">{copy.canceledBody}</p>
      </SubscriptionPanel>
    );
  }
  return null;
}
