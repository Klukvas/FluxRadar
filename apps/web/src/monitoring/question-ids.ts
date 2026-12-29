// The element ids keyboard focus is moved to on the question screen. After a
// change the button that was pressed is disabled while the request runs and may
// be gone when it ends, so each action names where focus goes next.

export const TITLE_ID = 'questions-title';
export const INTRO_ID = 'questions-intro';
export const LIST_HEADING_ID = 'questions-list-heading';
export const DISABLED_SUMMARY_ID = 'questions-disabled-summary';
export const EMPTY_ID = 'questions-empty';
export const OUTCOME_ID = 'questions-outcome';
export const GENERATE_ID = 'questions-generate';
export const TEMPLATES_BUTTON_ID = 'questions-add-templates';
export const ADD_FIELD_ID = 'questions-add-field';
export const TOOLS_TOGGLE_ID = 'questions-tools-toggle';
export const TOOLS_PANEL_ID = 'questions-tools-panel';
export const LOAD_ERROR_ID = 'questions-load-error';
export const PRIORITY_NOTE_ID = 'questions-priority-note';
export const GENERATE_REASON_ID = 'questions-generate-reason';
export const LIMIT_NOTE_ID = 'questions-limit-note';

export type ControlKind = 'priority' | 'edit' | 'toggle' | 'save';

export const rowDomId = (questionId: string): string => `question-${questionId}`;
export const controlId = (questionId: string, kind: ControlKind): string =>
  `question-${questionId}-${kind}`;

/** Where focus lands when nothing more specific is still on the page. */
export const LIST_FALLBACK_IDS: readonly string[] = [
  LIST_HEADING_ID,
  DISABLED_SUMMARY_ID,
  EMPTY_ID,
  INTRO_ID,
];

const LABEL_SNIPPET_LENGTH = 60;

/** The start of a question, for button names that must say which question they act on. */
export function questionSnippet(text: string): string {
  return text.length <= LABEL_SNIPPET_LENGTH
    ? text
    : `${text.slice(0, LABEL_SNIPPET_LENGTH).trimEnd()}…`;
}
