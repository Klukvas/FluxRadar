import { useEffect } from 'react';

import { BuyerBasicDialog, BuyerPage, type BuyerPageProps } from './BuyerPage';
import { geoAuditCopy } from './geo-audit-copy';
import { copy, type Language } from './i18n';
import { MonitoringPricing } from './MonitoringPricing';
import { UAH_REFERENCE } from './payment-trust';
import { usePublicNavigation } from './plan-actions';
import { PricingCards, PricingNotes, type ChosenPlan } from './Pricing';
import { pricingPageCopy } from './pricing-page-copy';
import { publicPagePath } from './public-page-routing';
import { UahEstimateDateContext, useMonitoringOffers } from './use-monitoring-offers';

/**
 * The buying questions, as `BuyerFaq` draws them. Beside the monitoring block the answer to
 * "is this a subscription?" has to cover the subscription too.
 */
function PricingFaq(props: { readonly language: Language; readonly sellsMonitoring: boolean }) {
  const { sections } = copy[props.language].faq;
  const { monitoringSubscription } = pricingPageCopy[props.language];
  const entries = sections.find((section) => section.id === 'buying')?.entries ?? [];
  return (
    <section className="legal-section">
      <h2>{copy[props.language].nav.faq}</h2>
      {entries.map((entry) => {
        const isReplaced =
          props.sellsMonitoring && entry.question === monitoringSubscription.question;
        const { answer } = isReplaced ? monitoringSubscription : entry;
        return (
          <details key={entry.question}>
            <summary>{entry.question}</summary>
            {answer.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </details>
        );
      })}
    </section>
  );
}

/**
 * The document title and description once monitoring is sold here too. The shell writes the
 * one-time wording in an effect of its own, which React runs after this one, so these are
 * written in a microtask. `isCovered` is a dialog that has the title for itself.
 */
function useMonitoringMetadata(language: Language, isSelling: boolean, isCovered: boolean): void {
  useEffect(() => {
    if (!isSelling || isCovered) return undefined;
    let isCurrent = true;
    queueMicrotask(() => {
      if (!isCurrent) return;
      const { monitoringDocumentTitle, monitoringDescription } = pricingPageCopy[language];
      document.title = monitoringDocumentTitle;
      for (const [selector, content] of [
        ['meta[name="description"]', monitoringDescription],
        ['meta[property="og:title"]', monitoringDocumentTitle],
        ['meta[property="og:description"]', monitoringDescription],
        ['meta[name="twitter:title"]', monitoringDocumentTitle],
        ['meta[name="twitter:description"]', monitoringDescription],
      ] as const) {
        document.head.querySelector(selector)?.setAttribute('content', content);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [language, isSelling, isCovered]);
}

export function PricingPage(props: BuyerPageProps) {
  const { language, planActions } = props;
  const { pendingPlan, onChoosePlan, onStartSite, authDialog, dialogOpen, openBasic, closeBasic } =
    usePublicNavigation(props.signedIn, planActions);
  // Null on the server and on the first client render, so both draw the one-time wording.
  const offers = useMonitoringOffers();
  const heading = pricingPageCopy[language];
  useMonitoringMetadata(language, offers !== null, planActions.renderAuth !== undefined);
  function choose(plan: ChosenPlan) {
    if (plan === 'Basic' && planActions.onGuestAccount) openBasic();
    else onChoosePlan(plan);
  }
  // With the monitoring block beside them, each hryvnia figure says which day's rate it uses.
  return (
    <UahEstimateDateContext.Provider value={offers === null ? null : UAH_REFERENCE.date}>
      <BuyerPage
        {...props}
        title={offers === null ? heading.title : heading.monitoringTitle}
        active="pricing"
      >
        <PricingCards language={language} pendingPlan={pendingPlan} onChoose={choose} />
        <PricingNotes
          language={language}
          showPricingLink={false}
          onFreeCheck={
            !props.signedIn && planActions.onStartSite ? () => onStartSite(null) : undefined
          }
        />
        <MonitoringPricing language={language} />
        <PricingFaq language={language} sellsMonitoring={offers !== null} />
        <p className="home__pricing-links">
          <a href={publicPagePath('terms', language) + '#terms-paid'}>
            {copy[language].home.footer.refundLink}
          </a>
          <a href={publicPagePath('geoAudit', language)}>{geoAuditCopy[language].link}</a>
        </p>
        {authDialog}
        {dialogOpen && (
          <BuyerBasicDialog
            language={language}
            actions={{ ...planActions, onChoosePlan }}
            close={closeBasic}
          />
        )}
      </BuyerPage>
    </UahEstimateDateContext.Provider>
  );
}
