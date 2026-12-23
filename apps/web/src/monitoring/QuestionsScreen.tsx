// The question set of one monitored site: what is asked every week, which
// questions are priority, and how to add, change, turn off or generate them.
//
// Every limit is the server's. This screen shows the counters and relays a
// refusal in words; it never decides one. Its address is
// /monitoring/sites/:siteId/questions.
//
// Keyboard focus is managed here: a button that was pressed is disabled while its
// request runs and may be gone when it ends, so every change names where focus
// goes next (see question-actions.ts) and it is moved once the request is over.

import { useCallback, useEffect, useRef, useState } from 'react';

import { LoadingState, Window } from '../components';
import type { Language } from '../i18n';
import { focusFirstPresent } from './MonitoredSitesScreen';
import { MonitoringLink } from './MonitoringLink';
import {
  canEditQuestions,
  errorMessage,
  loadFailureOf,
  type Act,
  type ActOptions,
  type LoadFailure,
  type Outcome,
  type Problem,
  type ProblemScope,
} from './question-actions';
import { INTRO_ID, LIST_FALLBACK_IDS, LOAD_ERROR_ID, TITLE_ID } from './question-ids';
import { QuestionButton } from './QuestionButton';
import { QuestionsBody } from './QuestionsBody';
import { loadQuestions, type GenerationResponse, type QuestionsResponse } from './questions-api';
import { questionsCopy, type QuestionsCopy } from './questions-copy';
import '../styles/monitoring-base.css';
import '../styles/monitoring-questions.css';

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly reason: LoadFailure }
  | { readonly kind: 'ready'; readonly data: QuestionsResponse };

function isGeneration(response: QuestionsResponse): response is GenerationResponse {
  return 'generation' in response;
}

/** True while keyboard focus is on the page itself or the screen's heading, i.e. nowhere the customer chose. */
function isFocusFree(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active.id === TITLE_ID;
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

function outcomeOf(
  copy: QuestionsCopy,
  response: QuestionsResponse,
  options: ActOptions,
): Outcome | null {
  if (isGeneration(response)) return { message: outcomeMessage(copy, response) };
  if (options.announce === undefined) return null;
  const noteAfter = options.noteAfter?.(response);
  return noteAfter === undefined
    ? { message: options.announce }
    : { message: options.announce, noteAfter };
}

function loadFailureMessage(copy: QuestionsCopy, reason: LoadFailure): string {
  if (reason === 'rate-limited') return copy.loadRateLimited;
  return reason === 'not-found' ? copy.loadNotFound : copy.loadFailed;
}

function LoadFailed(props: {
  readonly copy: QuestionsCopy;
  readonly reason: LoadFailure;
  readonly onRetry: () => void;
}) {
  const { copy, reason } = props;
  return (
    <div id={LOAD_ERROR_ID} tabIndex={-1} className="alert questions-load-error" role="alert">
      <div className="questions-load-error__body">
        <strong>{loadFailureMessage(copy, reason)}</strong>
        {reason === 'not-found' ? null : (
          <div className="button-row">
            <QuestionButton onClick={props.onRetry}>{copy.retry}</QuestionButton>
          </div>
        )}
      </div>
    </div>
  );
}

export function QuestionsScreen(props: { readonly language: Language; readonly siteId: string }) {
  const { language, siteId } = props;
  const copy = questionsCopy[language];
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [activeScope, setActiveScope] = useState<ProblemScope | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [pendingFocus, setPendingFocus] = useState<readonly string[] | null>(null);
  // A synchronous guard: `busy` only disables the buttons after the next render,
  // so a fast double submit would otherwise send two requests.
  const isRunning = useRef(false);
  const lastFocus = useRef<readonly string[]>([]);

  const load = useCallback(
    async (isRetry: boolean) => {
      setState({ kind: 'loading' });
      try {
        setState({ kind: 'ready', data: await loadQuestions(siteId) });
        if (isRetry) setPendingFocus(LIST_FALLBACK_IDS);
      } catch (caught) {
        setState({ kind: 'failed', reason: loadFailureOf(caught) });
        // The first load may fail while the customer is already somewhere else.
        if (isRetry || isFocusFree()) setPendingFocus([LOAD_ERROR_ID]);
      }
    },
    [siteId],
  );

  // Arriving on the screen puts focus on its heading, so a keyboard or screen
  // reader user starts here and not on whatever the previous screen left behind.
  useEffect(() => {
    document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
  }, [siteId]);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    // A disabled button cannot take focus, so wait until the request is over.
    if (pendingFocus === null || busy) return;
    focusFirstPresent(pendingFocus);
    setPendingFocus(null);
  }, [pendingFocus, state, busy]);

  const act: Act = async (action, options) => {
    if (isRunning.current) return false;
    isRunning.current = true;
    setBusy(true);
    setActiveScope(options.scope);
    setProblem(null);
    setOutcome(null);
    try {
      const response = await action();
      const focusIds = options.focusOnSuccess(response);
      lastFocus.current = focusIds;
      setState({ kind: 'ready', data: response });
      setOutcome(outcomeOf(copy, response, options));
      setPendingFocus(focusIds);
      return true;
    } catch (caught) {
      lastFocus.current = options.focusOnFailure;
      setProblem({ scope: options.scope, message: errorMessage(copy, caught) });
      setPendingFocus(options.focusOnFailure);
      return false;
    } finally {
      isRunning.current = false;
      setActiveScope(null);
      setBusy(false);
    }
  };

  function dismissProblem(): void {
    setProblem(null);
    // The button that was pressed is still there: the customer carries on from it.
    focusFirstPresent(lastFocus.current);
  }

  function clearProblem(scope: ProblemScope): void {
    setProblem((current) => (current?.scope === scope ? null : current));
  }

  const isReadOnly = state.kind === 'ready' && !canEditQuestions(state.data);

  return (
    <Window title={copy.windowTitle} className="monitoring-window questions-screen">
      <div className="questions-back">
        <MonitoringLink to="/monitoring">
          <span aria-hidden="true">{'← '}</span>
          {copy.backToSites}
        </MonitoringLink>
      </div>
      <div className="monitoring-subscription-link">
        <MonitoringLink to="/monitoring/subscription">{copy.subscriptionLink}</MonitoringLink>
      </div>
      <h2 id={TITLE_ID} tabIndex={-1} className="questions-title">
        {copy.pageTitle}
      </h2>
      <p id={INTRO_ID} tabIndex={-1}>
        {isReadOnly ? copy.introReadOnly : copy.intro}
      </p>
      {state.kind === 'loading' ? (
        // LoadingState is the shared component and writes its own English line;
        // this wrapper gives the region its name in the interface language.
        <div role="status" aria-label={copy.loading}>
          <LoadingState />
        </div>
      ) : null}
      {state.kind === 'failed' ? (
        <LoadFailed copy={copy} reason={state.reason} onRetry={() => void load(true)} />
      ) : null}
      {state.kind === 'ready' ? (
        <QuestionsBody
          data={state.data}
          copy={copy}
          language={language}
          siteId={siteId}
          busy={busy}
          activeScope={activeScope}
          outcome={outcome}
          problem={problem}
          act={act}
          onDismissProblem={dismissProblem}
          onClearProblem={clearProblem}
          onDismissOutcome={() => setOutcome(null)}
        />
      ) : null}
    </Window>
  );
}
