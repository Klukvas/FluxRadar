// The text form of one question: used to edit an existing question and to type a
// new one. It checks length before it asks the server, and the server checks again.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { QUESTION_TEXT_MAX_LENGTH, QUESTION_TEXT_MIN_LENGTH } from './questions-api';
import type { QuestionsCopy } from './questions-copy';
import { QuestionButton } from './QuestionButton';

const INVISIBLE_FORMAT_CHARACTER = /\p{Cf}/u;
const LETTER = /\p{L}/u;

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function validationMessage(copy: QuestionsCopy, cleaned: string): string | null {
  if (cleaned.length < QUESTION_TEXT_MIN_LENGTH) return copy.tooShort(QUESTION_TEXT_MIN_LENGTH);
  if (cleaned.length > QUESTION_TEXT_MAX_LENGTH)
    return copy.tooLong(QUESTION_TEXT_MAX_LENGTH, cleaned.length);
  if (INVISIBLE_FORMAT_CHARACTER.test(cleaned)) return copy.invisibleCharacters;
  return LETTER.test(cleaned) ? null : copy.noLetters;
}

export function QuestionEditor(props: {
  readonly copy: QuestionsCopy;
  readonly label: string;
  readonly initialText: string;
  readonly placeholder?: string;
  readonly submitLabel: string;
  readonly busy: boolean;
  readonly focusOnOpen?: boolean;
  /** The id of the text field, so the screen can put focus back on it. */
  readonly fieldId?: string;
  readonly submitButtonId?: string;
  /** The server's refusal of the last submit; the typed text is kept beside it. */
  readonly submitError?: string | null;
  /** The form cannot be submitted right now (a plan limit); the note that says why is elsewhere. */
  readonly isBlocked?: boolean;
  /** The id of that note, so the field and the button are described by it. */
  readonly blockedNoteId?: string;
  /** Called when the text changes, so a stale refusal can be dropped. */
  readonly onDraftChange?: () => void;
  readonly onSubmit: (text: string) => void;
  readonly onCancel?: () => void;
}) {
  const { copy } = props;
  const [text, setText] = useState(props.initialText);
  const [touched, setTouched] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const generatedId = useId();
  const inputId = props.fieldId ?? generatedId;
  const errorId = useId();
  const submitErrorId = useId();

  useEffect(() => {
    if (props.focusOnOpen === true) field.current?.focus();
  }, [props.focusOnOpen]);

  // A long question must be readable whole: the box grows with its text instead
  // of scrolling inside a few lines. (The stylesheet sets a minimum height.)
  useLayoutEffect(() => {
    const element = field.current;
    if (element === null) return;
    element.style.height = 'auto';
    if (element.scrollHeight > 0) element.style.height = `${element.scrollHeight}px`;
  }, [text]);

  const cleaned = collapse(text);
  const error = validationMessage(copy, cleaned);
  const showError = touched && error !== null;
  const submitError = props.submitError ?? null;
  const isBlocked = props.isBlocked ?? false;
  const unchanged = cleaned === collapse(props.initialText);
  const isInvalid = showError || submitError !== null;
  const describedBy =
    [
      showError ? errorId : null,
      submitError !== null ? submitErrorId : null,
      isBlocked && props.blockedNoteId !== undefined ? props.blockedNoteId : null,
    ]
      .filter((id) => id !== null)
      .join(' ') || undefined;

  function submit(): void {
    setTouched(true);
    if (error !== null || props.busy || isBlocked) return;
    props.onSubmit(cleaned);
  }

  return (
    <form
      className="question-editor"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || props.onCancel === undefined || props.busy) return;
        event.stopPropagation();
        props.onCancel();
      }}
    >
      <div className="field">
        <label className="field__label" htmlFor={inputId}>
          {props.label}
        </label>
        <textarea
          id={inputId}
          ref={field}
          className={`control${isInvalid ? ' control--error' : ''}`}
          rows={3}
          value={text}
          placeholder={props.placeholder}
          onChange={(event) => {
            setText(event.target.value);
            setTouched(true);
            props.onDraftChange?.();
          }}
          aria-invalid={isInvalid ? true : undefined}
          aria-describedby={describedBy}
        />
        {showError ? (
          <span className="field__error" id={errorId} role="alert">
            {error}
          </span>
        ) : null}
        {submitError !== null ? (
          <span className="field__error" id={submitErrorId} role="alert">
            {submitError}
          </span>
        ) : null}
      </div>
      <div className="button-row">
        <QuestionButton
          id={props.submitButtonId}
          type="submit"
          variant="primary"
          disabled={props.busy || unchanged || isBlocked}
          describedBy={isBlocked ? props.blockedNoteId : undefined}
        >
          {props.submitLabel}
        </QuestionButton>
        {props.onCancel !== undefined ? (
          <QuestionButton disabled={props.busy} onClick={props.onCancel}>
            {copy.cancel}
          </QuestionButton>
        ) : null}
      </div>
    </form>
  );
}
