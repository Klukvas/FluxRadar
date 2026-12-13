import type { PublicDocumentScreen } from './app-routes';
import { PricingPage } from './PricingPage';
import { GeoAuditPage } from './GeoAuditPage';
import type { PlanActions } from './plan-actions';
import { BotScreen } from './Bot';
import { AuditCoverageScreen } from './Checks';
import { ExampleReportScreen } from './ExampleReportPage';
import { FaqScreen } from './Faq';
import type { Language } from './i18n';
import { LegalDocumentScreen } from './LegalDocuments';

/** Public documents render while the session is loading. */
export function PublicDocument({
  planActions,
  screen,
  language,
  onLanguageChange,
  signedIn,
}: {
  readonly planActions: PlanActions;
  readonly screen: PublicDocumentScreen;
  readonly language: Language;
  readonly onLanguageChange: (language: Language) => void;
  readonly signedIn: boolean;
}) {
  if (screen === 'pricing' || screen === 'geo-audit') {
    const Page = screen === 'pricing' ? PricingPage : GeoAuditPage;
    return (
      <Page
        language={language}
        signedIn={signedIn}
        onLanguageChange={onLanguageChange}
        planActions={planActions}
      />
    );
  }
  if (screen === 'privacy' || screen === 'terms' || screen === 'cookies') {
    return (
      <LegalDocumentScreen
        kind={screen}
        language={language}
        onLanguageChange={onLanguageChange}
        signedIn={signedIn}
      />
    );
  }
  if (screen === 'checks') {
    return (
      <AuditCoverageScreen
        language={language}
        onLanguageChange={onLanguageChange}
        signedIn={signedIn}
      />
    );
  }
  if (screen === 'faq') {
    return (
      <FaqScreen language={language} onLanguageChange={onLanguageChange} signedIn={signedIn} />
    );
  }
  if (screen === 'example-report') {
    return (
      <ExampleReportScreen
        language={language}
        onLanguageChange={onLanguageChange}
        signedIn={signedIn}
      />
    );
  }
  return <BotScreen language={language} onLanguageChange={onLanguageChange} signedIn={signedIn} />;
}
