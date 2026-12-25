// One finished service month of the reports list: its monthly scan (with a link to the scan
// report, whatever the plan) and its PDF (downloadable only where the plan has one).
//
// Every sentence comes from reports-copy.ts; nothing the server wrote is drawn, only its
// machine-readable fields.

import { Button, StatusChip } from '../components';
import { formatDate } from '../format-date';
import type { Language } from '../i18n';
import {
  REPORT_LANGUAGES,
  scanScreenPath,
  scanStatusOf,
  type GrantScanView,
  type ReportLanguage,
  type ReportMonthView,
} from './reports-api';
import type { ReportsCopy } from './reports-copy';

/** The chip's machine word picks its colour; its label is the translated one. */
const CHIP_STATUS = {
  running: 'Running',
  finished: 'Completed',
  partial: 'Partial',
  failed: 'Failed',
} as const;

export interface ActiveDownload {
  readonly periodKey: string;
  readonly language: ReportLanguage;
}

function ScanBlock(props: {
  readonly copy: ReportsCopy;
  readonly scan: GrantScanView | null | undefined;
  readonly range: string;
}) {
  const { copy, scan, range } = props;
  const status = scanStatusOf(scan);
  if (scan == null || status === 'none') {
    return <p className="reports__scan-text">{copy.scanNone}</p>;
  }
  const path = scanScreenPath(scan.reportPath);
  const text =
    status === 'running'
      ? copy.scanRunning
      : status === 'finished'
        ? copy.scanFinished
        : status === 'failed'
          ? copy.scanFailed
          : scan.partialReason === 'budget'
            ? copy.scanPartialBudget
            : copy.scanPartial;
  // A scan that read something has a report to open; one that is still running or did not
  // finish is opened as "the scan". Without a path there is nothing to link and nothing to say.
  const linkLabel =
    status === 'finished' || status === 'partial' ? copy.scanLinkReport : copy.scanLinkOpen;
  return (
    <>
      <div className="reports__scan-head">
        <StatusChip status={CHIP_STATUS[status]} label={copy.scanStatusLabels[status]} />
        <span className="reports__scan-text">{text}</span>
      </div>
      {scan.requestLimit === null ? null : (
        <p className="reports__limit technical">{copy.requestLimit(scan.requestLimit)}</p>
      )}
      {path === null ? null : (
        // The scan screen is a page of the app outside /monitoring: a plain address, not the
        // monitoring router's in-app link.
        <a
          className="button button--default monitoring-link reports__scan-link"
          href={path}
          aria-label={copy.scanLinkFor(linkLabel, range)}
        >
          {linkLabel}
        </a>
      )}
    </>
  );
}

function PdfBlock(props: {
  readonly copy: ReportsCopy;
  readonly language: Language;
  readonly item: ReportMonthView;
  readonly range: string;
  readonly active: ActiveDownload | null;
  readonly isRefused: boolean;
  readonly onDownload: (language: ReportLanguage) => void;
}) {
  const { copy, language, item, range, active } = props;
  if (item.unavailableReason === 'not-in-plan') {
    return <p className="reports__pdf-note">{copy.notInPlan}</p>;
  }
  if (item.unavailableReason === 'not-final') {
    return <p className="reports__pdf-note">{copy.notFinal(formatDate(item.finalAt, language))}</p>;
  }
  if (!item.available) return null;
  return (
    <>
      <div className="reports__downloads">
        {REPORT_LANGUAGES.map((reportLanguage) => {
          const isRunning =
            active !== null &&
            active.periodKey === item.periodKey &&
            active.language === reportLanguage;
          const name = copy.languageNames[reportLanguage];
          return (
            <Button
              key={reportLanguage}
              disabled={active !== null || props.isRefused}
              aria-label={isRunning ? copy.preparing : copy.downloadPdfFor(name, range)}
              onClick={() => props.onDownload(reportLanguage)}
            >
              {isRunning ? copy.preparing : copy.downloadPdf(name)}
            </Button>
          );
        })}
      </div>
      {item.branded ? <p className="reports__pdf-note">{copy.brandedNote}</p> : null}
    </>
  );
}

export function ReportMonthItem(props: {
  readonly copy: ReportsCopy;
  readonly language: Language;
  readonly item: ReportMonthView;
  readonly active: ActiveDownload | null;
  /** The server just said this month is out of date and the list has not been read again. */
  readonly isRefused: boolean;
  readonly onDownload: (language: ReportLanguage) => void;
}) {
  const { copy, language, item } = props;
  const range = copy.monthRange(formatDate(item.from, language), formatDate(item.to, language));
  const isVoid = item.unavailableReason === 'void';
  return (
    <li className="reports__month" data-period={item.periodKey}>
      <h4 className="reports__month-title technical">{range}</h4>
      {isVoid ? (
        // A refunded month has no report and no scan to show; nothing links to a scan.
        <p className="reports__pdf-note">{copy.voided}</p>
      ) : (
        <>
          <ScanBlock copy={copy} scan={item.grantScan} range={range} />
          <PdfBlock
            copy={copy}
            language={language}
            item={item}
            range={range}
            active={props.active}
            isRefused={props.isRefused}
            onDownload={props.onDownload}
          />
        </>
      )}
    </li>
  );
}
