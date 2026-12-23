// What each change on the question screen does to keyboard focus and to the error
// shown for it. The screen runs one change at a time (`act`); this file says, for
// each kind of change, where focus goes on success and on failure, and where the
// refusal is shown.

import { ApiRequestError } from '../api';
import { controlId, LIST_FALLBACK_IDS, rowDomId } from './question-ids';
import type { QuestionChange, QuestionView, QuestionsResponse } from './questions-api';
import type { QuestionsCopy } from './questions-copy';

/** Where a refusal is shown: next to the control the customer used. */
export type ProblemScope = 'generate' | 'templates' | 'add' | `row:${string}` | `edit:${string}`;

export interface Problem {
  readonly scope: ProblemScope;
  readonly message: string;
}

export interface ActOptions {
  readonly scope: ProblemScope;
  /** Ids to try in order; the first one on the page after the change gets focus. */
  readonly focusOnSuccess: (data: QuestionsResponse) => readonly string[];
  readonly focusOnFailure: readonly string[];
  /** Said in the status region when the change itself shows nothing new. */
  readonly announce?: string;
}

export type LoadFailure = 'rate-limited' | 'not-found' | 'other';

export function loadFailureOf(caught: unknown): LoadFailure {
  if (caught instanceof ApiRequestError) {
    if (caught.status === 429) return 'rate-limited';
    if (caught.status === 404) return 'not-found';
  }
  return 'other';
}

export function errorMessage(copy: QuestionsCopy, caught: unknown): string {
  const code = caught instanceof ApiRequestError ? caught.code : null;
  return (code !== null ? copy.errors[code] : undefined) ?? copy.genericError;
}

/** The ids of the rows next to this one in a list, nearest first: next, then previous. */
export function neighbourRowIds(
  questions: readonly QuestionView[],
  question: QuestionView,
): readonly string[] {
  const index = questions.findIndex((candidate) => candidate.id === question.id);
  const next = questions[index + 1];
  const previous = questions[index - 1];
  return [next, previous].flatMap((neighbour) =>
    neighbour === undefined ? [] : [rowDomId(neighbour.id)],
  );
}

export function changeOptions(
  copy: QuestionsCopy,
  question: QuestionView,
  change: QuestionChange,
  neighbours: readonly string[],
): ActOptions {
  if ('text' in change) {
    const newText = change.text;
    return {
      scope: `edit:${question.id}`,
      // An edit is a new question: the new row, not the old one, gets focus.
      focusOnSuccess: (data) => {
        const created = data.questions.find(
          (candidate) => candidate.status === 'active' && candidate.text === newText,
        );
        return created === undefined
          ? LIST_FALLBACK_IDS
          : [controlId(created.id, 'edit'), rowDomId(created.id), ...LIST_FALLBACK_IDS];
      },
      focusOnFailure: [controlId(question.id, 'save')],
      announce: copy.announceSaved,
    };
  }
  if ('isPriority' in change) {
    return {
      scope: `row:${question.id}`,
      focusOnSuccess: () => [
        controlId(question.id, 'priority'),
        rowDomId(question.id),
        ...neighbours,
        ...LIST_FALLBACK_IDS,
      ],
      focusOnFailure: [controlId(question.id, 'priority')],
    };
  }
  const isTurningOff = change.status === 'disabled';
  return {
    scope: `row:${question.id}`,
    // A turned-off row moves into the folded list, so focus goes to a row that stays.
    focusOnSuccess: () =>
      isTurningOff
        ? [...neighbours, ...LIST_FALLBACK_IDS]
        : [controlId(question.id, 'toggle'), rowDomId(question.id), ...LIST_FALLBACK_IDS],
    focusOnFailure: [controlId(question.id, 'toggle')],
    announce: isTurningOff ? copy.announceTurnedOff : copy.announceTurnedOn,
  };
}

/** Runs one change; resolves true when the server accepted it. */
export type Act = (
  action: () => Promise<QuestionsResponse>,
  options: ActOptions,
) => Promise<boolean>;
