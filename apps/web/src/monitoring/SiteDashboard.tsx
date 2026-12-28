// The results of one monitored site, answering three things at a glance: do the AI
// assistants recommend the site, whom do they recommend instead, and where is the
// site missing. Its address is /monitoring/sites/:siteId.
//
// The server computes every figure. This screen labels each one with its engine
// and its period, says plainly when a number is thin (collecting, not re-checked,
// skipped for budget) and never turns a missing week into a zero.

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

import { EmptyState, LoadingState, Window } from '../components';
import type { Language } from '../i18n';
import { CompetitorsPanel } from './CompetitorsPanel';
import {
  formatDeltaPp,
  formatMoment,
  formatPeriodDay,
  formatRank,
  formatShare,
  hostOf,
  loadSiteDashboard,
  questionDetailPath,
  serviceMonthStart,
  type EngineOrHeadline,
  type EngineTrendView,
  type QuestionResultRowView,
  type SearchMode,
  type SiteDashboardResponse,
  type VisibilityShareView,
} from './dashboard-api';
import {
  budgetStopText,
  dashboardCopy,
  periodText,
  resultText,
  windowText,
  withPooledHeadline,
  type DashboardCopy,
} from './dashboard-copy';
import { DIRECTORIES_ID, LocalDirectoriesPanel } from './LocalDirectoriesPanel';
import { MethodNote } from './MethodNote';
import { MonitoringLink } from './MonitoringLink';
import { loadFailureOf, type LoadFailure } from './question-actions';
import { ACTIONS_ID, ActionsPanel } from './ActionsPanel';
import { AlertsPanel } from './AlertsPanel';
import { SourcesPanel } from './SourcesPanel';
import { UsagePanel } from './UsagePanel';
import { VisibilityTrendChart } from './VisibilityTrendChart';
import '../styles/monitoring-base.css';
import '../styles/monitoring-dashboard.css';

const TITLE_ID = 'dashboard-title';
const SUBSCRIPTION_PATH = '/monitoring/subscription';
export const LOAD_ERROR_ID = 'dashboard-load-error';

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly reason: LoadFailure }
  | { readonly kind: 'ready'; readonly data: SiteDashboardResponse };

interface ViewContext {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly data: SiteDashboardResponse;
}

function loadFailureText(copy: DashboardCopy, reason: LoadFailure): string {
  if (reason === 'rate-limited') return copy.loadRateLimited;
  return reason === 'not-found' ? copy.loadNotFound : copy.loadFailed;
}

/** The "could not load" alert both results screens show; a missing site has nothing to retry. */
export function ResultsLoadFailed(props: {
  readonly copy: DashboardCopy;
  readonly reason: LoadFailure;
  readonly onRetry: () => void;
  /** What a missing thing is called here: the site by default, or a question. */
  readonly notFoundText?: string;
}) {
  const text =
    props.reason === 'not-found' && props.notFoundText !== undefined
      ? props.notFoundText
      : loadFailureText(props.copy, props.reason);
  return (
    <div id={LOAD_ERROR_ID} tabIndex={-1} className="alert dash-load-error" role="alert">
      <div className="alert__body">
        <strong>{text}</strong>
        {props.reason === 'not-found' ? null : (
          <div className="button-row">
            <button type="button" className="button button--default" onClick={props.onRetry}>
              {props.copy.retry}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Notice(props: { readonly children: string; readonly action?: ReactNode }) {
  return (
    <div className="dash-notice" role="status">
      {props.children}
      {props.action === undefined ? null : (
        <div className="dash-notice__action">{props.action}</div>
      )}
    </div>
  );
}

/** A link inside the page: it scrolls to a panel's heading and moves focus there. */
function PanelLink(props: { readonly targetId: string; readonly children: ReactNode }) {
  const jump = (event: MouseEvent<HTMLAnchorElement>) => {
    const target = document.getElementById(props.targetId);
    if (target === null) return;
    event.preventDefault();
    target.scrollIntoView({ block: 'start' });
    target.focus({ preventScroll: true });
  };
  return (
    <a href={`#${props.targetId}`} onClick={jump}>
      {props.children}
    </a>
  );
}

/** The "where to appear" panel. */
function DirectoriesLink(props: { readonly children: ReactNode }) {
  return <PanelLink targetId={DIRECTORIES_ID}>{props.children}</PanelLink>;
}

function DirectoriesPointer({ copy, data }: ViewContext) {
  if (data.localDirectories.length === 0) return null;
  const missing = data.localDirectories.filter(
    (directory) => directory.presence === 'not-found-in-answers',
  ).length;
  return (
    <p className="dash-jump">
      <DirectoriesLink>{copy.jumpToDirectories}</DirectoriesLink> {copy.jumpMissing(missing)}
    </p>
  );
}

function Notices({ copy, language, data }: ViewContext) {
  const { site, usage, state } = data;
  const isPaused = site.status !== 'active' || site.accessState === 'none';
  const pausedWhy =
    site.status !== 'active' ? copy.pausedReasons[site.pausedReason ?? 'user'] : copy.noAccess;
  const run = usage.latestRun;
  return (
    <>
      {isPaused ? (
        <Notice
          action={
            // A site the customer paused is resumed from the list of sites, not here.
            site.status !== 'active' && (site.pausedReason ?? 'user') === 'user' ? (
              <MonitoringLink to="/monitoring">{copy.resumeLink}</MonitoringLink>
            ) : (
              <MonitoringLink to={SUBSCRIPTION_PATH}>{copy.subscriptionLink}</MonitoringLink>
            )
          }
        >
          {state === 'empty'
            ? `${copy.pausedTitle} ${pausedWhy}`
            : `${copy.pausedTitle} ${pausedWhy} ${copy.pausedKeep}`}
        </Notice>
      ) : null}
      {run?.status === 'budget-stopped' ? (
        <Notice>{budgetStopText(copy, language, run)}</Notice>
      ) : null}
      {run?.status === 'deferred' ? <Notice>{copy.deferred}</Notice> : null}
      {state === 'collecting' ? <Notice>{copy.collecting}</Notice> : null}
    </>
  );
}

/**
 * What one engine's figures say about their own reliability, in plain sentences
 * folded away: answers that could not be re-checked and attempts left out.
 */
function Reliability(props: { readonly copy: DashboardCopy; readonly share: VisibilityShareView }) {
  const { copy, share } = props;
  const { failed, refused, budgetSkipped } = share.excluded;
  const hasExclusions = failed + refused + budgetSkipped > 0;
  if (share.unconfirmed === 0 && !hasExclusions) return null;
  return (
    <details className="dash-reliability">
      <summary>{copy.reliabilityTitle}</summary>
      {share.unconfirmed > 0 ? <p>{copy.unconfirmed(share.unconfirmed)}</p> : null}
      {hasExclusions ? (
        <>
          <p>{copy.excludedIntro}</p>
          <ul>
            {failed > 0 ? <li>{copy.excludedFailed(failed)}</li> : null}
            {refused > 0 ? <li>{copy.excludedRefused(refused)}</li> : null}
            {budgetSkipped > 0 ? <li>{copy.excludedSkipped(budgetSkipped)}</li> : null}
          </ul>
        </>
      ) : null}
    </details>
  );
}

function trendText(copy: DashboardCopy, language: Language, trend: EngineTrendView): string {
  const delta = trend.deltaPp === null ? null : formatDeltaPp(trend.deltaPp, language);
  if (trend.direction === 'stable' && delta !== null) return copy.trendStable(delta);
  return copy.trendLine(copy.trendDirections[trend.direction], delta);
}

function TrendAndPosition(props: ViewContext & { readonly engine: EngineOrHeadline }) {
  const { copy, language, data, engine } = props;
  const trend = data.trend.find((series) => series.engine === engine);
  const position = data.positions.find((entry) => entry.engine === engine);
  return (
    <>
      {trend === undefined ? null : <p>{trendText(copy, language, trend)}</p>}
      {position === undefined ? null : position.medianRank === null ? (
        <p className="muted">{copy.positionUnknown}</p>
      ) : (
        <p>
          {copy.position(
            formatRank(position.medianRank, language),
            formatShare(position.top3Share),
            position.mentionedAnswers,
          )}
        </p>
      )}
    </>
  );
}

/** One measured figure with the engine and period it comes from, always together. */
function MeasuredFigure(props: ViewContext & { readonly share: VisibilityShareView }) {
  const { copy, language, share } = props;
  return (
    <div data-metric={share.engine}>
      <p className="dash-scope">
        {copy.engineNames[share.engine]} · {windowText(copy, language, share.window)}
      </p>
      <p className="dash-figure">{formatShare(share.share)}</p>
      <p>{copy.shareLabel}</p>
      <p>
        {share.answered === 0
          ? copy.noAnswersYet
          : copy.answersLine(share.mentioned, share.answered)}
      </p>
      <Reliability copy={copy} share={share} />
    </div>
  );
}

function HeadlinePanel(props: ViewContext) {
  const { copy, data } = props;
  return (
    <section className="panel dash-panel" aria-labelledby="dashboard-headline">
      <h3 id="dashboard-headline" className="panel__label">
        {copy.headlineTitle}
      </h3>
      <MeasuredFigure {...props} share={data.headline} />
      <TrendAndPosition {...props} engine="headline" />
      {data.headline.share === 0 && data.localDirectories.length > 0 ? (
        <p className="dash-next-step">
          {/* The list of what to fix is where "appear in a directory" and every other next step sit. */}
          <PanelLink targetId={ACTIONS_ID}>{copy.zeroNextStep}</PanelLink>
        </p>
      ) : null}
    </section>
  );
}

/** Whether an assistant searched the web or answered from what the model knows. */
function SearchModeChip(props: { readonly copy: DashboardCopy; readonly mode: SearchMode }) {
  return (
    <p>
      <span
        className={`status-chip status-chip--${props.mode === 'model-knowledge' ? 'warning' : 'info'}`}
      >
        {props.copy.searchModes[props.mode]}
      </span>
    </p>
  );
}

function EngineCard(props: ViewContext & { readonly share: VisibilityShareView }) {
  const { copy, share } = props;
  const availability = share.availability;
  return (
    <li className="dash-card" data-engine={share.engine} data-availability={availability}>
      <h4 className="dash-card__title">{copy.engineNames[share.engine]}</h4>
      <SearchModeChip copy={copy} mode={share.searchMode} />
      {availability === 'measured' ? (
        <>
          <MeasuredFigure {...props} />
          <TrendAndPosition {...props} engine={share.engine} />
        </>
      ) : (
        <p>{copy.availability[availability]}</p>
      )}
    </li>
  );
}

function MonthlyCards(props: ViewContext) {
  const { copy, language, data } = props;
  return (
    <>
      <h4 className="dash-subtitle">{copy.monthlyTitle}</h4>
      <ul className="dash-cards">
        {data.monthly.map((observation) => {
          const start = serviceMonthStart(observation.serviceMonth);
          const month =
            start === null ? observation.serviceMonth : formatPeriodDay(start, language);
          return (
            <li key={`${observation.engine}-${observation.serviceMonth}`} className="dash-card">
              <div data-metric={`monthly-${observation.engine}`}>
                <p className="dash-scope">
                  {copy.engineNames[observation.engine]} · {copy.singleObservation(month)}
                </p>
                <SearchModeChip copy={copy} mode={observation.searchMode} />
                <p className="dash-figure">{formatShare(observation.share)}</p>
                <p>
                  {observation.answered === 0
                    ? copy.noAnswersYet
                    : copy.monthlyLine(
                        formatShare(observation.share),
                        observation.mentioned,
                        observation.answered,
                      )}
                </p>
                <p className="muted">{copy.monthlyNote}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function EnginesPanel(props: ViewContext) {
  const { copy, data } = props;
  return (
    <section className="panel dash-panel" aria-labelledby="dashboard-engines">
      <h3 id="dashboard-engines" className="panel__label">
        {copy.enginesTitle}
      </h3>
      <ul className="dash-cards">
        {data.engines.map((share) => (
          <EngineCard key={share.engine} {...props} share={share} />
        ))}
      </ul>
      {data.monthly.length === 0 ? null : <MonthlyCards {...props} />}
    </section>
  );
}

function TrendPanel(props: ViewContext) {
  const { copy, language, data } = props;
  return (
    <section className="panel dash-panel" aria-labelledby="dashboard-trend">
      <h3 id="dashboard-trend" className="panel__label">
        {copy.trendTitle}
      </h3>
      <p>{copy.trendIntro}</p>
      <VisibilityTrendChart
        language={language}
        copy={copy}
        trend={data.trend}
        missingWeeks={data.missingWeeks}
        modelChanges={data.modelChanges}
      />
    </section>
  );
}

function QuestionRow(props: ViewContext & { readonly question: QuestionResultRowView }) {
  const { copy, language, data, question } = props;
  return (
    <li className="dash-question">
      <div className="dash-question__head">
        <strong className="dash-question__text">{question.text}</strong>
        {question.isPriority ? (
          <span className="status-chip status-chip--info">{copy.priorityChip}</span>
        ) : null}
        {question.status === 'active' ? null : (
          <span className="status-chip status-chip--neutral">
            {copy.questionStatuses[question.status]}
          </span>
        )}
      </div>
      {question.latest.length === 0 ? (
        <p className="muted">{copy.notAskedYet}</p>
      ) : (
        <ul className="dash-cells">
          {question.latest.map((cell) => (
            <li key={`${cell.engine}-${cell.periodKey}`} data-metric={`cell-${cell.engine}`}>
              <span className="dash-scope">
                {copy.engineNames[cell.engine]} · {periodText(copy, language, cell.periodKey)}
              </span>
              <strong>{resultText(copy, cell)}</strong>
              {copy.confirmations[cell.confirmation] === '' ? null : (
                <span className="muted">{copy.confirmations[cell.confirmation]}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <MonitoringLink
        to={questionDetailPath(data.site.id, question.questionId)}
        label={copy.detailsFor(question.text)}
      >
        {copy.detailsLink}
      </MonitoringLink>
    </li>
  );
}

function QuestionsPanel(props: ViewContext) {
  const { copy, data } = props;
  return (
    <section className="panel dash-panel" aria-labelledby="dashboard-questions">
      <h3 id="dashboard-questions" className="panel__label">
        {copy.questionsTitle}
      </h3>
      {data.questions.length === 0 ? (
        <p className="muted">{copy.noQuestions}</p>
      ) : (
        <ul className="dash-questions">
          {data.questions.map((question) => (
            <QuestionRow key={question.questionId} {...props} question={question} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ReadyDashboard(
  props: ViewContext & { readonly onOpenScan: ((scanId: string) => void) | undefined },
) {
  const { copy, language, data, onOpenScan } = props;
  const isEmpty = data.state === 'empty';
  const range = data.headline.window;
  return (
    <>
      <AlertsPanel language={language} siteId={data.site.id} />
      <Notices {...props} />
      {isEmpty ? null : <DirectoriesPointer {...props} />}
      {isEmpty ? (
        <>
          <EmptyState title={copy.emptyTitle} description={copy.emptyBody} />
          <ActionsPanel language={language} siteId={data.site.id} onOpenScan={onOpenScan} />
        </>
      ) : (
        <>
          <div className="dash-pair">
            <HeadlinePanel {...props} />
            <CompetitorsPanel language={language} copy={copy} shareOfVoice={data.shareOfVoice} />
          </div>
          <ActionsPanel language={language} siteId={data.site.id} onOpenScan={onOpenScan} />
          <EnginesPanel {...props} />
          <TrendPanel {...props} />
        </>
      )}
      {isEmpty ? null : (
        <LocalDirectoriesPanel
          language={language}
          copy={copy}
          directories={data.localDirectories}
          window={range}
        />
      )}
      <QuestionsPanel {...props} />
      {isEmpty ? null : (
        <SourcesPanel language={language} copy={copy} sources={data.sources} window={range} />
      )}
      <UsagePanel
        language={language}
        copy={copy}
        usage={data.usage}
        runs={data.runs}
        timeZone={data.displayTimeZone}
      />
    </>
  );
}

export function SiteDashboard(props: {
  readonly language: Language;
  readonly siteId: string;
  /** Opens a scan's issues inside the app, for a fix-scan-issue item. */
  readonly onOpenScan?: (scanId: string) => void;
}) {
  const { language, siteId, onOpenScan } = props;
  const copy = dashboardCopy[language];
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const wasRetry = useRef(false);

  const load = useCallback(
    async (isRetry: boolean, isCurrent: () => boolean) => {
      wasRetry.current = isRetry;
      setState({ kind: 'loading' });
      try {
        const data = await loadSiteDashboard(siteId);
        if (isCurrent()) setState({ kind: 'ready', data });
      } catch (caught) {
        if (isCurrent()) setState({ kind: 'failed', reason: loadFailureOf(caught) });
      }
    },
    [siteId],
  );

  useEffect(() => {
    let isActive = true;
    void load(false, () => isActive);
    return () => {
      isActive = false;
    };
  }, [load]);

  // Arriving puts focus on the heading. A failure, or a successful retry, moves it on:
  // the button that was pressed is gone, and focus would otherwise fall to the page.
  useEffect(() => {
    document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
  }, [siteId]);
  useEffect(() => {
    if (state.kind === 'failed') document.getElementById(LOAD_ERROR_ID)?.focus();
    else if (state.kind === 'ready' && wasRetry.current) {
      document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
    }
  }, [state.kind]);

  // A site that is not the customer's has no questions to manage.
  const isMissingSite = state.kind === 'failed' && state.reason === 'not-found';

  return (
    <Window title={copy.windowTitle} className="monitoring-window dashboard-screen">
      <div className="dash-nav">
        <MonitoringLink to="/monitoring">
          <span aria-hidden="true">{'← '}</span>
          {copy.backToSites}
        </MonitoringLink>
        {isMissingSite ? null : (
          <>
            <MonitoringLink to={`/monitoring/sites/${encodeURIComponent(siteId)}/questions`}>
              {copy.questionsLink}
            </MonitoringLink>
            <MonitoringLink to={`/monitoring/sites/${encodeURIComponent(siteId)}/reports`}>
              {copy.reportsLink}
            </MonitoringLink>
          </>
        )}
      </div>
      <h2 id={TITLE_ID} tabIndex={-1} className="dash-title">
        {copy.pageTitle}
      </h2>
      <MethodNote language={language} />
      {state.kind === 'ready' ? (
        <>
          <p className="dash-lead">{copy.lead(hostOf(state.data.site.domain))}</p>
          <p className="muted dash-updated">
            {copy.generatedAt(
              formatMoment(state.data.generatedAt, state.data.displayTimeZone, language),
              state.data.displayTimeZone,
            )}
          </p>
        </>
      ) : null}
      {state.kind === 'loading' ? (
        <div role="status" aria-label={copy.loading}>
          <LoadingState />
        </div>
      ) : null}
      {state.kind === 'failed' ? (
        <ResultsLoadFailed
          copy={copy}
          reason={state.reason}
          onRetry={() => void load(true, () => true)}
        />
      ) : null}
      {state.kind === 'ready' ? (
        <ReadyDashboard
          language={language}
          copy={withPooledHeadline(copy, state.data.engines)}
          data={state.data}
          onOpenScan={onOpenScan}
        />
      ) : null}
    </Window>
  );
}
