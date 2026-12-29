// The loaded question set: counters, the list, the folded list of turned-off
// questions, and (for a site that can be changed) the block for adding more.

import { Fragment } from 'react';

import { EmptyState, Panel } from '../components';
import type { Language } from '../i18n';
import {
  canEditQuestions,
  changeOptions,
  createdQuestion,
  neighbourRowIds,
  previousQuestionId,
  type Act,
  type Outcome,
  type Problem,
  type ProblemScope,
} from './question-actions';
import {
  ADD_FIELD_ID,
  DISABLED_SUMMARY_ID,
  EMPTY_ID,
  GENERATE_ID,
  LIST_HEADING_ID,
  OUTCOME_ID,
  PRIORITY_NOTE_ID,
  TEMPLATES_BUTTON_ID,
  TOOLS_TOGGLE_ID,
} from './question-ids';
import { QuestionRow } from './QuestionRow';
import { QuestionTools, ROW_NOTE_ID } from './QuestionTools';
import {
  addQuestion,
  addTemplateQuestions,
  changeQuestion,
  generateQuestions,
  type QuestionChange,
  type QuestionView,
  type QuestionsResponse,
} from './questions-api';
import type { QuestionsCopy } from './questions-copy';
import { sitesCopy } from './sites-copy';

function Counters(props: {
  readonly data: QuestionsResponse;
  readonly copy: QuestionsCopy;
  readonly canEdit: boolean;
}) {
  const { data, copy, canEdit } = props;
  const { limits } = data;
  if (limits === null) return null;
  if (!canEdit) {
    // Nothing is asked now, so only what is saved is counted: no weekly wording,
    // no priority places, no generations.
    return (
      <div className="questions-counters">
        <p className="technical">
          {copy.questionCount(limits.countedQuestions, limits.questionLimit)}
        </p>
      </div>
    );
  }
  return (
    <div className="questions-counters">
      <p className="technical">
        {limits.allAskedWeekly
          ? copy.questionCount(limits.countedQuestions, limits.questionLimit)
          : copy.counters({
              counted: limits.countedQuestions,
              limit: limits.questionLimit,
              priority: limits.countedPriority,
              priorityLimit: limits.priorityLimit,
            })}
      </p>
      {limits.allAskedWeekly ? <p>{copy.allAskedWeekly}</p> : null}
      {limits.pausedQuestions > 0 ? (
        <p role="status">{copy.pausedByLimit(limits.pausedQuestions)}</p>
      ) : null}
      <p className="technical">
        {copy.generationsLine(limits.generationsUsed, limits.generationsAllowed)}
      </p>
    </div>
  );
}

/** The short result of a row action, shown in the list where the row is (or was). */
function RowNote(props: { readonly message: string }) {
  return (
    <li id={ROW_NOTE_ID} tabIndex={-1} className="questions-note">
      <p>{props.message}</p>
    </li>
  );
}

export function QuestionsBody(props: {
  readonly data: QuestionsResponse;
  readonly copy: QuestionsCopy;
  readonly language: Language;
  readonly siteId: string;
  readonly busy: boolean;
  readonly activeScope: ProblemScope | null;
  readonly outcome: Outcome | null;
  readonly problem: Problem | null;
  readonly act: Act;
  readonly onDismissProblem: () => void;
  readonly onClearProblem: (scope: ProblemScope) => void;
  readonly onDismissOutcome: () => void;
}) {
  const { data, copy, busy, act, siteId, problem } = props;
  const canEdit = canEditQuestions(data);
  const { limits } = data;
  const active = data.questions.filter((question) => question.status === 'active');
  const inactive = data.questions.filter((question) => question.status !== 'active');
  const showPriority = canEdit && limits !== null && !limits.allAskedWeekly;
  const priorityBlocked = limits !== null && limits.countedPriority >= limits.priorityLimit;
  const languageName = sitesCopy[props.language].languageNames[data.site.marketLanguage];

  if (data.access.state === 'none' && data.questions.length === 0) {
    const reason = data.access.reason ?? 'no-subscription';
    return (
      <Panel>
        <p role="status">{sitesCopy[props.language].noAccess[reason]}</p>
      </Panel>
    );
  }

  const isEmpty = active.length === 0 && inactive.length === 0;
  // A row action's result is shown in the list when the list has the place for it.
  const noteAfter = props.outcome?.noteAfter;
  const hasListNote =
    props.outcome !== null &&
    noteAfter !== undefined &&
    (noteAfter === null ? active.length > 0 : active.some((question) => question.id === noteAfter));

  const messageFor = (scope: ProblemScope): string | null =>
    problem?.scope === scope ? problem.message : null;

  const renderRow = (question: QuestionView, siblings: readonly QuestionView[]) => (
    <QuestionRow
      key={question.id}
      question={question}
      copy={copy}
      busy={busy}
      canEdit={canEdit}
      showPriority={showPriority && question.status === 'active'}
      priorityBlocked={showPriority && priorityBlocked}
      rowError={messageFor(`row:${question.id}`)}
      editError={messageFor(`edit:${question.id}`)}
      onChange={(change: QuestionChange) =>
        act(
          () => changeQuestion(siteId, question.id, change),
          changeOptions(copy, question, change, {
            neighbours: neighbourRowIds(siblings, question),
            previousId: previousQuestionId(siblings, question),
          }),
        )
      }
      onDismissError={props.onDismissProblem}
      onDraftChange={() => props.onClearProblem(`edit:${question.id}`)}
    />
  );

  const note = hasListNote && props.outcome !== null ? props.outcome.message : null;
  return (
    <>
      <p className="questions-site technical">
        {copy.siteLine(data.site.name, data.site.domain, languageName ?? data.site.marketLanguage)}
      </p>
      {data.access.state === 'none' && data.access.reason !== null ? (
        <p role="status">{sitesCopy[props.language].noAccess[data.access.reason]}</p>
      ) : null}
      {data.site.status !== 'active' ? <p role="status">{copy.siteNotActive}</p> : null}
      <Counters data={data} copy={copy} canEdit={canEdit} />
      {isEmpty ? (
        <div id={EMPTY_ID} tabIndex={-1}>
          <EmptyState title={copy.emptyTitle} description={canEdit ? copy.emptyBody : undefined} />
        </div>
      ) : null}
      {/* The tools sit between the counters and the list, in the same place for an
          empty and a filled set, so a long list is not ahead of them in the tab order. */}
      {canEdit ? (
        <QuestionTools
          data={data}
          copy={copy}
          busy={busy}
          isGenerating={busy && props.activeScope === 'generate'}
          startOpen={isEmpty}
          outcome={props.outcome?.message ?? null}
          isOutcomeInList={hasListNote}
          errors={{
            generate: messageFor('generate'),
            templates: messageFor('templates'),
            add: messageFor('add'),
          }}
          onGenerate={() =>
            void act(() => generateQuestions(siteId), {
              scope: 'generate',
              focusOnSuccess: () => [OUTCOME_ID, GENERATE_ID],
              focusOnFailure: [GENERATE_ID],
            })
          }
          onApplyTemplates={(niche) =>
            void act(() => addTemplateQuestions(siteId, niche), {
              scope: 'templates',
              focusOnSuccess: () => [OUTCOME_ID, TOOLS_TOGGLE_ID],
              focusOnFailure: [TEMPLATES_BUTTON_ID, TOOLS_TOGGLE_ID],
            })
          }
          onAdd={(text) =>
            act(() => addQuestion(siteId, text), {
              scope: 'add',
              focusOnSuccess: () => [ADD_FIELD_ID],
              focusOnFailure: [ADD_FIELD_ID],
              announce: copy.announceAdded,
              noteAfter: (added) => createdQuestion(added, text)?.id,
            })
          }
          onDismissOutcome={() => {
            props.onDismissOutcome();
            document.getElementById(TOOLS_TOGGLE_ID)?.focus();
          }}
          onDismissError={() => props.onDismissProblem()}
          onDraftChange={() => props.onClearProblem('add')}
        />
      ) : null}
      {active.length > 0 ? (
        <section aria-labelledby={LIST_HEADING_ID}>
          <h2 id={LIST_HEADING_ID} tabIndex={-1} className="questions-heading">
            {canEdit ? copy.activeTitle(active.length) : copy.savedTitle(active.length)}
          </h2>
          {showPriority && priorityBlocked ? (
            <p id={PRIORITY_NOTE_ID} className="field__hint">
              {copy.priorityLimitNote}
            </p>
          ) : null}
          <ul className="questions-list">
            {note !== null && noteAfter === null ? <RowNote message={note} /> : null}
            {active.map((question) => (
              <Fragment key={question.id}>
                {renderRow(question, active)}
                {note !== null && noteAfter === question.id ? <RowNote message={note} /> : null}
              </Fragment>
            ))}
          </ul>
        </section>
      ) : null}
      {inactive.length > 0 ? (
        <details className="questions-disabled">
          <summary id={DISABLED_SUMMARY_ID}>{copy.disabledTitle(inactive.length)}</summary>
          <p>{copy.disabledHint}</p>
          <ul className="questions-list">
            {inactive.map((question) => renderRow(question, inactive))}
          </ul>
        </details>
      ) : null}
    </>
  );
}
