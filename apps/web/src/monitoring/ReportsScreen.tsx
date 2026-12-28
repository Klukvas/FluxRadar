// The monthly reports of one monitored site: its finished service months, each with its monthly
// scan and, on Pro and Agency, a PDF to download in English, Ukrainian or Russian.
//
// The plan decides what is offered and the server decides what may be downloaded: this screen
// shows the list and relays a refusal in words. A refusal that says the list is out of date
// (month gone, refunded, not in plan, not final) reads the list again. Its address is
// /monitoring/sites/:siteId/reports.

import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiRequestError } from '../api';
import { Button, EmptyState, LoadingState, Panel, Window } from '../components';
import { formatDate } from '../format-date';
import type { Language } from '../i18n';
import { MonitoringLink } from './MonitoringLink';
import { ReportMonthItem, type ActiveDownload } from './ReportMonthItem';
import {
  REPORT_LANGUAGES,
  STALE_LIST_FAILURES,
  downloadReport,
  fallbackFilename,
  isReportsResponse,
  loadReports,
  reportFailureOf,
  saveBlob,
  withDisplayTimeZone,
  type ReportFailure,
  type ReportLanguage,
  type ReportMonthView,
  type ReportsResponse,
} from './reports-api';
import { reportsCopy, type ReportsCopy } from './reports-copy';
import '../styles/monitoring-base.css';
import '../styles/monitoring-reports.css';

type LoadFailure = 'rate-limited' | 'not-found' | 'other';

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly reason: LoadFailure }
  | { readonly kind: 'ready'; readonly data: ReportsResponse };

/** Where the list read that follows a "list is out of date" refusal stands; the notice says no more. */
type RefreshOutcome = 'none' | 'running' | 'refreshed' | 'failed';

/**
 * What the last download said: a refusal (an alert) or the start of a download (a status).
 * A refusal keeps its own sentence apart from the list refresh, which is only claimed once it
 * has happened (or said not to have).
 */
type Notice =
  | { readonly kind: 'status'; readonly id: number; readonly text: string }
  | {
      readonly kind: 'error';
      readonly id: number;
      readonly failure: ReportFailure;
      readonly text: string;
      readonly refresh: RefreshOutcome;
    };

const TITLE_ID = 'monitoring-reports-title';
const LOAD_ERROR_ID = 'monitoring-reports-load-error';
const NOTICE_ERROR_ID = 'monitoring-reports-notice-error';
const SUBSCRIPTION_PATH = '/monitoring/subscription';

function loadFailureOf(caught: unknown): LoadFailure {
  if (caught instanceof ApiRequestError) {
    if (caught.status === 429) return 'rate-limited';
    if (caught.status === 404) return 'not-found';
  }
  return 'other';
}

function loadFailureMessage(copy: ReportsCopy, reason: LoadFailure): string {
  if (reason === 'rate-limited') return copy.loadRateLimited;
  return reason === 'not-found' ? copy.loadNotFound : copy.loadFailed;
}

function failureMessage(
  copy: ReportsCopy,
  failure: ReportFailure,
  item: ReportMonthView,
  language: Language,
  timeZone: string,
): string {
  const errors = copy.downloadErrors;
  switch (failure) {
    case 'signed-out':
      return errors.signedOut;
    case 'not-found':
      return errors.notFound;
    case 'not-in-plan':
      return errors.notInPlan;
    case 'void':
      return errors.voided;
    case 'not-final':
      return errors.notFinal(formatDate(item.finalAt, language, 'long', timeZone));
    case 'too-large':
      return errors.tooLarge;
    case 'rate-limited':
      return errors.rateLimited;
    default:
      return errors.generic;
  }
}

function noticeText(copy: ReportsCopy, notice: Notice): string {
  if (notice.kind === 'status' || notice.refresh === 'none' || notice.refresh === 'running') {
    return notice.text;
  }
  const errors = copy.downloadErrors;
  return `${notice.text} ${notice.refresh === 'refreshed' ? errors.listRefreshed : errors.listNotRefreshed}`;
}

function hostOf(domain: string): string {
  try {
    return new URL(domain).hostname;
  } catch {
    return domain;
  }
}

/** Why the list is empty: a paused site is not scanned, so no month is promised for it. */
function emptyListWords(
  copy: ReportsCopy,
  language: Language,
  data: ReportsResponse,
): { readonly title: string; readonly description: string } {
  if (data.site.paused === true) {
    return { title: copy.pausedTitle, description: copy.pausedBody };
  }
  const description =
    data.firstReportDate === null
      ? copy.emptyBody
      : copy.firstReport(formatDate(data.firstReportDate, language, 'long', data.displayTimeZone));
  return { title: copy.emptyTitle, description };
}

function ReportsList(props: {
  readonly copy: ReportsCopy;
  readonly language: Language;
  readonly data: ReportsResponse;
  readonly active: ActiveDownload | null;
  readonly refusedPeriodKeys: ReadonlySet<string>;
  readonly onDownload: (item: ReportMonthView, language: ReportLanguage) => void;
}) {
  const { copy, language, data } = props;
  return (
    <>
      {data.report === 'none' ? (
        // The upsell covers the PDF only: the monthly scans below stay listed and linked.
        <Panel className="reports__upsell">
          <p>{copy.upsellText}</p>
          <div className="button-row">
            <MonitoringLink to={SUBSCRIPTION_PATH}>{copy.upsellLink}</MonitoringLink>
          </div>
        </Panel>
      ) : null}
      {data.items.length === 0 ? (
        <EmptyState {...emptyListWords(copy, language, data)} />
      ) : (
        <>
          <h3 className="reports__list-title">{copy.listTitle}</h3>
          <ul className="reports__months">
            {data.items.map((item) => (
              <ReportMonthItem
                key={item.periodKey}
                copy={copy}
                language={language}
                timeZone={data.displayTimeZone}
                item={item}
                active={props.active}
                isRefused={props.refusedPeriodKeys.has(item.periodKey)}
                onDownload={(reportLanguage) => props.onDownload(item, reportLanguage)}
              />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function ReportsScreen(props: { readonly language: Language; readonly siteId: string }) {
  const { language, siteId } = props;
  const copy = reportsCopy[language];
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [active, setActive] = useState<ActiveDownload | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  // The months the server just refused as out of date. Their buttons stay off until the list has
  // been read again: a failed refresh leaves the old list on screen, and the old list still
  // offers those months. A set, because a second refusal can arrive while the first refresh runs.
  const [refusedPeriodKeys, setRefusedPeriodKeys] = useState<ReadonlySet<string>>(new Set());
  const refusedRef = useRef<ReadonlySet<string>>(new Set());
  // A synchronous guard: `active` only disables the buttons after the next render, so a fast
  // double click would otherwise render the same PDF twice.
  const isDownloading = useRef(false);
  const wasRetry = useRef(false);
  const lastNoticeId = useRef(0);
  // The button a successful download came from: it was disabled while the PDF was made, so it
  // lost focus, and gets it back once it is enabled again.
  const focusAfterDownload = useRef<ActiveDownload | null>(null);
  const latestRead = useRef(0);

  /**
   * Reads the list; `keepShown` leaves the list on screen while it is read again. Says whether
   * the list was read.
   */
  const read = useCallback(
    async (options: {
      readonly isRetry: boolean;
      readonly keepShown: boolean;
    }): Promise<boolean> => {
      const ticket = ++latestRead.current;
      wasRetry.current = options.isRetry;
      if (!options.keepShown) setState({ kind: 'loading' });
      try {
        const data = await loadReports(siteId);
        if (!isReportsResponse(data)) throw new Error('not a reports list');
        // A read that a newer one overtook was not what the screen shows: it claims nothing.
        if (ticket !== latestRead.current) return false;
        setState({ kind: 'ready', data: withDisplayTimeZone(data) });
        return true;
      } catch (caught) {
        // A refresh that fails leaves the list that is on screen; the notice already says why
        // it was being read again.
        if (ticket === latestRead.current && !options.keepShown) {
          setState({ kind: 'failed', reason: loadFailureOf(caught) });
        }
        return false;
      }
    },
    [siteId],
  );

  useEffect(() => {
    void read({ isRetry: false, keepShown: false });
    return () => {
      latestRead.current += 1;
    };
  }, [read]);

  // Arriving puts focus on the heading. A failure, or a successful retry, moves it on: the
  // button that was pressed is gone, and focus would otherwise fall to the page.
  useEffect(() => {
    document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
  }, [siteId]);
  // A refused download puts focus on its alert: the clicked button is disabled meanwhile, so
  // focus would otherwise drop to the page, and the alert can sit above the fold on a phone.
  const errorNoticeId = notice?.kind === 'error' ? notice.id : null;
  useEffect(() => {
    if (errorNoticeId !== null) document.getElementById(NOTICE_ERROR_ID)?.focus();
  }, [errorNoticeId]);
  useEffect(() => {
    const target = focusAfterDownload.current;
    if (active !== null || target === null) return;
    focusAfterDownload.current = null;
    const buttons = document
      .querySelector(`[data-period="${target.periodKey}"]`)
      ?.querySelectorAll<HTMLButtonElement>('.reports__downloads button');
    const button = buttons?.[REPORT_LANGUAGES.indexOf(target.language)];
    const focused = document.activeElement;
    // Only a focus the disabling dropped: if the reader moved on meanwhile, it stays there.
    if (focused === null || focused === document.body || focused === button) button?.focus();
  }, [active]);
  useEffect(() => {
    if (state.kind === 'failed') document.getElementById(LOAD_ERROR_ID)?.focus();
    else if (state.kind === 'ready' && wasRetry.current) {
      document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
    }
  }, [state.kind]);

  async function download(item: ReportMonthView, reportLanguage: ReportLanguage): Promise<void> {
    if (isDownloading.current) return;
    isDownloading.current = true;
    const noticeId = ++lastNoticeId.current;
    const domain = state.kind === 'ready' ? state.data.site.domain : '';
    const timeZone = state.kind === 'ready' ? state.data.displayTimeZone : 'UTC';
    let isListStale = false;
    setActive({ periodKey: item.periodKey, language: reportLanguage });
    setNotice(null);
    try {
      const { blob, filename } = await downloadReport(siteId, item.periodKey, reportLanguage);
      saveBlob(
        filename ?? fallbackFilename(domain, item.periodKey, reportLanguage, item.branded),
        blob,
      );
      focusAfterDownload.current = { periodKey: item.periodKey, language: reportLanguage };
      setNotice({ kind: 'status', id: noticeId, text: copy.downloadStarted });
    } catch (caught) {
      const failure = reportFailureOf(caught);
      isListStale = STALE_LIST_FAILURES.has(failure);
      setNotice({
        kind: 'error',
        id: noticeId,
        failure,
        text: failureMessage(copy, failure, item, language, timeZone),
        refresh: isListStale ? 'running' : 'none',
      });
    } finally {
      isDownloading.current = false;
      setActive(null);
    }
    // After the download is over: while the list is read again the refused month's button is
    // off but says what it always says, not "Preparing the PDF", which nothing is doing.
    if (isListStale) await refreshAfterRefusal(item.periodKey, noticeId);
  }

  async function refreshAfterRefusal(periodKey: string, noticeId: number): Promise<void> {
    refusedRef.current = new Set([...refusedRef.current, periodKey]);
    setRefusedPeriodKeys(refusedRef.current);
    // Only the months refused before this read started are covered by it.
    const covered = refusedRef.current;
    const isRead = await read({ isRetry: false, keepShown: true });
    if (isRead) {
      refusedRef.current = new Set([...refusedRef.current].filter((key) => !covered.has(key)));
      setRefusedPeriodKeys(refusedRef.current);
    }
    setNotice((current) =>
      current?.kind === 'error' && current.id === noticeId
        ? { ...current, refresh: isRead ? 'refreshed' : 'failed' }
        : current,
    );
  }

  const isMissingSite = state.kind === 'failed' && state.reason === 'not-found';
  return (
    <Window title={copy.windowTitle} className="monitoring-window reports-screen">
      <div className="reports__nav">
        <MonitoringLink to={`/monitoring/sites/${encodeURIComponent(siteId)}`}>
          <span aria-hidden="true">{'← '}</span>
          {copy.backToResults}
        </MonitoringLink>
      </div>
      <h2 id={TITLE_ID} tabIndex={-1} className="reports__title">
        {copy.pageTitle}
      </h2>
      {state.kind === 'ready' ? <p>{copy.lead(hostOf(state.data.site.domain))}</p> : null}
      {notice?.kind === 'error' ? (
        <div id={NOTICE_ERROR_ID} tabIndex={-1} className="alert reports__notice" role="alert">
          <span>{noticeText(copy, notice)}</span>
          {notice.failure === 'signed-out' ? (
            <div className="button-row">
              {/* A plain address on purpose: the page loads again, a signed-out visitor is asked
                  to sign in and comes back to this very address. */}
              <a
                className="button button--default monitoring-link"
                href={`/monitoring/sites/${encodeURIComponent(siteId)}/reports`}
              >
                {copy.downloadErrors.signInLink}
              </a>
            </div>
          ) : null}
        </div>
      ) : null}
      {/* Mounted from the start and empty: a live region announces text put into it, not one
          that appears already filled. */}
      <p className="reports__notice reports__status" role="status">
        {active !== null ? copy.preparing : notice?.kind === 'status' ? notice.text : ''}
      </p>
      {state.kind === 'loading' ? (
        <div role="status" aria-label={copy.loading}>
          <LoadingState />
        </div>
      ) : null}
      {state.kind === 'failed' ? (
        <div id={LOAD_ERROR_ID} tabIndex={-1} className="alert reports__load-error" role="alert">
          <strong>{loadFailureMessage(copy, state.reason)}</strong>
          {isMissingSite ? null : (
            <div className="button-row">
              <Button onClick={() => void read({ isRetry: true, keepShown: false })}>
                {copy.retry}
              </Button>
            </div>
          )}
        </div>
      ) : null}
      {state.kind === 'ready' ? (
        <ReportsList
          copy={copy}
          language={language}
          data={state.data}
          active={active}
          refusedPeriodKeys={refusedPeriodKeys}
          onDownload={(item, reportLanguage) => void download(item, reportLanguage)}
        />
      ) : null}
    </Window>
  );
}
