import { useState } from 'react';
import { BuyerBasicDialog, BuyerFaq, BuyerPage, type BuyerPageProps } from './BuyerPage';
import { geoAuditCopy } from './geo-audit-copy';
import { copy } from './i18n';
import { PricingCards, PricingExplainer, type ChosenPlan } from './Pricing';
import { pricingPageCopy } from './pricing-page-copy';
import { publicPagePath } from './public-page-routing';

export function PricingPage(props: BuyerPageProps) {
  const { language, planActions } = props;
  const [dialogOpen, setDialogOpen] = useState(false);
  function choose(plan: ChosenPlan) {
    if (plan === 'Basic' && planActions.onGuestAccount) setDialogOpen(true);
    else planActions.onChoosePlan(plan);
  }
  return (
    <BuyerPage {...props} title={pricingPageCopy[language].title} active="pricing">
      <PricingCards language={language} onChoose={choose} />
      <PricingExplainer
        language={language}
        showPricingLink={false}
        onFreeCheck={planActions.onStartSite ? () => planActions.onStartSite?.(null) : undefined}
      />
      <BuyerFaq language={language} section="buying" />
      <p className="home__pricing-links">
        <a href={publicPagePath('terms', language) + '#terms-paid'}>
          {copy[language].home.footer.refundLink}
        </a>
        <a href={publicPagePath('geoAudit', language)}>{geoAuditCopy[language].link}</a>
      </p>
      {dialogOpen && (
        <BuyerBasicDialog
          language={language}
          actions={planActions}
          close={() => setDialogOpen(false)}
        />
      )}
    </BuyerPage>
  );
}
