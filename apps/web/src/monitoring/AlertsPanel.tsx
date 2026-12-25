// "Open alerts": the problems the weekly health check found for one site and that are
// still open, newest first, inside the dashboard.
//
// Only open alerts are drawn. The list says when an alert closed but not why, and a
// closed alert is never called fixed, so nothing about a closed one is shown. Dates are
// in the account's display time zone.

import { useEffect, useState } from 'react';

import type { Language } from '../i18n';
import { formatActionDay } from './actions-copy';
import {
  OPEN_ALERTS_SHOWN,
  isAlertsList,
  loadAlerts,
  openAlertsOf,
  type AlertView,
} from './alerts-api';
import { alertDetail, alertsCopy, alertTitle, type AlertsCopy } from './alerts-copy';
import '../styles/monitoring-alerts.css';

export const ALERTS_ID = 'monitoring-alerts';

type LoadState =
  | {
      readonly kind: 'ready';
      readonly siteId: string;
      readonly items: readonly AlertView[];
      readonly timeZone: string;
    }
  | { readonly kind: 'failed'; readonly siteId: string };

const SEVERITY_CHIP = { critical: 'error', warning: 'warning', info: 'info' } as const;

function AlertRow(props: {
  readonly alert: AlertView;
  readonly language: Language;
  readonly timeZone: string;
  readonly copy: AlertsCopy;
}) {
  const { alert, language, timeZone, copy } = props;
  const detail = alertDetail(alert, language);
  return (
    <li className="alerts__item" data-severity={alert.severity} data-kind={alert.kind}>
      <div className="alerts__head">
        <strong>{alertTitle(alert, language)}</strong>
        <span className={`status-chip status-chip--${SEVERITY_CHIP[alert.severity] ?? 'info'}`}>
          {copy.severity[alert.severity] ?? copy.severity.info}
        </span>
        {alert.returned ? (
          <span className="status-chip status-chip--neutral">
            {copy.returned}
            <span className="sr-only">. {copy.returnedNote}</span>
          </span>
        ) : null}
      </div>
      {detail === null ? null : <p>{detail}</p>}
      <p className="muted alerts__date">
        {copy.opened(formatActionDay(alert.openedAt, timeZone, language))}
      </p>
    </li>
  );
}

function AlertList(props: {
  readonly items: readonly AlertView[];
  readonly language: Language;
  readonly timeZone: string;
  readonly copy: AlertsCopy;
}) {
  return (
    <ul className="alerts__list">
      {props.items.map((alert) => (
        <AlertRow
          key={alert.id}
          alert={alert}
          language={props.language}
          timeZone={props.timeZone}
          copy={props.copy}
        />
      ))}
    </ul>
  );
}

export function AlertsPanel(props: { readonly language: Language; readonly siteId: string }) {
  const { language, siteId } = props;
  const copy = alertsCopy[language];
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<LoadState | null>(null);

  useEffect(() => {
    let isCurrent = true;
    loadAlerts(siteId)
      .then((list) => {
        if (!isCurrent) return;
        setLoaded(
          isAlertsList(list)
            ? {
                kind: 'ready',
                siteId,
                items: openAlertsOf(list.items),
                timeZone: list.displayTimeZone,
              }
            : { kind: 'failed', siteId },
        );
      })
      .catch(() => {
        if (isCurrent) setLoaded({ kind: 'failed', siteId });
      });
    return () => {
      isCurrent = false;
    };
  }, [siteId, attempt]);

  const current = loaded?.siteId === siteId ? loaded : null;
  return (
    <section className="panel dash-panel alerts" aria-labelledby={ALERTS_ID}>
      <h3 id={ALERTS_ID} tabIndex={-1} className="panel__label">
        {copy.title}
      </h3>
      <p>{copy.intro}</p>
      {current === null ? (
        <p className="muted" aria-live="polite">
          {copy.loading}
        </p>
      ) : null}
      {current?.kind === 'failed' ? (
        <div className="alert dash-load-error" role="alert">
          <p>{copy.loadFailed}</p>
          <button
            className="button"
            type="button"
            onClick={() => {
              setLoaded(null);
              setAttempt((count) => count + 1);
            }}
          >
            {copy.retry}
          </button>
        </div>
      ) : null}
      {current?.kind === 'ready' && current.items.length === 0 ? (
        <p className="muted">{copy.none}</p>
      ) : null}
      {current?.kind === 'ready' && current.items.length > 0 ? (
        <>
          <AlertList
            items={current.items.slice(0, OPEN_ALERTS_SHOWN)}
            language={language}
            timeZone={current.timeZone}
            copy={copy}
          />
          {current.items.length > OPEN_ALERTS_SHOWN ? (
            <details className="alerts__more">
              <summary>{copy.showMoreSummary(current.items.length - OPEN_ALERTS_SHOWN)}</summary>
              <AlertList
                items={current.items.slice(OPEN_ALERTS_SHOWN)}
                language={language}
                timeZone={current.timeZone}
                copy={copy}
              />
            </details>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
