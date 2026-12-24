// Whom the assistants name in the same answers: the site's share of voice and
// the businesses recommended instead. One block, one scope line: the engines and
// the window every number below it comes from.

import { useId } from 'react';

import type { Language } from '../i18n';
import { formatShare, type ShareOfVoiceView } from './dashboard-api';
import { windowText, type DashboardCopy } from './dashboard-copy';

export function CompetitorsPanel(props: {
  readonly language: Language;
  readonly copy: DashboardCopy;
  readonly shareOfVoice: ShareOfVoiceView;
}) {
  const { language, copy, shareOfVoice } = props;
  const headingId = useId();
  const engines = shareOfVoice.engines.map((engine) => copy.engineNames[engine]).join(' + ');
  return (
    <section className="panel dash-panel" aria-labelledby={headingId}>
      <h3 id={headingId} className="panel__label">
        {copy.competitorsTitle}
      </h3>
      <div data-metric="share-of-voice">
        <p className="dash-scope">
          {engines} · {windowText(copy, language, shareOfVoice.window)}
        </p>
        <p className="dash-figure">{formatShare(shareOfVoice.share)}</p>
        <p>{copy.ownShareLabel}</p>
        <p>
          {shareOfVoice.totalMentions === 0
            ? copy.noAnswersYet
            : copy.shareOfVoice(shareOfVoice.brandMentions, shareOfVoice.totalMentions)}
        </p>
        <h4 className="dash-subtitle">{copy.instead}</h4>
        {shareOfVoice.recommendedInstead.length === 0 ? (
          <p className="muted">{copy.noCompetitors}</p>
        ) : (
          <ol className="dash-list">
            {shareOfVoice.recommendedInstead.map((competitor) => (
              <li key={competitor.name} className="dash-list__item">
                <div className="dash-list__main">
                  <strong>{competitor.name}</strong>
                  <span className="status-chip status-chip--neutral">
                    {competitor.tracked ? copy.trackedChip : copy.foundChip}
                  </span>
                </div>
                <span className="muted">{copy.answersNaming(competitor.answers)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
