// One question across the weeks: what each assistant answered, which model it
// was, every attempt (a retry or a re-check is its own row), the sources it cited
// and the other businesses it named. This is the one place the assistants' own
// answer text appears. Its address is /monitoring/sites/:siteId/questions/:questionId.

import { useCallback, useEffect, useRef, useState } from 'react';

import { LoadingState, StatusChip, Window } from '../components';
import type { Language } from '../i18n';
import {
  externalHttpsUrl,
  formatMoment,
  hostOf,
  loadQuestionDetail,
  type AnswerStatus,
  type AnswerView,
  type QuestionDetailEngineView,
  type QuestionDetailPeriodView,
  type QuestionDetailResponse,
} from './dashboard-api';
import { dashboardCopy, periodText, resultText, type DashboardCopy } from './dashboard-copy';
import { MonitoringLink } from './MonitoringLink';
import { loadFailureOf, type LoadFailure } from './question-actions';
import { LOAD_ERROR_ID, ResultsLoadFailed } from './SiteDashboard';
import { sitesCopy } from './sites-copy';
import '../styles/monitoring-base.css';
import '../styles/monitoring-dashboard.css';

const TITLE_ID = 'question-detail-title';

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly reason: LoadFailure }
  | { readonly kind: 'ready'; readonly data: QuestionDetailResponse };

/** The status words the shared chip colours by; the label shown is the translated one. */
const CHIP_STATUS: Readonly<Record<AnswerStatus, string>> = {
  ok: 'Completed',
  failed: 'Failed',
  refused: 'Partial',
  'budget-skipped': 'Skipped',
};

function Citations(props: { readonly copy: DashboardCopy; readonly answer: AnswerView }) {
  const { copy, answer } = props;
  return (
    <>
      <h5 className="dash-subtitle">{copy.citationsTitle}</h5>
      {answer.citations.length === 0 ? (
        <p className="muted">{copy.noCitations}</p>
      ) : (
        <ul className="dash-list">
          {answer.citations.map((citation) => {
            const href = externalHttpsUrl(citation.url);
            const label = citation.title ?? hostOf(citation.url);
            return (
              <li key={citation.url} className="dash-list__item">
                {href === null ? (
                  // An address that is not https is shown, never offered as a link.
                  <span className="technical">{label}</span>
                ) : (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {label}
                    <span className="sr-only"> ({copy.newTab})</span>
                  </a>
                )}
                <span className="technical muted">{hostOf(citation.url)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Answer(props: {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly answer: AnswerView;
  readonly timeZone: string;
}) {
  const { language, copy, answer, timeZone } = props;
  const body =
    answer.text !== null ? (
      <>
        <h5 className="dash-subtitle">{copy.answerText}</h5>
        <p className="dash-answer__text">{answer.text}</p>
      </>
    ) : (
      <p className="muted">{answer.status === 'ok' ? copy.textPurged : copy.noText}</p>
    );
  return (
    <li className="dash-answer">
      <div className="dash-list__main">
        <strong>{copy.attempt(answer.attempt)}</strong>
        <StatusChip
          status={CHIP_STATUS[answer.status]}
          label={copy.answerStatuses[answer.status]}
        />
      </div>
      <p className="muted">
        {copy.askedAt(formatMoment(answer.askedAt, timeZone, language), timeZone)}
      </p>
      {body}
      <Citations copy={copy} answer={answer} />
      {answer.competitors.length === 0 ? null : (
        <>
          <h5 className="dash-subtitle">{copy.namedBusinesses}</h5>
          <p>{answer.competitors.join(', ')}</p>
        </>
      )}
    </li>
  );
}

function EngineResult(props: {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly engine: QuestionDetailEngineView;
  readonly timeZone: string;
}) {
  const { language, copy, engine, timeZone } = props;
  const result = engine.result;
  const confirmation = result === null ? '' : copy.confirmations[result.confirmation];
  return (
    <li className="dash-engine" data-engine={engine.engine}>
      <h4 className="dash-card__title">{copy.engineNames[engine.engine]}</h4>
      <p>
        <span
          className={`status-chip status-chip--${engine.searchMode === 'model-knowledge' ? 'warning' : 'info'}`}
        >
          {copy.searchModes[engine.searchMode]}
        </span>
      </p>
      <p className="technical muted">{copy.modelLabel(engine.modelId)}</p>
      <p>
        <strong>
          {copy.resultLine(result === null ? copy.noAnswer : resultText(copy, result))}
        </strong>
        {confirmation === '' ? null : <span className="muted"> ({confirmation})</span>}
      </p>
      <ol className="dash-answers">
        {engine.answers.map((answer) => (
          <Answer
            key={answer.id}
            language={language}
            copy={copy}
            answer={answer}
            timeZone={timeZone}
          />
        ))}
      </ol>
    </li>
  );
}

function Period(props: {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly period: QuestionDetailPeriodView;
  readonly timeZone: string;
  readonly isOpen: boolean;
}) {
  const { language, copy, period, timeZone, isOpen } = props;
  return (
    <details className="panel dash-period" open={isOpen} data-period={period.periodKey}>
      <summary>{periodText(copy, language, period.periodKey)}</summary>
      <ul className="dash-engines">
        {period.engines.map((engine) => (
          <EngineResult
            key={engine.engine}
            language={language}
            copy={copy}
            engine={engine}
            timeZone={timeZone}
          />
        ))}
      </ul>
    </details>
  );
}

function QuestionBody(props: {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly data: QuestionDetailResponse;
}) {
  const { language, copy, data } = props;
  const { question } = data;
  const languageName = sitesCopy[language].languageNames[question.language] ?? question.language;
  return (
    <>
      <h3 className="dash-question-heading">{question.text}</h3>
      <p className="dash-question__head">
        <span>{copy.questionLine(languageName)}</span>
        {question.isPriority ? (
          <span className="status-chip status-chip--info">{copy.priorityChip}</span>
        ) : null}
        {question.status === 'active' ? null : (
          <span className="status-chip status-chip--neutral">
            {copy.questionStatuses[question.status]}
          </span>
        )}
      </p>
      {data.periods.length === 0 ? (
        <p className="muted">{copy.noPeriods}</p>
      ) : (
        <>
          <p className="muted">{copy.attemptsNote}</p>
          {data.periods.map((period, index) => (
            <Period
              key={`${period.cadence}-${period.periodKey}`}
              language={language}
              copy={copy}
              period={period}
              timeZone={data.displayTimeZone}
              isOpen={index === 0}
            />
          ))}
        </>
      )}
    </>
  );
}

export function QuestionDetailScreen(props: {
  readonly language: Language;
  readonly siteId: string;
  readonly questionId: string;
}) {
  const { language, siteId, questionId } = props;
  const copy = dashboardCopy[language];
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const wasRetry = useRef(false);

  const load = useCallback(
    async (isRetry: boolean, isCurrent: () => boolean) => {
      wasRetry.current = isRetry;
      setState({ kind: 'loading' });
      try {
        const data = await loadQuestionDetail(siteId, questionId);
        if (isCurrent()) setState({ kind: 'ready', data });
      } catch (caught) {
        if (isCurrent()) setState({ kind: 'failed', reason: loadFailureOf(caught) });
      }
    },
    [siteId, questionId],
  );

  useEffect(() => {
    let isActive = true;
    void load(false, () => isActive);
    return () => {
      isActive = false;
    };
  }, [load]);

  useEffect(() => {
    document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
  }, [siteId, questionId]);
  useEffect(() => {
    if (state.kind === 'failed') document.getElementById(LOAD_ERROR_ID)?.focus();
    else if (state.kind === 'ready' && wasRetry.current) {
      document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
    }
  }, [state.kind]);

  return (
    <Window title={copy.windowTitle} className="monitoring-window dashboard-screen">
      <div className="dash-nav">
        <MonitoringLink to={`/monitoring/sites/${encodeURIComponent(siteId)}`}>
          <span aria-hidden="true">{'← '}</span>
          {copy.backToResults}
        </MonitoringLink>
      </div>
      <h2 id={TITLE_ID} tabIndex={-1} className="dash-title">
        {copy.questionPageTitle}
      </h2>
      {state.kind === 'loading' ? (
        <div role="status" aria-label={copy.loading}>
          <LoadingState />
        </div>
      ) : null}
      {state.kind === 'failed' ? (
        <ResultsLoadFailed
          copy={copy}
          reason={state.reason}
          notFoundText={copy.questionNotFound}
          onRetry={() => void load(true, () => true)}
        />
      ) : null}
      {state.kind === 'ready' ? (
        <QuestionBody language={language} copy={copy} data={state.data} />
      ) : null}
    </Window>
  );
}
