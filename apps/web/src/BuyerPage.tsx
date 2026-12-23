import './styles/buyer-pages.css';
import type { ReactNode } from 'react';
import { PublicDocumentFooter } from './PublicDocumentFooter';
import { MenuBar } from './components';
import { ExpressBasicDialog } from './ExpressBasicDialog';
import { copy, type Language } from './i18n';
import type { PlanActions } from './plan-actions';

export interface BuyerPageProps {
  language: Language;
  signedIn: boolean;
  onLanguageChange: (language: Language) => void;
  planActions: PlanActions;
}

export function BuyerPage({
  active,
  title,
  children,
  language,
  signedIn,
  onLanguageChange,
}: BuyerPageProps & {
  active: 'pricing' | 'geo-audit' | 'about';
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="app-shell legal-shell">
      <MenuBar
        variant="public"
        active={active}
        language={language}
        signedIn={signedIn}
        onLanguageChange={onLanguageChange}
      />
      <main className="legal-main buyer-page">
        <header className="legal-header">
          <h1>{title}</h1>
        </header>
        {children}
        <PublicDocumentFooter language={language} labels={copy[language].checks} />
      </main>
    </div>
  );
}

export function BuyerFaq({ language, section }: { language: Language; section: 'ai' | 'buying' }) {
  const faq = copy[language].faq.sections.find((item) => item.id === section);
  return (
    <section className="legal-section">
      <h2>{copy[language].nav.faq}</h2>
      {faq?.entries.map((entry) => (
        <details key={entry.question}>
          <summary>{entry.question}</summary>
          {entry.answer.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </details>
      ))}
    </section>
  );
}

export function BuyerBasicDialog({
  language,
  actions,
  close,
}: {
  language: Language;
  actions: PlanActions;
  close: () => void;
}) {
  return (
    <ExpressBasicDialog
      language={language}
      onClose={close}
      onAccount={(account) => actions.onGuestAccount?.(account)}
      onSignIn={(site) => {
        close();
        actions.onSignInForPlan?.(site, 'Basic');
      }}
      onCreateAccount={() => {
        close();
        actions.onChoosePlan('Basic');
      }}
    />
  );
}
