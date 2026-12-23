import { BuyerBasicDialog, BuyerFaq, BuyerPage, type BuyerPageProps } from './BuyerPage';
import { HeroSiteForm } from './HeroSiteForm';
import { Button } from './components';
import { geoAuditCopy } from './geo-audit-copy';
import { copy } from './i18n';
import { usePublicNavigation } from './plan-actions';
import { pricingPageCopy } from './pricing-page-copy';
import { publicPagePath } from './public-page-routing';

export function GeoAuditPage(props: BuyerPageProps) {
  const { language, planActions } = props;
  const { pendingPlan, guard, onChoosePlan, authDialog, dialogOpen, openBasic, closeBasic } =
    usePublicNavigation(props.signedIn, planActions);
  const opening = copy[language].home.openingWorkspace;
  const t = geoAuditCopy[language];
  const hero = copy[language].home.hero;
  const pricing = copy[language].pricing;
  function chooseBasic() {
    if (planActions.onGuestAccount) openBasic();
    else onChoosePlan('Basic');
  }
  return (
    <BuyerPage {...props} title={t.title} active="geo-audit">
      <div className="geo-audit__form">
        <p className="legal-lede">{t.intro}</p>
        <HeroSiteForm
          language={language}
          signedIn={props.signedIn}
          navigation={guard}
          label={hero.formLabel}
          placeholder={hero.formPlaceholder}
          submitLabel={hero.submit}
          note={props.signedIn ? hero.scope : hero.scope + ' ' + hero.linkNote}
          onStart={(site) => planActions.onStartSite?.(site)}
        />
        {guard.disabled && !pendingPlan && (
          <p className="home__site-hint" role="status">
            {opening}
          </p>
        )}
      </div>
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
          <Button variant="primary" disabled={guard.disabled} onClick={chooseBasic}>
            {pricing.chooseBasic} · {pricing.cards.basic.price}
          </Button>
          <Button disabled={guard.disabled} onClick={() => onChoosePlan('Complete')}>
            {pricing.chooseComplete} · {pricing.cards.complete.price}
          </Button>
          <a href={publicPagePath('pricing', language)}>{pricingPageCopy[language].link}</a>
        </div>
        {pendingPlan && <p role="status">{opening}</p>}
      </section>
      <BuyerFaq language={language} section="ai" />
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
