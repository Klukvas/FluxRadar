// The question set of one monitored site: what is asked every week, which
// questions are priority, and how to add, change, turn off or generate them.
//
// Every limit is the server's. This screen shows the counters and relays a
// refusal in words; it never decides one. Its address is
// /monitoring/sites/:siteId/questions.

import { useCallback, useEffect, useState } from 'react';

import { ApiRequestError } from '../api';
import {
  Button,
  EmptyState,
  LoadingState,
  Notice,
  Panel,
  SelectField,
  StatusChip,
  Window,
} from '../components';
import type { Language } from '../i18n';
import { QuestionEditor } from './QuestionEditor';
import {
  NICHE_KEYS,
  addQuestion,
  addTemplateQuestions,
  changeQuestion,
  generateQuestions,
  loadQuestions,
  type GenerationResponse,
  type NicheKey,
  type QuestionChange,
  type QuestionView,
  type QuestionsResponse,
} from './questions-api';
import { questionsCopy, type QuestionsCopy } from './questions-copy';
import { sitesCopy } from './sites-copy';
import '../styles/monitoring-base.css';
import '../styles/monitoring-questions.css';

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly data: QuestionsResponse };

function errorMessage(copy: QuestionsCopy, caught: unknown): string {
  const code = caught instanceof ApiRequestError ? caught.code : null;
  return (code !== null ? copy.errors[code] : undefined) ?? copy.genericError;
}

function isGeneration(response: QuestionsResponse): response is GenerationResponse {
  return 'generation' in response;
}

/** What the customer is told after a generation or a template request. */
function outcomeMessage(copy: QuestionsCopy, response: GenerationResponse): string {
  const { added, notice, source } = response.generation;
  const parts: string[] = [];
  if (notice !== null) parts.push(copy.generationNotices[notice]);
  if (added > 0)
    parts.push(source === 'ai' ? copy.generationAdded(added) : copy.templatesAdded(added));
  return parts.join(' ');
}

function QuestionRow(props: {
  readonly question: QuestionView;
  readonly copy: QuestionsCopy;
  readonly busy: boolean;
  readonly canEdit: boolean;
  readonly showPriority: boolean;
  readonly onChange: (change: QuestionChange) => void;
}) {
  const { question, copy, busy } = props;
  const [editing, setEditing] = useState(false);
  const isActive = question.status === 'active';
  return (
    <li className="question" data-status={question.status}>
      {editing ? (
        <QuestionEditor
          copy={copy}
          label={copy.editLabel}
          initialText={question.text}
          submitLabel={copy.save}
          busy={busy}
          focusOnOpen
          onSubmit={(text) => {
            props.onChange({ text });
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          <p className="question__text">{question.text}</p>
          <p className="question__meta">
            <span>{copy.sourceNames[question.source]}</span>
            {question.isPriority ? (
              <StatusChip status="Completed" label={copy.priorityChip} />
            ) : null}
            {question.status === 'paused' ? (
              <StatusChip status="Paused" label={copy.pausedChip} />
            ) : null}
          </p>
          {props.canEdit ? (
            <div className="button-row">
              {isActive && props.showPriority ? (
                <button
                  className="button"
                  type="button"
                  aria-pressed={question.isPriority}
                  disabled={busy}
                  onClick={() => props.onChange({ isPriority: !question.isPriority })}
                >
                  {question.isPriority ? copy.removePriority : copy.markPriority}
                </button>
              ) : null}
              {isActive ? (
                <Button disabled={busy} onClick={() => setEditing(true)}>
                  {copy.edit}
                </Button>
              ) : null}
              <Button
                disabled={busy}
                onClick={() => props.onChange({ status: isActive ? 'disabled' : 'active' })}
              >
                {isActive ? copy.turnOff : copy.turnOn}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </li>
  );
}

function TemplatesPanel(props: {
  readonly copy: QuestionsCopy;
  readonly data: QuestionsResponse;
  readonly busy: boolean;
  readonly onApply: (niche: NicheKey) => void;
}) {
  const { copy, data } = props;
  const [chosen, setChosen] = useState<NicheKey | ''>(data.detectedNiche ?? '');
  return (
    <Panel title={copy.templatesTitle}>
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
        <Button
          disabled={props.busy || chosen === ''}
          onClick={() => chosen !== '' && props.onApply(chosen)}
        >
          {copy.addTemplates}
        </Button>
      </div>
    </Panel>
  );
}

export function QuestionsScreen(props: { readonly language: Language; readonly siteId: string }) {
  const { language, siteId } = props;
  const copy = questionsCopy[language];
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [formVersion, setFormVersion] = useState(0);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      setState({ kind: 'ready', data: await loadQuestions(siteId) });
    } catch {
      setState({ kind: 'failed' });
    }
  }, [siteId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(action: () => Promise<QuestionsResponse>): Promise<void> {
    setBusy(true);
    setProblem(null);
    setOutcome(null);
    try {
      const response = await action();
      setState({ kind: 'ready', data: response });
      if (isGeneration(response)) setOutcome(outcomeMessage(copy, response));
    } catch (caught) {
      setProblem(errorMessage(copy, caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Window title={copy.windowTitle} className="monitoring-window questions-screen">
      <p>{copy.intro}</p>
      {problem !== null ? (
        <Notice message={problem} onClose={() => setProblem(null)} closeLabel="OK" />
      ) : null}
      {state.kind === 'loading' ? (
        <div role="status" aria-label={copy.loading}>
          <LoadingState />
        </div>
      ) : null}
      {state.kind === 'failed' ? (
        <EmptyState
          title={copy.loadFailed}
          action={<Button onClick={() => void load()}>{copy.retry}</Button>}
        />
      ) : null}
      {state.kind === 'ready' ? (
        <QuestionsBody
          data={state.data}
          copy={copy}
          language={language}
          busy={busy}
          outcome={outcome}
          formVersion={formVersion}
          act={act}
          siteId={siteId}
          onAdded={() => setFormVersion((version) => version + 1)}
        />
      ) : null}
    </Window>
  );
}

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

function QuestionsBody(props: {
  readonly data: QuestionsResponse;
  readonly copy: QuestionsCopy;
  readonly language: Language;
  readonly busy: boolean;
  readonly outcome: string | null;
  readonly formVersion: number;
  readonly siteId: string;
  readonly act: (action: () => Promise<QuestionsResponse>) => Promise<void>;
  readonly onAdded: () => void;
}) {
  const { data, copy, busy, act, siteId } = props;
  const canEdit = data.site.status === 'active' && data.access.state !== 'none';
  const limits = data.limits;
  const active = data.questions.filter((question) => question.status === 'active');
  const inactive = data.questions.filter((question) => question.status !== 'active');
  const hasRoom = limits === null || limits.countedQuestions < limits.questionLimit;
  const generationsLeft = limits !== null && limits.generationsUsed < limits.generationsAllowed;
  const canGenerate = canEdit && data.access.state === 'active' && generationsLeft && hasRoom;
  const languageName = sitesCopy[props.language].languageNames[data.site.marketLanguage];

  if (data.access.state === 'none' && data.questions.length === 0) {
    const reason = data.access.reason ?? 'no-subscription';
    return (
      <Panel>
        <p role="status">{sitesCopy[props.language].noAccess[reason]}</p>
      </Panel>
    );
  }

  const change = (question: QuestionView, patch: QuestionChange) =>
    void act(() => changeQuestion(siteId, question.id, patch));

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
      {props.outcome !== null && props.outcome !== '' ? (
        <p className="questions-outcome" role="status">
          {props.outcome}
        </p>
      ) : null}
      {canEdit ? (
        <>
          <div className="button-row">
            <Button
              variant="primary"
              disabled={busy || !canGenerate}
              onClick={() => void act(() => generateQuestions(siteId))}
            >
              {busy ? copy.generating : copy.generate}
            </Button>
          </div>
          {!generationsLeft && limits !== null ? <p>{copy.generationsUsedUp}</p> : null}
          <TemplatesPanel
            key={data.detectedNiche ?? 'none'}
            copy={copy}
            data={data}
            busy={busy}
            onApply={(niche) => void act(() => addTemplateQuestions(siteId, niche))}
          />
          <Panel title={copy.addTitle}>
            <QuestionEditor
              key={props.formVersion}
              copy={copy}
              label={copy.addLabel}
              initialText=""
              placeholder={copy.addPlaceholder}
              submitLabel={copy.addButton}
              busy={busy}
              onSubmit={(text) => {
                void act(() => addQuestion(siteId, text)).then(props.onAdded);
              }}
            />
          </Panel>
        </>
      ) : null}
      {active.length === 0 && inactive.length === 0 ? (
        <EmptyState title={copy.emptyTitle} description={copy.emptyBody} />
      ) : null}
      {active.length > 0 ? (
        <section aria-label={copy.activeTitle(active.length)}>
          <h2 className="questions-heading">{copy.activeTitle(active.length)}</h2>
          <ul className="questions-list">
            {active.map((question) => (
              <QuestionRow
                key={question.id}
                question={question}
                copy={copy}
                busy={busy}
                canEdit={canEdit}
                showPriority={limits !== null && !limits.allAskedWeekly}
                onChange={(patch) => change(question, patch)}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {inactive.length > 0 ? (
        <details className="questions-disabled">
          <summary>{copy.disabledTitle(inactive.length)}</summary>
          <p>{copy.disabledHint}</p>
          <ul className="questions-list">
            {inactive.map((question) => (
              <QuestionRow
                key={question.id}
                question={question}
                copy={copy}
                busy={busy}
                canEdit={canEdit}
                showPriority={false}
                onChange={(patch) => change(question, patch)}
              />
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}
