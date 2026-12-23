// The loaded question set: counters, the list, the folded list of turned-off
// questions, and (for a site that can be changed) the block for adding more.

import { EmptyState, Panel } from '../components';
import type { Language } from '../i18n';
import {
  changeOptions,
  neighbourRowIds,
  type Act,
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
import { QuestionTools } from './QuestionTools';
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

function Counters(props: { readonly data: QuestionsResponse; readonly copy: QuestionsCopy }) {
  const { data, copy } = props;
  const { limits } = data;
  if (limits === null) return null;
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

export function QuestionsBody(props: {
  readonly data: QuestionsResponse;
  readonly copy: QuestionsCopy;
  readonly language: Language;
  readonly siteId: string;
  readonly busy: boolean;
  readonly activeScope: ProblemScope | null;
  readonly outcome: string | null;
  readonly problem: Problem | null;
  readonly act: Act;
  readonly onDismissProblem: () => void;
  readonly onClearProblem: (scope: ProblemScope) => void;
  readonly onDismissOutcome: () => void;
}) {
  const { data, copy, busy, act, siteId, problem } = props;
  // Weekly checks run for an active site under an active or grace subscription;
  // anything else is a record of questions, not a set that is being asked.
  const canEdit = data.site.status === 'active' && data.access.state !== 'none';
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
          changeOptions(copy, question, change, neighbourRowIds(siblings, question)),
        )
      }
      onDismissError={props.onDismissProblem}
      onDraftChange={() => props.onClearProblem(`edit:${question.id}`)}
    />
  );

  return (
    <>
      <p className="questions-site technical">
        {copy.siteLine(data.site.name, data.site.domain, languageName ?? data.site.marketLanguage)}
      </p>
      {data.access.state === 'none' && data.access.reason !== null ? (
        <p role="status">{sitesCopy[props.language].noAccess[data.access.reason]}</p>
      ) : null}
      {data.site.status !== 'active' ? <p role="status">{copy.siteNotActive}</p> : null}
      <Counters data={data} copy={copy} />
      {active.length === 0 && inactive.length === 0 ? (
        <div id={EMPTY_ID} tabIndex={-1}>
          <EmptyState title={copy.emptyTitle} description={canEdit ? copy.emptyBody : undefined} />
        </div>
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
            {active.map((question) => renderRow(question, active))}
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
      {canEdit ? (
        <QuestionTools
          data={data}
          copy={copy}
          busy={busy}
          isGenerating={busy && props.activeScope === 'generate'}
          startOpen={active.length === 0 && inactive.length === 0}
          outcome={props.outcome}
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
    </>
  );
}
