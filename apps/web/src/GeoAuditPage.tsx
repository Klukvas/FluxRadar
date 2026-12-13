import { useState } from 'react';
import { BuyerBasicDialog, BuyerFaq, BuyerPage, type BuyerPageProps } from './BuyerPage';
import { Button } from './components';
import { geoAuditCopy } from './geo-audit-copy';
import { copy } from './i18n';
import { pricingPageCopy } from './pricing-page-copy';
import { publicPagePath } from './public-page-routing';

export function GeoAuditPage(props: BuyerPageProps) {
  const { language, planActions } = props;
  const [dialogOpen, setDialogOpen] = useState(false);
  const t = geoAuditCopy[language];
  const pricing = copy[language].pricing;
  function chooseBasic() {
    if (planActions.onGuestAccount) setDialogOpen(true);
    else planActions.onChoosePlan('Basic');
  }
  return (
    <BuyerPage {...props} title={t.title} active="geo-audit">
      <p className="legal-lede">{t.intro}</p>
      <section className="legal-section">
        <h2>{t.checksTitle}</h2>
        <ul>
          {t.checks.map((check) => (
            <li key={check}>{check}</li>
          ))}
        </ul>
        <a href={publicPagePath('checks', language) + '#checks-ai-seo'}>{pricing.coverageLink}</a>
      </section>
      <section className="legal-section">
        <h2>{t.reportTitle}</h2>
        <p>{t.report}</p>
        <p>
          {t.example} <a href={publicPagePath('exampleReport', language)}>{pricing.exampleLink}</a>
        </p>
      </section>
      <section className="legal-section">
        <h2>{pricingPageCopy[language].title}</h2>
        <p>{t.price}</p>
        <div className="home__pricing-links">
          <Button variant="primary" onClick={chooseBasic}>
            {pricing.chooseBasic} · {pricing.cards.basic.price}
          </Button>
          <Button onClick={() => planActions.onChoosePlan('Complete')}>
            {pricing.chooseComplete} · {pricing.cards.complete.price}
          </Button>
          <a href={publicPagePath('pricing', language)}>{pricingPageCopy[language].link}</a>
        </div>
      </section>
      <BuyerFaq language={language} section="ai" />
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
