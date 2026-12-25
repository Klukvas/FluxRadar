// A refusal shown where the customer just acted, kept until it is dismissed or the
// next action starts (a timed notice at the top of a long list was out of sight).

import { QuestionButton } from './QuestionButton';

export function QuestionError(props: {
  readonly message: string;
  readonly dismissLabel: string;
  readonly onDismiss: () => void;
}) {
  return (
    <div className="alert question__error" role="alert">
      <p>{props.message}</p>
      <QuestionButton onClick={props.onDismiss}>{props.dismissLabel}</QuestionButton>
    </div>
  );
}
