// Where a refusal or a result is shown: next to the control the customer used.

export type ProblemScope =
  | 'checkout'
  | 'open-checkout'
  | 'resume'
  | 'portal'
  | 'plan'
  | 'extra-sites'
  | 'cancel'
  | 'refund'
  | 'keep';

export interface Problem {
  readonly scope: ProblemScope;
  readonly message: string;
}

/** What the customer is told after a change went through, shown in the block it changed. */
export interface Outcome {
  readonly scope: ProblemScope;
  readonly message: string;
}

/** The refusal or the result a block shows, plus what dismissing it does. */
export interface Feedback {
  readonly problem: Problem | null;
  readonly outcome: Outcome | null;
  readonly onDismissProblem: () => void;
}

export function problemFor(feedback: Feedback, scope: ProblemScope): string | null {
  return feedback.problem?.scope === scope ? feedback.problem.message : null;
}

export function outcomeFor(feedback: Feedback, scope: ProblemScope): string | null {
  return feedback.outcome?.scope === scope ? feedback.outcome.message : null;
}
