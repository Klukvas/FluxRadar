// A refusal shown where the customer just acted, kept until it is dismissed or the
// next action starts (a timed notice at the top of a long page was out of sight, and
// green). The same idea as QuestionError on the question screen.

import { SubscriptionButton } from './SubscriptionButton';

export function SubscriptionAlert(props: {
  readonly message: string;
  readonly dismissLabel: string;
  readonly onDismiss: () => void;
}) {
  return (
    <div className="alert subscription__error" role="alert">
      <p>{props.message}</p>
      <SubscriptionButton onClick={props.onDismiss}>{props.dismissLabel}</SubscriptionButton>
    </div>
  );
}
