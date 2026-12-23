import { BuyerBasicDialog, BuyerFaq, BuyerPage, type BuyerPageProps } from './BuyerPage';
import { geoAuditCopy } from './geo-audit-copy';
import { copy } from './i18n';
import { usePublicNavigation } from './plan-actions';
import { PricingCards, PricingNotes, type ChosenPlan } from './Pricing';
import { pricingPageCopy } from './pricing-page-copy';
import { publicPagePath } from './public-page-routing';

export function PricingPage(props: BuyerPageProps) {
  const { language, planActions } = props;
  const { pendingPlan, onChoosePlan, onStartSite, authDialog, dialogOpen, openBasic, closeBasic } =
    usePublicNavigation(props.signedIn, planActions);
  function choose(plan: ChosenPlan) {
    if (plan === 'Basic' && planActions.onGuestAccount) openBasic();
    else onChoosePlan(plan);
  }
  return (
    <BuyerPage {...props} title={pricingPageCopy[language].title} active="pricing">
      <PricingCards language={language} pendingPlan={pendingPlan} onChoose={choose} />
      <PricingNotes
        language={language}
        showPricingLink={false}
        onFreeCheck={!props.signedIn && planActions.onStartSite ? () => onStartSite(null) : undefined}
      />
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
  );
}
