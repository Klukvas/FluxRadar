// The sites the assistants cited in their answers, most cited first. Taken from
// the site's own answers in the same four-week window as the headline.

import { useId } from 'react';

import type { Language } from '../i18n';
import type { SourceDomainView, WeekRange } from './dashboard-api';
import { windowText, type DashboardCopy } from './dashboard-copy';

export function SourcesPanel(props: {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly sources: readonly SourceDomainView[];
  readonly window: WeekRange | null;
}) {
  const { language, copy, sources } = props;
  const headingId = useId();
  return (
    <section className="panel dash-panel" aria-labelledby={headingId}>
      <h3 id={headingId} className="panel__label">
        {copy.sourcesTitle}
      </h3>
      <div data-metric="sources">
        <p>{copy.sourcesIntro}</p>
        <p className="dash-scope">
          {copy.allEngines} · {windowText(copy, language, props.window)}
        </p>
        {sources.length === 0 ? (
          <p className="muted">{copy.noSources}</p>
        ) : (
          <ol className="dash-list">
            {sources.map((source) => (
              <li key={source.domain} className="dash-list__item">
                <div className="dash-list__main">
                  <strong className="technical">{source.domain}</strong>
                  {source.ownSite ? (
                    <span className="status-chip status-chip--ok">{copy.ownSiteChip}</span>
                  ) : null}
                  {source.competitor ? (
                    <span className="status-chip status-chip--warning">{copy.competitorChip}</span>
                  ) : null}
                </div>
                <span className="muted">{copy.citedLine(source.citations, source.answers)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
