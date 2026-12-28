import { BuyerBasicDialog, BuyerFaq, BuyerPage, type BuyerPageProps } from './BuyerPage';
import { geoAuditCopy } from './geo-audit-copy';
import { copy } from './i18n';
import { MonitoringPricing } from './MonitoringPricing';
import { UAH_REFERENCE } from './payment-trust';
import { usePublicNavigation } from './plan-actions';
import { PricingCards, PricingNotes, type ChosenPlan } from './Pricing';
import { pricingPageCopy } from './pricing-page-copy';
import { publicPagePath } from './public-page-routing';
import { UahEstimateDateContext, useMonitoringOffers } from './use-monitoring-offers';

export function PricingPage(props: BuyerPageProps) {
  const { language, planActions } = props;
  const { pendingPlan, onChoosePlan, onStartSite, authDialog, dialogOpen, openBasic, closeBasic } =
    usePublicNavigation(props.signedIn, planActions);
  const offers = useMonitoringOffers();
  function choose(plan: ChosenPlan) {
    if (plan === 'Basic' && planActions.onGuestAccount) openBasic();
    else onChoosePlan(plan);
  }
  // With the monitoring block beside them, each hryvnia figure says which day's rate it uses.
  return (
    <UahEstimateDateContext.Provider value={offers === null ? null : UAH_REFERENCE.date}>
      <BuyerPage {...props} title={pricingPageCopy[language].title} active="pricing">
        <PricingCards language={language} pendingPlan={pendingPlan} onChoose={choose} />
        <PricingNotes
          language={language}
          showPricingLink={false}
          onFreeCheck={!props.signedIn && planActions.onStartSite ? () => onStartSite(null) : undefined}
        />
        <MonitoringPricing language={language} />
        <BuyerFaq language={language} section="buying" />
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
