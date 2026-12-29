// How monitoring measures: on the monitoring landing, and on /checks once the offer says
// monitoring exists. The prerendered /checks page carries none of it.

import { methodNoteCopy } from './monitoring/method-note-copy';
import type { Language } from './i18n';
import { monitoringMethodologyCopy, type MethodPoint } from './monitoring-methodology-copy';
import { publicPagePath } from './public-page-routing';
import { useMonitoringOffers, type MonitoringOffers } from './use-monitoring-offers';
import './styles/monitoring-public.css';

/** Claude's monthly questions per plan, as the offer states them; null when no plan has them. */
function claudePoint(language: Language, offers: MonitoringOffers): MethodPoint | null {
  const copy = monitoringMethodologyCopy[language];
  const withClaude = offers.tiers.filter((tier) => tier.claudeQuestions > 0);
  if (withClaude.length === 0) return null;
  const tiers = new Intl.ListFormat(language).format(withClaude.map((tier) => tier.tier));
  const counts = withClaude
    .map((tier) => copy.claudeCount(tier.claudeQuestions, tier.tier))
    .join(', ');
  return { term: copy.claudeTerm, body: copy.claudeBody(tiers, counts) };
}

export function MonitoringMethodologyBlock(props: {
  readonly language: Language;
  readonly offers: MonitoringOffers;
  /** The anchor the block is linked by. */
  readonly id: string;
}) {
  const { language, offers, id } = props;
  const copy = monitoringMethodologyCopy[language];
  const claude = claudePoint(language, offers);
  const groups = [
    {
      ...copy.asking,
      points: [...copy.asking.points, ...(claude === null ? [] : [claude]), copy.unmeasured],
    },
    copy.reading,
    copy.acting,
    copy.data,
  ];
  return (
    <section id={id} className="legal-section monitoring-method">
      <h2>{copy.heading}</h2>
      <p>{methodNoteCopy[language].statement}</p>
      <p>{copy.evidence}</p>
      {groups.map((group) => (
        <div key={group.title} className="monitoring-method__group">
          <h3>{group.title}</h3>
          <ul>
            {group.points.map((point) => (
              <li key={point.term}>
                <strong>{point.term}</strong> <span>{point.body}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="monitoring-method__privacy">
        <a href={publicPagePath('privacy', language)}>{copy.privacyLink}</a>
      </p>
    </section>
  );
}

/** The /checks block: nothing until the offer is read, and nothing with monitoring off. */
export function MonitoringMethodology({ language }: { readonly language: Language }) {
  const offers = useMonitoringOffers();
  return offers === null ? null : (
    <MonitoringMethodologyBlock language={language} offers={offers} id="monitoring-methodology" />
  );
}
