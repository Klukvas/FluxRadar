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

/** Follows an unfinished snapshot, for a quarter of an hour at most. */
function usePolling(
  openId: string | null,
  show: (snapshot: SnapshotView) => void,
  reload: () => void,
): boolean {
  const [timedOutId, setTimedOutId] = useState<string | null>(null);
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
  }, [openId, show, reload]);
  return openId !== null && timedOutId === openId;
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
      <h3>{copy.questionsTitle}</h3>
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
              <td data-label={copy.questionColumn}>{question.text}</td>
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
      <h3>{props.title}</h3>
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
    return [...generation, isClaimKept ? copy.failedKept : copy.failedReleased];
  }
  if (snapshot.status !== 'partial') return [];
  if (snapshot.statusReason === 'budget') {
    const asked = snapshot.questions.filter((question) =>
      question.results.some((cell) => cell.outcome !== 'no-answer'),
    ).length;
    return [copy.partialBudget(asked, snapshot.questions.length)];
  }
  return generation.length > 0 ? generation : [copy.partialProviders];
}

function SnapshotReport(props: {
  readonly language: Language;
  readonly snapshot: SnapshotView;
  readonly isClaimKept: boolean;
  readonly hasTimedOut: boolean;
}) {
  const { language, snapshot } = props;
  const copy = visibilitySnapshotCopy[language];
  const lines = statusLines(copy, snapshot, props.isClaimKept, props.hasTimedOut);
  return (
    <>
      <h3 className="monitoring-title">{copy.resultTitle(snapshot.brandName, snapshot.domain)}</h3>
      <div role="status">
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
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
  const code = refusal.code === 'VALIDATION_ERROR' ? 'VALIDATION' : refusal.code;
  const isDomainUsed = code === 'SNAPSHOT_DOMAIN_USED' && refusal.claimedAt !== null;
  let message = copy.refusals[code ?? ''] ?? copy.genericRefusal;
  if (isDomainUsed) {
    message = copy.domainUsed(formatDate(refusal.claimedAt ?? '', language, 'long', 'UTC'));
  } else if (code === 'SNAPSHOT_DAILY_LIMIT' && refusal.retryAt !== null) {
    message = copy.dailyLimit(retryTime(refusal.retryAt, language));
  }
  return (
    <>
      <p role="alert">{message}</p>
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

function NoSites(props: VisibilitySnapshotPageProps) {
  const copy = visibilitySnapshotCopy[props.language];
  if (props.profilesFailed) {
    return (
      <>
        <p role="alert">{copy.sitesFailed}</p>
        <SubscriptionButton onClick={props.onReloadProfiles}>{copy.retry}</SubscriptionButton>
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
          <p role="alert">{copy.loadFailed}</p>
          <SubscriptionButton onClick={notice.retry}>{copy.retry}</SubscriptionButton>
        </>
      ) : null}
      {request.refusal === null ? null : (
        <RefusalNotice
          language={language}
          refusal={request.refusal}
          onManageSites={props.onManageSites}
        />
      )}
      <SubscriptionButton
        type="submit"
        variant="primary"
        disabled={!isAgreed || notice.version === null || request.isSending}
      >
        {request.isSending ? copy.submitting : copy.submit}
      </SubscriptionButton>
    </form>
  );
}

/** A released snapshot may be asked for again from the next UTC day. */
function mayTryAgain(state: SnapshotState): boolean {
  const { snapshot } = state;
  if (snapshot?.status !== 'failed' || state.accountClaimed) return false;
  return snapshot.createdAt.slice(0, 10) < new Date().toISOString().slice(0, 10);
}

function ReadySnapshot(
  props: FormProps & { readonly state: SnapshotState; readonly hasTimedOut: boolean },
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
        <SubscriptionButton onClick={props.onResendVerification}>{copy.resend}</SubscriptionButton>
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
  const hasTimedOut = usePolling(openId, show, reload);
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
    body = (
      <div role="status" aria-label={copy.loading}>
        <LoadingState />
      </div>
    );
  } else if (load.kind === 'failed') {
    body = (
      <>
        <p role="alert">{copy.loadFailed}</p>
        <SubscriptionButton onClick={retry}>{copy.retry}</SubscriptionButton>
      </>
    );
  } else {
    body = (
      <ReadySnapshot
        {...props}
        state={load.state}
        hasTimedOut={hasTimedOut}
        onCreated={show}
        onStale={reload}
      />
    );
  }
  return (
    <Window title={copy.windowTitle} className="monitoring-window snapshot-screen">
      <h2 tabIndex={-1} className="monitoring-title">
        {copy.pageTitle}
      </h2>
      <p>{copy.intro}</p>
      {body}
    </Window>
  );
}
