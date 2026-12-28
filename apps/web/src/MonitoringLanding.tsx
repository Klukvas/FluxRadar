// The public monitoring landing, /monitoring/ai-visibility. It is drawn only on the client
// and needs no session. While monitoring is off it is the ordinary "page not found" screen.

import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';

import type { AppModel } from './app-model';
import { Button, LoadingState, MenuBar, Window } from './components';
import { copy, type Language } from './i18n';
import { MonitoringMethodologyBlock } from './MonitoringMethodology';
import { MONITORING_OFFER_TITLE_ID, MonitoringPricingBlock } from './MonitoringPricing';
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

function ItemSection(props: {
  readonly title: string;
  readonly items: readonly LandingItem[];
  /** Four steps in order read as one row or two pairs, never three and one. */
  readonly isChain?: boolean;
}) {
  return (
    <section className="legal-section">
      <h2>{props.title}</h2>
      <ul
        className={
          props.isChain === true
            ? 'monitoring-landing__grid monitoring-landing__grid--chain'
            : 'monitoring-landing__grid'
        }
      >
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

function HeaderActions(props: { readonly language: Language; readonly offers: MonitoringOffers }) {
  const text = monitoringLandingCopy[props.language];
  const hasSnapshot = props.offers.snapshotAvailable === true;
  const hasPlans = hasPurchasableTier(props.offers);
  if (!hasSnapshot && !hasPlans) return null;
  return (
    <p className="monitoring-landing__actions">
      {hasSnapshot ? (
        <a
          className="button button--default monitoring-offer__cta"
          href={`${SNAPSHOT_PATH}?lang=${props.language}`}
        >
          {text.snapshotLink}
        </a>
      ) : null}
      {hasPlans ? (
        <a
          className="button button--default monitoring-offer__cta"
          href={`#${MONITORING_OFFER_TITLE_ID}`}
        >
          {text.seePlans}
        </a>
      ) : null}
    </p>
  );
}

function LandingContent(props: {
  readonly language: Language;
  readonly offers: MonitoringOffers;
  readonly headingRef: Ref<HTMLHeadingElement>;
}) {
  const { language, offers } = props;
  const text = monitoringLandingCopy[language];
  const reportTiers = offers.tiers.filter((tier) => tier.report !== 'none').map((t) => t.tier);
  const features =
    reportTiers.length === 0
      ? text.features
      : [
          ...text.features,
          {
            title: text.reportTitle,
            body: text.reportBody(new Intl.ListFormat(language).format(reportTiers)),
          },
        ];
  return (
    <>
      <header className="legal-header">
        <div>
          <h1 ref={props.headingRef} tabIndex={-1}>
            {text.title}
          </h1>
          <p className="legal-lede">{text.lede}</p>
          <HeaderActions language={language} offers={offers} />
        </div>
      </header>
      <ItemSection title={text.chainTitle} items={text.chain} isChain />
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
  const heading = useRef<HTMLHeadingElement>(null);
  const failure = useRef<HTMLParagraphElement>(null);
  // The Retry button is gone while it reads again, so focus moves to what that brought up.
  // It waits for the reading to change: the failed one is still on screen at the click, and
  // its alert must not take focus again.
  const isRetrying = useRef(false);
  useEffect(() => {
    if (!isRetrying.current || reading.kind === 'loading') return;
    isRetrying.current = false;
    if (reading.kind === 'ready') heading.current?.focus();
    if (reading.kind === 'unknown') failure.current?.focus();
  }, [reading]);
  function retry() {
    isRetrying.current = true;
    setAttempt((count) => count + 1);
  }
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
          <p ref={failure} role="alert" tabIndex={-1}>
            {text.loadFailed}
          </p>
          <Button onClick={retry}>{text.retry}</Button>
        </Window>
      ) : null}
      {reading.kind === 'ready' ? (
        <LandingContent language={language} offers={reading.offers} headingRef={heading} />
      ) : null}
    </LandingShell>
  );
}
