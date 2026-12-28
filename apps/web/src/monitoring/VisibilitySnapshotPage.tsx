// The free visibility snapshot, /monitoring/snapshot: the form that asks for one, the wait
// for it, and its result. The server decides who may have one; this screen only says what it
// answered, always in its own words.

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import type { SiteProfile } from '../api';
import { Checkbox, LoadingState, SelectField, Window } from '../components';
import { formatDate } from '../format-date';
import { INTL_LOCALES, type Language } from '../i18n';
import { publicPagePath } from '../public-page-routing';
import { useMonitoringOffersReading } from '../use-monitoring-offers';
import { defaultMarketLanguage } from './MonitoredSitesScreen';
import { MONITORING_MARKET_LANGUAGES } from './monitoring-api';
import { MonitoringLink } from './MonitoringLink';
import { sitesCopy } from './sites-copy';
import {
  isNotFound,
  loadSnapshot,
  loadSnapshotState,
  requestSnapshot,
  SNAPSHOT_ENGINE_NAMES,
  SnapshotRefusal,
  type SnapshotResultCell,
  type SnapshotState,
  type SnapshotView,
} from './snapshot-api';
import { loadSubscription } from './subscription-api';
import { SubscriptionButton } from './SubscriptionButton';
import { visibilitySnapshotCopy, type VisibilitySnapshotCopy } from './visibility-snapshot-copy';
import '../styles/monitoring-base.css';
import '../styles/monitoring-public.css';

export const SNAPSHOT_POLL_MS = 5_000;
export const SNAPSHOT_POLL_LIMIT_MS = 15 * 60 * 1000;
const SUBSCRIPTION_PATH = '/monitoring/subscription';

export interface VisibilitySnapshotPageProps {
  readonly language: Language;
  readonly profiles: readonly SiteProfile[];
  readonly profilesFailed: boolean;
  readonly onReloadProfiles: () => void;
  /** Opens the sites screen, where a site is added and its details edited. */
  readonly onManageSites: () => void;
  readonly onResendVerification: () => void;
  /** The workspace already offers to resend the confirmation, above this screen. */
  readonly hasVerifyBanner?: boolean;
}

type Load =
  | { readonly kind: 'loading' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly state: SnapshotState };

function isOpen(snapshot: SnapshotView): boolean {
  return snapshot.status === 'queued' || snapshot.status === 'running';
}

function useSnapshotState() {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let isCurrent = true;
    loadSnapshotState().then(
      (state) => {
        if (isCurrent) setLoad({ kind: 'ready', state });
      },
      (error: unknown) => {
        if (isCurrent) setLoad({ kind: isNotFound(error) ? 'unavailable' : 'failed' });
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [attempt]);
  /** Reads again, keeping what is on screen until the answer arrives. */
  const reload = useCallback(() => setAttempt((count) => count + 1), []);
  const retry = useCallback(() => {
    setLoad({ kind: 'loading' });
    reload();
  }, [reload]);
  const show = useCallback((snapshot: SnapshotView) => {
    setLoad((current) =>
      current.kind === 'ready'
        ? { kind: 'ready', state: { ...current.state, accountClaimed: true, snapshot } }
        : current,
    );
  }, []);
  return { load, reload, retry, show };
}

/** Follows an unfinished snapshot, for a quarter of an hour at a time. */
function usePolling(
  openId: string | null,
  show: (snapshot: SnapshotView) => void,
  reload: () => void,
) {
  const [timedOutId, setTimedOutId] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (openId === null) return undefined;
    const deadline = Date.now() + SNAPSHOT_POLL_LIMIT_MS;
    let isCurrent = true;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => void ask(), SNAPSHOT_POLL_MS);
    };
    const ask = async () => {
      try {
        const snapshot = await loadSnapshot(openId);
        if (!isCurrent) return;
        // A finished one is read with the account's claim, which decides what it says.
        if (!isOpen(snapshot)) return reload();
        show(snapshot);
      } catch (error) {
        if (!isCurrent) return;
        if (isNotFound(error)) return reload();
        // Any other failed poll says nothing about the snapshot: ask again.
      }
      if (Date.now() >= deadline) setTimedOutId(openId);
      else schedule();
    };
    schedule();
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [openId, show, reload, round]);
  const checkAgain = useCallback(() => {
    setTimedOutId(null);
    setRound((count) => count + 1);
    reload();
  }, [reload]);
  return { hasTimedOut: openId !== null && timedOutId === openId, checkAgain };
}

function SubscribeLink({ copy }: { readonly copy: VisibilitySnapshotCopy }) {
  return <MonitoringLink to={SUBSCRIPTION_PATH}>{copy.subscribe}</MonitoringLink>;
}

function cellText(copy: VisibilitySnapshotCopy, cell: SnapshotResultCell): string {
  if (cell.outcome === 'mentioned') return copy.mentioned(cell.position);
  if (cell.outcome === 'not-mentioned') return copy.notMentioned;
  return cell.outcome === 'pending' ? copy.pending : copy.noAnswer;
}

function QuestionTable(props: {
  readonly copy: VisibilitySnapshotCopy;
  readonly snapshot: SnapshotView;
}) {
  const { copy, snapshot } = props;
  if (snapshot.questions.length === 0) return null;
  return (
    <div className="snapshot-section">
      <h4>{copy.questionsTitle}</h4>
      <table className="data-table snapshot-table">
        <thead>
          <tr>
            <th scope="col">{copy.questionColumn}</th>
            {snapshot.engines.map(({ engine }) => (
              <th key={engine} scope="col">
                {SNAPSHOT_ENGINE_NAMES[engine]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {snapshot.questions.map((question) => (
            <tr key={question.text}>
              <th scope="row">{question.text}</th>
              {question.results.map((cell) => (
                <td key={cell.engine} data-label={SNAPSHOT_ENGINE_NAMES[cell.engine]}>
                  {cellText(copy, cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CountedList(props: {
  readonly title: string;
  readonly empty: string;
  readonly copy: VisibilitySnapshotCopy;
  readonly items: readonly { readonly label: string; readonly answers: number }[];
}) {
  return (
    <div className="snapshot-section">
      <h4>{props.title}</h4>
      {props.items.length === 0 ? (
        <p>{props.empty}</p>
      ) : (
        <ul className="snapshot-list">
          {props.items.map((item) => (
            <li key={item.label}>
              {item.label} ({props.copy.answersCount(item.answers)})
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ResultDetails(props: { readonly language: Language; readonly snapshot: SnapshotView }) {
  const { language, snapshot } = props;
  const copy = visibilitySnapshotCopy[language];
  const { summary } = snapshot;
  const models = snapshot.engines
    .filter((engine) => engine.modelId !== null)
    .map(({ engine, modelId }) => `${SNAPSHOT_ENGINE_NAMES[engine]} ${modelId ?? ''}`)
    .join(', ');
  const day = (iso: string) => formatDate(iso, language, 'long', 'UTC');
  return (
    <>
      <ul className="snapshot-summary">
        {summary.perEngine.map(({ engine, mentioned, answered }) => (
          <li key={engine}>
            {answered === 0
              ? `${SNAPSHOT_ENGINE_NAMES[engine]}: ${copy.noAnswer}`
              : copy.perEngine(SNAPSHOT_ENGINE_NAMES[engine], mentioned, answered)}
          </li>
        ))}
      </ul>
      <QuestionTable copy={copy} snapshot={snapshot} />
      <CountedList
        title={copy.namedTitle}
        empty={copy.namedNone}
        copy={copy}
        items={summary.namedInstead.map(({ name, answers }) => ({ label: name, answers }))}
      />
      <CountedList
        title={copy.citedTitle}
        empty={copy.citedNone}
        copy={copy}
        items={summary.citedDomains.map(({ domain, answers }) => ({ label: domain, answers }))}
      />
      <div className="snapshot-section">
        {models === '' ? null : <p>{copy.models(models)}</p>}
        <p>{copy.observation(day(snapshot.createdAt))}</p>
        <p>{copy.keptUntil(day(snapshot.expiresAt))}</p>
        <SubscribeLink copy={copy} />
      </div>
    </>
  );
}

/** How many questions got an answer from at least one assistant. */
function answeredQuestions(snapshot: SnapshotView): number {
  return snapshot.questions.filter((question) =>
    question.results.some((cell) => cell.outcome !== 'no-answer'),
  ).length;
}

/** Why a snapshot that ended with some answers has no more. */
function partialLine(copy: VisibilitySnapshotCopy, snapshot: SnapshotView): string {
  const asked = answeredQuestions(snapshot);
  const total = snapshot.questions.length;
  if (snapshot.statusReason === 'budget') return copy.partialBudget(asked, total);
  if (snapshot.statusReason === 'paused') return copy.partialPaused(asked, total);
  // `providers` is also what a job that died midway leaves behind. A question with no answer
  // at all may never have been asked, so the assistants are not blamed for it.
  return asked < total ? copy.partialAnswered(asked, total) : copy.partialProviders;
}

/** What to say about where the snapshot stands; null when there is nothing to add. */
function statusLines(
  copy: VisibilitySnapshotCopy,
  snapshot: SnapshotView,
  isClaimKept: boolean,
  hasTimedOut: boolean,
): readonly string[] {
  if (isOpen(snapshot)) {
    if (snapshot.statusReason === 'paused') return [copy.paused];
    if (hasTimedOut) return [copy.stillWorking];
    return [snapshot.status === 'queued' ? copy.queued : copy.running];
  }
  const generation = snapshot.statusReason === 'generation' ? [copy.generationFailed] : [];
  if (snapshot.status === 'failed') {
    if (snapshot.statusReason === 'paused') {
      return [isClaimKept ? copy.pausedKept : copy.pausedReleased];
    }
    if (isClaimKept) return [...generation, copy.failedKept];
    if (snapshot.statusReason === 'budget') return [copy.failedBudgetReleased];
    return [...generation, copy.failedReleased];
  }
  if (snapshot.status !== 'partial') return [];
  return generation.length > 0 ? generation : [partialLine(copy, snapshot)];
}

/**
 * What the page's live region says. A finished result is announced only when it finished
 * while the visitor was here; one that was already there when the page opened is just read.
 */
function announcementLines(
  copy: VisibilitySnapshotCopy,
  load: Load,
  followedId: string | null,
  hasTimedOut: boolean,
): readonly string[] {
  if (load.kind === 'loading') return [copy.loading];
  if (load.kind !== 'ready' || load.state.snapshot === null) return [];
  const { snapshot, accountClaimed } = load.state;
  const lines = statusLines(copy, snapshot, accountClaimed, hasTimedOut);
  if (isOpen(snapshot)) return lines;
  if (snapshot.id !== followedId) return [];
  return snapshot.status === 'failed' ? lines : [copy.ready, ...lines];
}

function SnapshotReport(props: {
  readonly language: Language;
  readonly snapshot: SnapshotView;
  readonly isClaimKept: boolean;
  readonly hasTimedOut: boolean;
  /** The visitor has just asked for this one: keyboard focus goes to its heading. */
  readonly takesFocus: boolean;
  readonly onCheckAgain: () => void;
}) {
  const { language, snapshot, takesFocus } = props;
  const copy = visibilitySnapshotCopy[language];
  const lines = statusLines(copy, snapshot, props.isClaimKept, props.hasTimedOut);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takesFocus) heading.current?.focus();
  }, [takesFocus, snapshot.id]);
  function checkAgain() {
    // The button goes away with the click, so focus moves to what it was about.
    heading.current?.focus();
    props.onCheckAgain();
  }
  return (
    <>
      <h3 ref={heading} tabIndex={-1} className="monitoring-title">
        {copy.resultTitle(snapshot.brandName, snapshot.domain)}
      </h3>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {isOpen(snapshot) && props.hasTimedOut ? (
        <SubscriptionButton onClick={checkAgain}>{copy.checkAgain}</SubscriptionButton>
      ) : null}
      {snapshot.status === 'failed' && props.isClaimKept ? (
        <a className="snapshot-link" href={publicPagePath('pricing', language)}>
          {copy.pricingLink}
        </a>
      ) : null}
      {isOpen(snapshot) ? <QuestionTable copy={copy} snapshot={snapshot} /> : null}
      {snapshot.status === 'completed' || snapshot.status === 'partial' ? (
        <ResultDetails language={language} snapshot={snapshot} />
      ) : null}
    </>
  );
}

/** The processing notice the consent refers to, as the server currently numbers it. */
function useNoticeVersion() {
  const [version, setVersion] = useState<string | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let isCurrent = true;
    setHasFailed(false);
    loadSubscription().then(
      (view) => {
        if (isCurrent) setVersion(view.terms.noticeVersion);
      },
      () => {
        if (isCurrent) setHasFailed(true);
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [attempt]);
  return { version, hasFailed, retry: () => setAttempt((count) => count + 1) };
}

function languageChoices(language: Language, domain: string) {
  let isPolishSite = false;
  try {
    isPolishSite = new URL(domain).hostname.endsWith('.pl');
  } catch {
    // An address that does not parse offers no Polish; the server checks it anyway.
  }
  return MONITORING_MARKET_LANGUAGES.filter((value) => value !== 'pl' || isPolishSite).map(
    (value) => ({ value, label: sitesCopy[language].languageNames[value] ?? value }),
  );
}

function retryTime(retryAt: Date, language: Language): string {
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : INTL_LOCALES[language], {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(retryAt);
}

function RefusalNotice(props: {
  readonly language: Language;
  readonly refusal: SnapshotRefusal;
  readonly onManageSites: () => void;
}) {
  const { language, refusal } = props;
  const copy = visibilitySnapshotCopy[language];
  const { code } = refusal;
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    alert.current?.focus();
  }, [refusal]);
  const isDomainUsed = code === 'SNAPSHOT_DOMAIN_USED' && refusal.claimedAt !== null;
  let message = copy.refusals[code ?? ''] ?? copy.genericRefusal;
  if (isDomainUsed) {
    message = copy.domainUsed(formatDate(refusal.claimedAt ?? '', language, 'long', 'UTC'));
  } else if (code === 'SNAPSHOT_DAILY_LIMIT' && refusal.retryAt !== null) {
    message = copy.dailyLimit(retryTime(refusal.retryAt, language));
  }
  return (
    <>
      <p ref={alert} role="alert" tabIndex={-1} className="snapshot-refusal">
        {message}
      </p>
      {isDomainUsed ? <SubscribeLink copy={copy} /> : null}
      {code === 'PROFILE_INCOMPLETE' ? (
        <SubscriptionButton onClick={props.onManageSites}>{copy.editSite}</SubscriptionButton>
      ) : null}
    </>
  );
}

interface FormProps extends VisibilitySnapshotPageProps {
  readonly onCreated: (snapshot: SnapshotView) => void;
  /** The server knows something this screen does not: read the state again. */
  readonly onStale: () => void;
  /** Moves focus to the page heading, before the focused control goes away. */
  readonly onFocusPage: () => void;
}

function useSnapshotRequest(props: FormProps) {
  const [refusal, setRefusal] = useState<SnapshotRefusal | null>(null);
  const [isSending, setSending] = useState(false);
  const inFlight = useRef(false);
  async function send(siteProfileId: string, marketLanguage: string, noticeVersion: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setRefusal(null);
    try {
      const snapshot = await requestSnapshot({
        siteProfileId,
        marketLanguage,
        consent: { providers: ['openai', 'perplexity'], noticeVersion },
      });
      props.onCreated(snapshot);
    } catch (error) {
      const refused =
        error instanceof SnapshotRefusal
          ? error
          : new SnapshotRefusal({ code: null, claimedAt: null, retryAt: null });
      if (refused.code === 'SNAPSHOT_USED' || refused.code === 'EMAIL_NOT_VERIFIED') {
        props.onStale();
      } else {
        if (refused.code === 'NOT_FOUND') props.onReloadProfiles();
        setRefusal(refused);
      }
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }
  return { refusal, isSending, send, clear: () => setRefusal(null) };
}

function NoSites(props: FormProps) {
  const copy = visibilitySnapshotCopy[props.language];
  if (props.profilesFailed) {
    return (
      <>
        <p role="alert">{copy.sitesFailed}</p>
        <SubscriptionButton
          onClick={() => {
            props.onFocusPage();
            props.onReloadProfiles();
          }}
        >
          {copy.retry}
        </SubscriptionButton>
      </>
    );
  }
  return (
    <>
      <p>{copy.noSites}</p>
      <SubscriptionButton onClick={props.onManageSites}>{copy.addSite}</SubscriptionButton>
    </>
  );
}

function SnapshotForm(props: FormProps) {
  const { language, profiles } = props;
  const copy = visibilitySnapshotCopy[language];
  const notice = useNoticeVersion();
  const request = useSnapshotRequest(props);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [chosenLanguage, setChosenLanguage] = useState<string | null>(null);
  const [isAgreed, setAgreed] = useState(false);
  const site = profiles.find((profile) => profile.id === siteId) ?? profiles[0];
  if (site === undefined) return <NoSites {...props} />;
  // Nothing more can be sent for a used domain until another site is chosen.
  const isDomainUsed = request.refusal?.code === 'SNAPSHOT_DOMAIN_USED';
  const choices = languageChoices(language, site.domain);
  const wanted = chosenLanguage ?? defaultMarketLanguage(site);
  const marketLanguage = choices.some((choice) => choice.value === wanted) ? wanted : 'en';
  function submit(event: FormEvent) {
    event.preventDefault();
    if (site === undefined || !isAgreed || notice.version === null) return;
    void request.send(site.id, marketLanguage, notice.version);
  }
  return (
    <form className="snapshot-form" onSubmit={submit}>
      <SelectField
        label={copy.siteLabel}
        value={site.id}
        onChange={(value) => {
          setSiteId(value);
          request.clear();
        }}
        options={profiles.map((profile) => ({ value: profile.id, label: profile.name }))}
      />
      <SelectField
        label={copy.languageLabel}
        hint={copy.languageHint}
        value={marketLanguage}
        onChange={setChosenLanguage}
        options={choices}
      />
      <Checkbox label={copy.consent} checked={isAgreed} onChange={setAgreed} />
      <a
        className="snapshot-link"
        href={publicPagePath('privacy', language) + '#privacy-providers'}
        target="_blank"
        rel="noreferrer"
      >
        {copy.noticeLink}
      </a>
      {notice.hasFailed ? (
        <>
          <p role="alert">{copy.noticeFailed}</p>
          <SubscriptionButton
            onClick={() => {
              props.onFocusPage();
              notice.retry();
            }}
          >
            {copy.retry}
          </SubscriptionButton>
        </>
      ) : null}
      {request.refusal === null ? null : (
        <RefusalNotice
          language={language}
          refusal={request.refusal}
          onManageSites={props.onManageSites}
        />
      )}
      {isDomainUsed ? null : (
        // Not `disabled` while sending: that would drop keyboard focus to the page.
        <button
          type="submit"
          className="button button--primary"
          disabled={!isAgreed || notice.version === null}
          aria-disabled={request.isSending || undefined}
        >
          {request.isSending ? copy.submitting : copy.submit}
        </button>
      )}
    </form>
  );
}

/** A snapshot with no answer paid for gives its claims back at once, so another may be asked. */
function mayTryAgain(state: SnapshotState): boolean {
  return state.snapshot?.status === 'failed' && !state.accountClaimed;
}

function ReadySnapshot(
  props: FormProps & {
    readonly state: SnapshotState;
    readonly hasTimedOut: boolean;
    readonly createdId: string | null;
    readonly onCheckAgain: () => void;
  },
) {
  const { language, state } = props;
  const copy = visibilitySnapshotCopy[language];
  const form = <SnapshotForm {...props} />;
  if (state.snapshot !== null) {
    return (
      <>
        <SnapshotReport
          language={language}
          snapshot={state.snapshot}
          isClaimKept={state.accountClaimed}
          hasTimedOut={props.hasTimedOut}
          takesFocus={state.snapshot.id === props.createdId}
          onCheckAgain={props.onCheckAgain}
        />
        {mayTryAgain(state) && state.emailVerified ? form : null}
      </>
    );
  }
  if (!state.emailVerified) {
    return (
      <>
        <h3 className="monitoring-title">{copy.verifyTitle}</h3>
        <p>{copy.verifyBody}</p>
        {props.hasVerifyBanner === true ? null : (
          <SubscriptionButton onClick={props.onResendVerification}>
            {copy.resend}
          </SubscriptionButton>
        )}
      </>
    );
  }
  if (state.accountClaimed) {
    return (
      <>
        <p>{copy.used}</p>
        <SubscribeLink copy={copy} />
      </>
    );
  }
  return form;
}

export function VisibilitySnapshotPage(props: VisibilitySnapshotPageProps) {
  const { language } = props;
  const copy = visibilitySnapshotCopy[language];
  const { load, reload, retry, show } = useSnapshotState();
  const offers = useMonitoringOffersReading();
  const isOffered = offers.kind !== 'ready' || offers.offers.snapshotAvailable === true;
  const snapshot = load.kind === 'ready' ? load.state.snapshot : null;
  const openId = snapshot !== null && isOpen(snapshot) ? snapshot.id : null;
  const { hasTimedOut, checkAgain } = usePolling(openId, show, reload);
  const [followedId, setFollowedId] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  if (openId !== null && openId !== followedId) setFollowedId(openId);
  const heading = useRef<HTMLHeadingElement>(null);
  function handleCreated(created: SnapshotView) {
    setCreatedId(created.id);
    setFollowedId(created.id);
    show(created);
  }
  // For a control that is about to go away: the page heading is what stays.
  const focusPage = () => heading.current?.focus();
  function handleStale() {
    focusPage();
    reload();
  }
  let body: ReactNode;
  // A snapshot already taken stays readable when new ones are no longer offered.
  if (load.kind === 'unavailable' || (!isOffered && snapshot === null)) {
    body = (
      <>
        <p>{copy.unavailable}</p>
        <a className="snapshot-link" href={publicPagePath('pricing', language)}>
          {copy.pricingLink}
        </a>
      </>
    );
  } else if (load.kind === 'loading') {
    body = <LoadingState />;
  } else if (load.kind === 'failed') {
    body = (
      <>
        <p role="alert">{copy.loadFailed}</p>
        <SubscriptionButton
          onClick={() => {
            focusPage();
            retry();
          }}
        >
          {copy.retry}
        </SubscriptionButton>
      </>
    );
  } else {
    body = (
      <ReadySnapshot
        {...props}
        state={load.state}
        hasTimedOut={hasTimedOut}
        createdId={createdId}
        onCheckAgain={checkAgain}
        onCreated={handleCreated}
        onStale={handleStale}
        onFocusPage={focusPage}
      />
    );
  }
  return (
    <Window title={copy.windowTitle} className="monitoring-window snapshot-screen">
      <h2 ref={heading} tabIndex={-1} className="monitoring-title">
        {copy.pageTitle}
      </h2>
      <p>{copy.intro}</p>
      {/* Mounted from the first render, so that what appears in it is read out. */}
      <div role="status" className="sr-only">
        {announcementLines(copy, load, followedId, hasTimedOut).map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      {body}
    </Window>
  );
}
