// The ways to fill a question set: generate, start from a niche template, or type
// one. On a set that already has questions this block is folded away below the
// list; on an empty one it is open, next to the empty state.

import { useState } from 'react';

import { Panel, SelectField } from '../components';
import {
  ADD_FIELD_ID,
  GENERATE_ID,
  GENERATE_REASON_ID,
  OUTCOME_ID,
  TEMPLATES_BUTTON_ID,
  TOOLS_PANEL_ID,
  TOOLS_TOGGLE_ID,
} from './question-ids';
import { QuestionButton } from './QuestionButton';
import { QuestionEditor } from './QuestionEditor';
import { QuestionError } from './QuestionError';
import { NICHE_KEYS, type NicheKey, type QuestionsResponse } from './questions-api';
import type { QuestionsCopy } from './questions-copy';

export interface ToolErrors {
  readonly generate: string | null;
  readonly templates: string | null;
  readonly add: string | null;
}

function OutcomeRegion(props: {
  readonly outcome: string | null;
  readonly copy: QuestionsCopy;
  readonly onDismiss: () => void;
}) {
  const hasOutcome = props.outcome !== null && props.outcome !== '';
  // The status region is always on the page: a region added together with its
  // text is announced unreliably, one whose text changes is not.
  return (
    <div className="questions-outcome" data-empty={!hasOutcome}>
      <div role="status" className="questions-outcome__text">
        {hasOutcome ? (
          <p id={OUTCOME_ID} tabIndex={-1}>
            {props.outcome}
          </p>
        ) : null}
      </div>
      {hasOutcome ? (
        <QuestionButton onClick={props.onDismiss}>{props.copy.dismiss}</QuestionButton>
      ) : null}
    </div>
  );
}

function TemplatesPanel(props: {
  readonly copy: QuestionsCopy;
  readonly data: QuestionsResponse;
  readonly busy: boolean;
  readonly blockedReason: string | null;
  readonly error: string | null;
  readonly onApply: (niche: NicheKey) => void;
  readonly onDismissError: () => void;
}) {
  const { copy, data } = props;
  const [chosen, setChosen] = useState<NicheKey | ''>(data.detectedNiche ?? '');
  return (
    <Panel>
      <h3 className="panel__label">{copy.templatesTitle}</h3>
      <div className="questions-templates">
        <SelectField
          label={copy.nicheLabel}
          value={chosen}
          onChange={(value) => setChosen(value as NicheKey | '')}
          options={[
            { value: '', label: copy.chooseNiche },
            ...NICHE_KEYS.map((key) => ({ value: key, label: copy.nicheNames[key] })),
          ]}
        />
        <QuestionButton
          id={TEMPLATES_BUTTON_ID}
          disabled={props.busy || chosen === '' || props.blockedReason !== null}
          onClick={() => chosen !== '' && props.onApply(chosen)}
        >
          {copy.addTemplates}
        </QuestionButton>
      </div>
      {props.blockedReason !== null ? <p className="field__hint">{props.blockedReason}</p> : null}
      {props.error !== null ? (
        <QuestionError
          message={props.error}
          dismissLabel={copy.dismiss}
          onDismiss={props.onDismissError}
        />
      ) : null}
    </Panel>
  );
}

/** Why Generate cannot be pressed right now, in one line; null when it can. */
function generateBlockedReason(
  copy: QuestionsCopy,
  data: QuestionsResponse,
  hasRoom: boolean,
): string | null {
  const { limits } = data;
  if (data.access.state !== 'active') return copy.errors.MONITORING_IN_GRACE ?? null;
  if (!hasRoom) return copy.noRoom;
  if (limits !== null && limits.generationsUsed >= limits.generationsAllowed) {
    return copy.generationsUsedUp;
  }
  return null;
}

export function QuestionTools(props: {
  readonly data: QuestionsResponse;
  readonly copy: QuestionsCopy;
  readonly busy: boolean;
  readonly isGenerating: boolean;
  readonly startOpen: boolean;
  readonly outcome: string | null;
  readonly errors: ToolErrors;
  readonly onGenerate: () => void;
  readonly onApplyTemplates: (niche: NicheKey) => void;
  /** Resolves true when the question was added. */
  readonly onAdd: (text: string) => Promise<boolean>;
  readonly onDismissOutcome: () => void;
  readonly onDismissError: (which: 'generate' | 'templates') => void;
  readonly onDraftChange: () => void;
}) {
  const { data, copy, busy } = props;
  const [isOpen, setIsOpen] = useState(props.startOpen);
  const [formVersion, setFormVersion] = useState(0);
  const { limits } = data;
  const hasRoom = limits === null || limits.countedQuestions < limits.questionLimit;
  const generateReason = generateBlockedReason(copy, data, hasRoom);
  const noRoomReason = hasRoom ? null : copy.noRoom;

  function add(text: string): void {
    void props.onAdd(text).then((added) => {
      // The form is rebuilt only for an accepted question; a refused one keeps
      // what was typed so it can be fixed.
      if (added) setFormVersion((version) => version + 1);
    });
  }

  return (
    <section className="questions-tools">
      <QuestionButton
        id={TOOLS_TOGGLE_ID}
        expanded={isOpen}
        controls={TOOLS_PANEL_ID}
        onClick={() => setIsOpen((open) => !open)}
      >
        {copy.toolsTitle}
      </QuestionButton>
      <OutcomeRegion outcome={props.outcome} copy={copy} onDismiss={props.onDismissOutcome} />
      {isOpen ? (
        <div id={TOOLS_PANEL_ID} className="questions-tools__panel">
          <div className="button-row">
            <QuestionButton
              id={GENERATE_ID}
              variant="primary"
              disabled={busy || generateReason !== null}
              describedBy={generateReason !== null ? GENERATE_REASON_ID : undefined}
              onClick={props.onGenerate}
            >
              {props.isGenerating ? copy.generating : copy.generate}
            </QuestionButton>
          </div>
          {generateReason !== null ? (
            <p id={GENERATE_REASON_ID} className="field__hint">
              {generateReason}
            </p>
          ) : null}
          {props.errors.generate !== null ? (
            <QuestionError
              message={props.errors.generate}
              dismissLabel={copy.dismiss}
              onDismiss={() => props.onDismissError('generate')}
            />
          ) : null}
          <TemplatesPanel
            key={data.detectedNiche ?? 'none'}
            copy={copy}
            data={data}
            busy={busy}
            blockedReason={noRoomReason}
            error={props.errors.templates}
            onApply={props.onApplyTemplates}
            onDismissError={() => props.onDismissError('templates')}
          />
          <Panel>
            <h3 className="panel__label">{copy.addTitle}</h3>
            <QuestionEditor
              key={formVersion}
              copy={copy}
              label={copy.addLabel}
              initialText=""
              placeholder={copy.addPlaceholder}
              submitLabel={copy.addButton}
              fieldId={ADD_FIELD_ID}
              busy={busy}
              focusOnOpen={formVersion > 0}
              submitError={props.errors.add}
              blockedReason={noRoomReason}
              onDraftChange={props.onDraftChange}
              onSubmit={add}
            />
          </Panel>
        </div>
      ) : null}
    </section>
  );
}
