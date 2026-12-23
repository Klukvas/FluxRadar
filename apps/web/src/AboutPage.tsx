import { aboutCopy } from './about-copy';
import { BuyerPage, type BuyerPageProps } from './BuyerPage';
import { copy, fillCopy } from './i18n';
import { SupportLink } from './legal/SharedLegal';
import { publicPagePath } from './public-page-routing';

export function AboutPage(props: BuyerPageProps) {
  const { language } = props;
  const t = aboutCopy[language];
  return (
    <BuyerPage {...props} title={t.title} active="about">
      <div className="legal-section">
        <p>{fillCopy(t.intro, { operator: t.operator })}</p>
        <dl className="about-registration">
          <dt>{t.taxpayer}</dt>
          <dd>3650600237</dd>
          <dt>{t.record}</dt>
          <dd>2010350000000049793</dd>
        </dl>
        <p>
          {t.support} <SupportLink />.
        </p>
        <a href={publicPagePath('terms', language)}>{copy[language].home.footer.termsLink}</a>
      </div>
    </BuyerPage>
  );
}
