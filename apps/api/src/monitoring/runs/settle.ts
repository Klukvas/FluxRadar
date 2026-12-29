// What an item's answers add up to: the one VisibilityResult row (PLAN-5 Interface B).
//
// Pure. The handler hands in the answers an item got, in call order, and the
// latest earlier value for the same question and engine; this says what the
// result is. One definition for the writer here and the readers in metrics
// (D-C39): a result always names the answer that counts.

import type { VisibilityRunCadence } from '@fluxradar/contracts';

export type AnswerOutcome = 'ok' | 'failed' | 'refused' | 'budget-skipped';

export type Confirmation = 'single' | 'confirmed' | 'reverted' | 'unconfirmed' | 'no-answer';

export interface SettleAnswer {
  readonly id: string;
  readonly status: AnswerOutcome;
  /** Meaningful for an `ok` answer only. */
  readonly brandMentioned: boolean | null;
  readonly position: number | null;
}

export interface SettleInput {
  readonly cadence: VisibilityRunCadence;
  /** In call order: the first answer first. */
  readonly answers: readonly SettleAnswer[];
  /** The latest earlier weekly value of this question and engine that had an answer; null when none. */
  readonly previous: boolean | null;
}

export interface SettledResult {
  readonly confirmation: Confirmation;
  readonly mentioned: boolean | null;
  readonly position: number | null;
  readonly chosenAnswerId: string;
}

function noAnswer(answers: readonly SettleAnswer[]): SettledResult | null {
  const last = answers.at(-1);
  if (last === undefined) return null;
  return { confirmation: 'no-answer', mentioned: null, position: null, chosenAnswerId: last.id };
}

function valueOf(answer: SettleAnswer): boolean {
  return answer.brandMentioned === true;
}

function resultOf(
  confirmation: Confirmation,
  mentioned: boolean,
  chosen: SettleAnswer,
): SettledResult {
  // A position belongs to the answer that agrees with the settled value.
  const agrees = valueOf(chosen) === mentioned;
  return {
    confirmation,
    mentioned,
    position: mentioned && agrees ? chosen.position : null,
    chosenAnswerId: chosen.id,
  };
}

/**
 * The result of one item, or null when it was never reached (no answer rows).
 *
 *  - no ok answer (every call failed, refused or was skipped): `no-answer`, naming
 *    the last answer, whose status is the exclusion reason;
 *  - weekly, first ok answer equal to the previous value or no previous: `single`;
 *  - weekly flip: a re-ask that agrees with the first answer is `confirmed`, one
 *    that agrees with the previous value is `reverted` (the previous value stands);
 *    no usable re-ask is `unconfirmed` and the first answer counts;
 *  - monthly: the first ok answer, `single`.
 */
export function settleItem(input: SettleInput): SettledResult | null {
  const { answers } = input;
  const firstOk = answers.find((answer) => answer.status === 'ok');
  if (firstOk === undefined) return noAnswer(answers);
  const first = valueOf(firstOk);
  const flipped = input.cadence === 'weekly' && input.previous !== null && input.previous !== first;
  if (!flipped) return resultOf('single', first, firstOk);

  const reask = answers
    .slice(answers.indexOf(firstOk) + 1)
    .find((answer) => answer.status === 'ok');
  if (reask === undefined) return resultOf('unconfirmed', first, firstOk);
  if (valueOf(reask) === first) return resultOf('confirmed', first, reask);
  return resultOf('reverted', input.previous === true, reask);
}

/** A weekly item whose first ok answer differs from the previous value and has not been re-asked. */
export function needsReask(input: SettleInput): boolean {
  if (input.cadence !== 'weekly' || input.previous === null) return false;
  const firstOk = input.answers.find((answer) => answer.status === 'ok');
  if (firstOk === undefined || valueOf(firstOk) === input.previous) return false;
  return input.answers.indexOf(firstOk) === input.answers.length - 1;
}
