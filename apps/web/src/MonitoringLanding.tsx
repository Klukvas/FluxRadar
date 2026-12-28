// The public monitoring landing, /monitoring/ai-visibility. It is drawn only on the client
// and needs no session. While monitoring is off it is the ordinary "page not found" screen.

import { useEffect, useState, type ReactNode } from 'react';

import type { AppModel } from './app-model';
import { Button, LoadingState, MenuBar, Window } from './components';
import { copy, type Language } from './i18n';
import { MonitoringMethodologyBlock } from './MonitoringMethodology';
import { MonitoringPricingBlock } from './MonitoringPricing';
import { monitoringLandingCopy, type LandingItem } from './monitoring-landing-copy';
import { NotFoundScreen } from './NotFoundScreen';
import { PublicDocumentFooter } from './PublicDocumentFooter';
import {
  hasPurchasableTier,
  useMonitoringOffersReading,
  type MonitoringOffers,
} from './use-monitoring-offers';
import './styles/buyer-pages.css';
import './styles/monitoring-public.css';

const METHOD_ID = 'method';
const SNAPSHOT_PATH = '/monitoring/snapshot';

/**
 * The shell writes the workspace title for this screen in an effect of its own, which React
 * runs after this one; writing in a microtask puts the landing's title on top of it.
 */
function useLandingTitle(title: string, isShown: boolean): void {
  useEffect(() => {
    if (!isShown) return undefined;
    let isCurrent = true;
    queueMicrotask(() => {
      if (isCurrent) document.title = title;
    });
    return () => {
      isCurrent = false;
    };
  }, [title, isShown]);
}

/** A `#method` link arrives before the section exists, so the jump is made once it does. */
function useMethodAnchor(isShown: boolean): void {
  useEffect(() => {
    if (isShown && window.location.hash === `#${METHOD_ID}`) {
      document.getElementById(METHOD_ID)?.scrollIntoView({ block: 'start' });
    }
  }, [isShown]);
}

function LandingShell({ app, children }: { readonly app: AppModel; readonly children: ReactNode }) {
  const { language } = app;
  return (
    <div className="app-shell legal-shell">
      <MenuBar
        variant="public"
        active="monitoring"
        language={language}
        signedIn={app.account !== null}
        onLanguageChange={app.changeLanguage}
      />
      <main className="legal-main buyer-page monitoring-landing">
        {children}
        <PublicDocumentFooter language={language} labels={copy[language].checks} />
      </main>
    </div>
  );
}

function ItemSection(props: { readonly title: string; readonly items: readonly LandingItem[] }) {
  return (
    <section className="legal-section">
      <h2>{props.title}</h2>
      <ul className="monitoring-landing__grid">
        {props.items.map((item) => (
          <li key={item.title}>
            <h3>{item.title}</h3>
            <p>{item.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LandingContent(props: { readonly language: Language; readonly offers: MonitoringOffers }) {
  const { language, offers } = props;
  const text = monitoringLandingCopy[language];
  const reportTiers = offers.tiers.filter((tier) => tier.report !== 'none').map((t) => t.tier);
  const features =
    reportTiers.length === 0
      ? text.features
      : [
          ...text.features,
          { title: text.reportTitle, body: text.reportBody(reportTiers.join(', ')) },
        ];
  return (
    <>
      <header className="legal-header">
        <div>
          <h1>{text.title}</h1>
          <p className="legal-lede">{text.lede}</p>
        </div>
      </header>
      <ItemSection title={text.chainTitle} items={text.chain} />
      <ItemSection title={text.featuresTitle} items={features} />
      <ItemSection title={text.audienceTitle} items={text.audience} />
      {hasPurchasableTier(offers) ? (
        <MonitoringPricingBlock language={language} offers={offers} showLandingLink={false} />
      ) : null}
      <MonitoringMethodologyBlock language={language} offers={offers} id={METHOD_ID} />
      {offers.snapshotAvailable === true ? (
        <section className="legal-section">
          <h2>{text.snapshotTitle}</h2>
          <p>{text.snapshotBody}</p>
          <a
            className="button button--default monitoring-offer__cta"
            href={`${SNAPSHOT_PATH}?lang=${language}`}
          >
            {text.snapshotLink}
          </a>
        </section>
      ) : null}
    </>
  );
}

export function MonitoringLanding({ app }: { readonly app: AppModel }) {
  const { language } = app;
  const [attempt, setAttempt] = useState(0);
  const reading = useMonitoringOffersReading(attempt);
  const text = monitoringLandingCopy[language];
  const isShown = reading.kind === 'ready';
  useLandingTitle(text.documentTitle, isShown);
  useMethodAnchor(isShown);
  if (reading.kind === 'off') return <NotFoundScreen app={app} />;
  return (
    <LandingShell app={app}>
      {reading.kind === 'loading' ? (
        <Window title={text.loading} terminal>
          <div role="status" aria-label={text.loading}>
            <LoadingState />
          </div>
        </Window>
      ) : null}
      {reading.kind === 'unknown' ? (
        <Window title={text.loadFailed} terminal>
          <p role="alert">{text.loadFailed}</p>
          <Button onClick={() => setAttempt((count) => count + 1)}>{text.retry}</Button>
        </Window>
      ) : null}
      {reading.kind === 'ready' ? (
        <LandingContent language={language} offers={reading.offers} />
      ) : null}
    </LandingShell>
  );
}
