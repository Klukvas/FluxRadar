// What the plan allows and what was used, and how the latest checks went. The
// "N of M questions were asked" line is the customer's explanation for a check
// that stopped early on its allowance.

import { useId } from 'react';

import { StatusChip } from '../components';
import type { Language } from '../i18n';
import { formatMoment, type RunStatus, type RunSummaryView, type UsageView } from './dashboard-api';
import { periodText, type DashboardCopy } from './dashboard-copy';

/** The status words the shared chip colours by; the label shown is the translated one. */
const CHIP_STATUS: Readonly<Record<RunStatus, string>> = {
  pending: 'Queued',
  running: 'Running',
  completed: 'Completed',
  partial: 'Partial',
  'budget-stopped': 'Partial',
  deferred: 'Partial',
  failed: 'Failed',
  skipped: 'Skipped',
};

function RunsTable(props: {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly runs: readonly RunSummaryView[];
  readonly timeZone: string;
}) {
  const { language, copy, runs, timeZone } = props;
  return (
    <div className="table-wrap">
      <table className="data-table">
        <caption className="sr-only">{copy.runsTitle}</caption>
        <thead>
          <tr>
            <th scope="col">{copy.runColumns.period}</th>
            <th scope="col">{copy.runColumns.status}</th>
            <th scope="col">{copy.runColumns.asked}</th>
            <th scope="col">{copy.runColumns.finished}</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={`${run.cadence}-${run.periodKey}`}>
              <th scope="row">{periodText(copy, language, run.periodKey)}</th>
              <td data-label={copy.runColumns.status}>
                <StatusChip status={CHIP_STATUS[run.status]} label={copy.runStatuses[run.status]} />
              </td>
              <td data-label={copy.runColumns.asked}>
                {copy.usedOf(run.askedQuestions, run.plannedQuestions)}
              </td>
              <td data-label={copy.runColumns.finished}>
                {run.finishedAt === null
                  ? copy.notFinished
                  : formatMoment(run.finishedAt, timeZone, language)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UsagePanel(props: {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly usage: UsageView;
  readonly runs: readonly RunSummaryView[];
  readonly timeZone: string;
}) {
  const { language, copy, usage, runs, timeZone } = props;
  const headingId = useId();
  const rows: readonly (readonly [string, string])[] = [
    [copy.usageRows.sites, copy.usedOf(usage.sites.used, usage.sites.limit)],
    [copy.usageRows.questions, copy.usedOf(usage.questions.used, usage.questions.limit)],
    [copy.usageRows.weekly, copy.usedOf(usage.weeklyQuestions.used, usage.weeklyQuestions.limit)],
    [copy.usageRows.rotation, String(usage.monthlyRotationQuestions)],
    [copy.usageRows.claude, String(usage.claudeQuestions)],
    [copy.usageRows.competitors, copy.usedOf(usage.competitors.tracked, usage.competitors.limit)],
  ];
  const latest = usage.latestRun;
  return (
    <section className="panel dash-panel" aria-labelledby={headingId}>
      <h3 id={headingId} className="panel__label">
        {copy.usageTitle}
      </h3>
      <dl className="dash-facts">
        {rows.map(([label, value]) => (
          <div key={label} className="dash-facts__row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {latest === null ? null : (
        <p data-run="latest">
          {copy.latestRun(
            periodText(copy, language, latest.periodKey),
            copy.runStatuses[latest.status],
            latest.askedQuestions,
            latest.plannedQuestions,
          )}
        </p>
      )}
      {runs.length === 0 ? null : (
        <>
          <h4 className="dash-subtitle">{copy.runsTitle}</h4>
          <RunsTable language={language} copy={copy} runs={runs} timeZone={timeZone} />
        </>
      )}
    </section>
  );
}
