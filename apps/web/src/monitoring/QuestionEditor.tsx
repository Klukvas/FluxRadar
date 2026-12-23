// The text form of one question: used to edit an existing question and to type a
// new one. It checks length before it asks the server, and the server checks again.

import { useEffect, useId, useRef, useState } from 'react';

import { Button } from '../components';
import { QUESTION_TEXT_MAX_LENGTH, QUESTION_TEXT_MIN_LENGTH } from './questions-api';
import type { QuestionsCopy } from './questions-copy';

const INVISIBLE_FORMAT_CHARACTER = /\p{Cf}/u;
const LETTER = /\p{L}/u;

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function QuestionEditor(props: {
  readonly copy: QuestionsCopy;
  readonly label: string;
  readonly initialText: string;
  readonly placeholder?: string;
  readonly submitLabel: string;
  readonly busy: boolean;
  readonly focusOnOpen?: boolean;
  readonly onSubmit: (text: string) => void;
  readonly onCancel?: () => void;
}) {
  const { copy } = props;
  const [text, setText] = useState(props.initialText);
  const [touched, setTouched] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const inputId = useId();
  const errorId = useId();

  useEffect(() => {
    if (props.focusOnOpen === true) field.current?.focus();
  }, [props.focusOnOpen]);

  const cleaned = collapse(text);
  const error =
    cleaned.length < QUESTION_TEXT_MIN_LENGTH
      ? copy.tooShort(QUESTION_TEXT_MIN_LENGTH)
      : cleaned.length > QUESTION_TEXT_MAX_LENGTH
        ? copy.tooLong(QUESTION_TEXT_MAX_LENGTH)
        : INVISIBLE_FORMAT_CHARACTER.test(cleaned)
          ? copy.invisibleCharacters
          : !LETTER.test(cleaned)
            ? copy.noLetters
            : null;
  const showError = touched && error !== null;
  const unchanged = cleaned === collapse(props.initialText);

  function submit(): void {
    setTouched(true);
    if (error !== null || props.busy) return;
    props.onSubmit(cleaned);
  }

  return (
    <form
      className="question-editor"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="field">
        <label className="field__label" htmlFor={inputId}>
          {props.label}
        </label>
        <textarea
          id={inputId}
          ref={field}
          className={`control${showError ? ' control--error' : ''}`}
          rows={3}
          value={text}
          placeholder={props.placeholder}
          onChange={(event) => {
            setText(event.target.value);
            setTouched(true);
          }}
          aria-invalid={showError ? true : undefined}
          aria-describedby={showError ? errorId : undefined}
        />
        {showError ? (
          <span className="field__error" id={errorId} role="alert">
            {error}
          </span>
        ) : null}
      </div>
      <div className="button-row">
        <Button type="submit" variant="primary" disabled={props.busy || unchanged}>
          {props.submitLabel}
        </Button>
        {props.onCancel !== undefined ? (
          <Button disabled={props.busy} onClick={props.onCancel}>
            {copy.cancel}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
