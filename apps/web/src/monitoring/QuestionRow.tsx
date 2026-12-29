// One question in the list: its text, where it came from, and what can be done
// with it. Every button's name includes the start of the question, so a screen
// reader hears which of many identical "Edit" buttons it is on.

import { useEffect, useRef, useState } from 'react';

import { StatusChip } from '../components';
import { controlId, PRIORITY_NOTE_ID, questionSnippet, rowDomId } from './question-ids';
import { QuestionButton } from './QuestionButton';
import { QuestionEditor } from './QuestionEditor';
import { QuestionError } from './QuestionError';
import type { QuestionChange, QuestionView } from './questions-api';
import type { QuestionsCopy } from './questions-copy';

export interface QuestionRowProps {
  readonly question: QuestionView;
  readonly copy: QuestionsCopy;
  readonly busy: boolean;
  readonly canEdit: boolean;
  /** Priority is a choice only where the plan asks some questions more than others. */
  readonly showPriority: boolean;
  /** The plan's priority places are all taken, and this question has none. */
  readonly priorityBlocked: boolean;
  /** The refusal of the last change to this question, shown beside it until dismissed. */
  readonly rowError: string | null;
  /** The refusal of the last text save, shown beside the editor. */
  readonly editError: string | null;
  /** Resolves true when the server accepted the change. */
  readonly onChange: (change: QuestionChange) => Promise<boolean>;
  readonly onDismissError: () => void;
  readonly onDraftChange: () => void;
}

export function QuestionRow(props: QuestionRowProps) {
  const { question, copy, busy } = props;
  const [editing, setEditing] = useState(false);
  const restoreEditFocus = useRef(false);
  const isActive = question.status === 'active';
  const snippet = questionSnippet(question.text);

  useEffect(() => {
    // Closing the editor without a request (Cancel, Escape, a saved edit that
    // kept this row) returns focus to the button that opened it.
    if (editing || !restoreEditFocus.current) return;
    restoreEditFocus.current = false;
    document.getElementById(controlId(question.id, 'edit'))?.focus();
  }, [editing, question.id]);

  function closeEditor(): void {
    restoreEditFocus.current = true;
    setEditing(false);
  }

  async function saveText(text: string): Promise<void> {
    const saved = await props.onChange({ text });
    if (saved) closeEditor();
  }

  return (
    <li className="question" data-status={question.status} id={rowDomId(question.id)} tabIndex={-1}>
      {editing ? (
        <QuestionEditor
          copy={copy}
          label={copy.editLabel}
          initialText={question.text}
          submitLabel={copy.save}
          submitButtonId={controlId(question.id, 'save')}
          busy={busy}
          focusOnOpen
          submitError={props.editError}
          onDraftChange={props.onDraftChange}
          onSubmit={(text) => void saveText(text)}
          onCancel={closeEditor}
        />
      ) : (
        <>
          <p className="question__text">{question.text}</p>
          <p className="question__meta">
            <span>{copy.sourceNames[question.source]}</span>
            {question.status === 'paused' ? (
              <StatusChip status="Paused" label={copy.pausedChip} />
            ) : null}
          </p>
          {props.canEdit ? (
            <div className="button-row">
              {isActive && props.showPriority ? (
                <QuestionButton
                  id={controlId(question.id, 'priority')}
                  label={`${copy.priority}: ${snippet}`}
                  pressed={question.isPriority}
                  disabled={busy || (props.priorityBlocked && !question.isPriority)}
                  describedBy={props.priorityBlocked ? PRIORITY_NOTE_ID : undefined}
                  onClick={() => void props.onChange({ isPriority: !question.isPriority })}
                >
                  {copy.priority}
                </QuestionButton>
              ) : null}
              {isActive ? (
                <QuestionButton
                  id={controlId(question.id, 'edit')}
                  label={`${copy.edit}: ${snippet}`}
                  disabled={busy}
                  onClick={() => setEditing(true)}
                >
                  {copy.edit}
                </QuestionButton>
              ) : null}
              <QuestionButton
                id={controlId(question.id, 'toggle')}
                label={`${isActive ? copy.turnOff : copy.turnOn}: ${snippet}`}
                disabled={busy}
                onClick={() => void props.onChange({ status: isActive ? 'disabled' : 'active' })}
              >
                {isActive ? copy.turnOff : copy.turnOn}
              </QuestionButton>
            </div>
          ) : null}
          {props.rowError !== null ? (
            <QuestionError
              message={props.rowError}
              dismissLabel={copy.dismiss}
              onDismiss={props.onDismissError}
            />
          ) : null}
        </>
      )}
    </li>
  );
}
