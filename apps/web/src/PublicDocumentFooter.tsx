import { OperatorFooter } from './OperatorFooter';
import { BuyerPageLinks } from './BuyerPageLinks';
import { CreatedByFluxLab } from './components';
import { copy, type Language } from './i18n';
import { publicPagePath } from './public-page-routing';

export function PublicDocumentFooter({
  language,
  labels: t,
}: {
  language: Language;
  labels: Pick<
    typeof copy.en.checks,
    'footerBrand' | 'footerHome' | 'footerPrivacy' | 'footerTerms'
  >;
}) {
  return (
    <footer className="legal-footer">
      <span>{t.footerBrand}</span>
      <span>
        <BuyerPageLinks language={language} separator=" · " />
        <a href={publicPagePath('home', language)}>{t.footerHome}</a> ·{' '}
        <a href={publicPagePath('privacy', language)}>{t.footerPrivacy}</a> ·{' '}
        <a href={publicPagePath('terms', language)}>{t.footerTerms}</a> ·{' '}
        <a href={publicPagePath('cookies', language)}>{copy[language].legal.cookies.title}</a> ·{' '}
        <a href={publicPagePath('faq', language)} title={copy[language].nav.descriptions.faq}>
          {copy[language].nav.faq}
        </a>{' '}
        · <a href="/blog">{copy[language].home.footer.fieldNotes}</a>
      </span>
      <OperatorFooter language={language} />
      <CreatedByFluxLab language={language} />
    </footer>
  );
}
