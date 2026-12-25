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
  STALE_LIST_FAILURES,
  downloadReport,
  fallbackFilename,
  isReportsResponse,
  loadReports,
  reportFailureOf,
  saveBlob,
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

/** What the last download said: a refusal (an alert) or the start of a download (a status). */
interface Notice {
  readonly kind: 'error' | 'status';
  readonly text: string;
}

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
      return errors.notFinal(formatDate(item.finalAt, language));
    case 'too-large':
      return errors.tooLarge;
    case 'rate-limited':
      return errors.rateLimited;
    default:
      return errors.generic;
  }
}

function hostOf(domain: string): string {
  try {
    return new URL(domain).hostname;
  } catch {
    return domain;
  }
}

function ReportsList(props: {
  readonly copy: ReportsCopy;
  readonly language: Language;
  readonly data: ReportsResponse;
  readonly active: ActiveDownload | null;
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
        <EmptyState
          title={copy.emptyTitle}
          description={
            data.firstReportDate === null
              ? copy.emptyBody
              : copy.firstReport(formatDate(data.firstReportDate, language))
          }
        />
      ) : (
        <>
          <h3 className="reports__list-title">{copy.listTitle}</h3>
          <ul className="reports__months">
            {data.items.map((item) => (
              <ReportMonthItem
                key={item.periodKey}
                copy={copy}
                language={language}
                item={item}
                active={props.active}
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
  // A synchronous guard: `active` only disables the buttons after the next render, so a fast
  // double click would otherwise render the same PDF twice.
  const isDownloading = useRef(false);
  const wasRetry = useRef(false);
  const latestRead = useRef(0);

  /** Reads the list; `keepShown` leaves the list on screen while it is read again. */
  const read = useCallback(
    async (options: { readonly isRetry: boolean; readonly keepShown: boolean }) => {
      const ticket = ++latestRead.current;
      wasRetry.current = options.isRetry;
      if (!options.keepShown) setState({ kind: 'loading' });
      try {
        const data = await loadReports(siteId);
        if (!isReportsResponse(data)) throw new Error('not a reports list');
        if (ticket === latestRead.current) setState({ kind: 'ready', data });
      } catch (caught) {
        // A refresh that fails leaves the list that is on screen; the notice already says why
        // it was being read again.
        if (ticket === latestRead.current && !options.keepShown) {
          setState({ kind: 'failed', reason: loadFailureOf(caught) });
        }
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
  useEffect(() => {
    if (notice?.kind === 'error') document.getElementById(NOTICE_ERROR_ID)?.focus();
  }, [notice]);
  useEffect(() => {
    if (state.kind === 'failed') document.getElementById(LOAD_ERROR_ID)?.focus();
    else if (state.kind === 'ready' && wasRetry.current) {
      document.getElementById(TITLE_ID)?.focus({ preventScroll: true });
    }
  }, [state.kind]);

  async function download(item: ReportMonthView, reportLanguage: ReportLanguage): Promise<void> {
    if (isDownloading.current) return;
    isDownloading.current = true;
    setActive({ periodKey: item.periodKey, language: reportLanguage });
    setNotice(null);
    try {
      const { blob, filename } = await downloadReport(siteId, item.periodKey, reportLanguage);
      saveBlob(filename ?? fallbackFilename(item.periodKey, reportLanguage, item.branded), blob);
      setNotice({ kind: 'status', text: copy.downloadStarted });
    } catch (caught) {
      const failure = reportFailureOf(caught);
      setNotice({ kind: 'error', text: failureMessage(copy, failure, item, language) });
      if (STALE_LIST_FAILURES.has(failure)) await read({ isRetry: false, keepShown: true });
    } finally {
      isDownloading.current = false;
      setActive(null);
    }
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
          {notice.text}
        </div>
      ) : null}
      {/* Mounted from the start and empty: a live region announces text put into it, not one
          that appears already filled. */}
      <p className="reports__notice reports__status" role="status">
        {notice?.kind === 'status' ? notice.text : ''}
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
          onDownload={(item, reportLanguage) => void download(item, reportLanguage)}
        />
      ) : null}
    </Window>
  );
}
