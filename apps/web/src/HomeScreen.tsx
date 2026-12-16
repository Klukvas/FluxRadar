import { useEffect, useRef, useState } from 'react';

import { BuyerPageLinks } from './BuyerPageLinks';
import { Button, CreatedByFluxLab, MenuBar } from './components';
import type { Account } from './api';
import { FreeCheckLinkForm } from './FreeCheckLinkForm';
import { AuthScreen } from './AuthScreen';
import { publicPagePath } from './public-page-routing';
import { ExampleReport } from './ExampleReport';
import { ExpressBasicDialog } from './ExpressBasicDialog';
import { trackFreeCheckRequested } from './funnel-analytics';
import { HomeHero } from './HomeHero';
import { copy, type Language } from './i18n';
import { PricingCards, PricingExplainer, type ChosenPlan } from './Pricing';
import './styles/home-plain-language.css';
import { siteChromeCopy } from './site-chrome-copy';
import { useFormDialog } from './use-form-dialog';

/**
 * The public landing page: the hero, the example report, the pricing block
 * and the sign-in dialog that opens over them.
 *
 * It renders from its props alone and owns no application state, which is why
 * it is a file of its own rather than another 350 lines inside `App.tsx`.
 */
export function HomeScreen(props: {
  signedIn: boolean;
  accountEmail?: string;
  onStart: () => void;
  /** The hero form: the site the visitor typed, or null for an empty field. */
  onStartSite: (site: string | null) => void;
  onChoosePlan: (plan: ChosenPlan) => void;
  /** The site the visitor typed, named in the registration dialog. */
  pendingSite?: string | null;
  onLogin: () => void;
  onRegister: (site?: string | null) => void;
  onOpenWorkspace: () => void;
  /**
   * Opens the workspace screen a header tab names. The header enables all four
   * tabs for a signed-in reader, so each of them needs somewhere to go.
   */
  onOpenScreen?: (screen: string) => void;
  /** Section to reveal on entry when an old link pointed at a folded-in page. */
  scrollTo?: 'pricing' | null;
  language: Language;
  onLanguageChange: (language: Language) => void;
  authOpen: boolean;
  authAction: { readonly kind: 'verify' | 'reset'; readonly token: string } | null;
  authMode: 'login' | 'register' | 'free-check';
  authError: string | null;
  onAuthError: (value: string | null) => void;
  onAuthed: (account: Account) => Promise<void>;
  onCloseAuth: () => void;
  /**
   * A visitor's Basic card opens the Basic dialog instead of registration
   * (ExpressBasicDialog). Both are given only for a visitor: the account it
   * creates for them, and the sign-in dialog for an email that has one.
   */
  onGuestAccount?: (account: Account) => void;
  onSignInForPlan?: (site: string | null, plan: ChosenPlan) => void;
}) {
  const authDialogRef = useRef<HTMLDivElement>(null);
  // Whether the Basic dialog is open. Local to the page: it has no address and
  // does not outlive a reload, and once it has made an account it stays open
  // while the page turns into the signed-in one under it.
  const [expressBasicOpen, setExpressBasicOpen] = useState(false);
  const { onGuestAccount, onSignInForPlan } = props;
  const choosePlan = (plan: ChosenPlan): void => {
    if (plan === 'Basic' && !props.signedIn && onGuestAccount !== undefined) {
      setExpressBasicOpen(true);
      return;
    }
    props.onChoosePlan(plan);
  };
  const t = copy[props.language];
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'start' });
  const entrySection = props.scrollTo ?? null;
  // A visitor arriving from an old /plans link should land on the pricing block
  // and keep a clean URL, not stay on a path the app no longer serves.
  useEffect(() => {
    if (entrySection === null) return;
    if (window.location.pathname === '/plans')
      window.history.replaceState(null, '', publicPagePath('home', props.language));
    document.getElementById(entrySection)?.scrollIntoView({ block: 'start' });
  }, [entrySection]);
  useFormDialog(authDialogRef, props.authOpen, props.onCloseAuth);
  return (
    <div className="app-shell home-shell">
      <MenuBar
        active="home"
        onNavigate={(next) => (next === 'home' ? scrollTo('top') : props.onOpenScreen?.(next))}
        signedIn={props.signedIn}
        language={props.language}
        onLanguageChange={props.onLanguageChange}
      />
      <main className="home" id="top">
        <div className="home__account-bar">
          {props.signedIn ? (
            <div className="home__account-actions">
              <span className="home__account-email technical">{props.accountEmail}</span>
              <Button variant="primary" onClick={props.onOpenWorkspace}>
                {t.home.openWorkspace}
              </Button>
            </div>
          ) : (
            <div className="home__account-actions">
              <Button onClick={props.onLogin}>{t.home.signIn}</Button>
              <Button variant="primary" onClick={() => props.onRegister()}>
                {t.home.createAccount}
              </Button>
            </div>
          )}
        </div>
        <HomeHero
          language={props.language}
          onStartSite={(site) => {
            if (site !== null) trackFreeCheckRequested(props.signedIn);
            props.onStartSite(site);
          }}
          onSeePricing={() => scrollTo('pricing')}
        />

        <section className="home__section" id="capabilities" aria-labelledby="capabilities-title">
          <div className="home__section-head">
            <div className="home__eyebrow">{t.home.capabilities.eyebrow}</div>
            <h2 id="capabilities-title">{t.home.capabilities.title}</h2>
            <p>{t.home.capabilities.lead}</p>
          </div>
          <div className="home__capability-grid">
            <article className="home__capability home__capability--green">
              <span className="home__card-index">{t.home.capabilities.seo.index}</span>
              <h3>{t.home.capabilities.seo.title}</h3>
              <p>{t.home.capabilities.seo.body}</p>
              <span className="home__card-foot">{t.home.capabilities.seo.foot}</span>
            </article>
            <article className="home__capability home__capability--cyan">
              <span className="home__card-index">{t.home.capabilities.ai.index}</span>
              <h3>{t.home.capabilities.ai.title}</h3>
              <p>{t.home.capabilities.ai.body}</p>
              <span className="home__card-foot">{t.home.capabilities.ai.foot}</span>
            </article>
            <article className="home__capability home__capability--amber">
              <span className="home__card-index">{t.home.capabilities.integrity.index}</span>
              <h3>{t.home.capabilities.integrity.title}</h3>
              <p>{t.home.capabilities.integrity.body}</p>
              <span className="home__card-foot">{t.home.capabilities.integrity.foot}</span>
            </article>
          </div>
        </section>

        <ExampleReport language={props.language} />

        <section className="home__coverage-entry" aria-labelledby="coverage-entry-title">
          <div className="home__coverage-entry-inner">
            <div className="home__eyebrow">{t.home.coverageEntry.eyebrow}</div>
            <h2 id="coverage-entry-title">{t.home.coverageEntry.title}</h2>
            <ul className="home__coverage-list">
              {t.home.coverageEntry.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p>{t.home.coverageEntry.body}</p>
            <a className="home__coverage-link" href={publicPagePath('checks', props.language)}>
              {t.pricing.coverageLink}
            </a>
          </div>
        </section>

        <section className="home__workflow" aria-labelledby="workflow-title">
          <div className="home__workflow-copy">
            <div className="home__eyebrow">{t.home.workflow.eyebrow}</div>
            <h2 id="workflow-title">{t.home.workflow.title}</h2>
            <p>{t.home.workflow.lead}</p>
            <Button onClick={props.onStart}>{t.home.startPublicSite}</Button>
          </div>
          <div className="home__steps">
            <div className="home__step">
              <strong>01</strong>
              <div>
                <h3>{t.home.workflow.step1Title}</h3>
                <p>{t.home.workflow.step1Body}</p>
              </div>
            </div>
            <div className="home__step">
              <strong>02</strong>
              <div>
                <h3>{t.home.workflow.step2Title}</h3>
                <p>{t.home.workflow.step2Body}</p>
              </div>
            </div>
            <div className="home__step">
              <strong>03</strong>
              <div>
                <h3>{t.home.workflow.step3Title}</h3>
                <p>{t.home.workflow.step3Body}</p>
              </div>
            </div>
          </div>
        </section>

        <section className="home__pricing" id="pricing" aria-labelledby="pricing-title">
          <div className="home__section-head">
            <div className="home__eyebrow">{t.home.pricingEyebrow}</div>
            <h2 id="pricing-title">{t.home.pricingTitle}</h2>
            <p>{t.home.pricingLead}</p>
            <span className="home__pricing-note home__pricing-note--public">
              {t.pricing.publicOnly}
            </span>
          </div>
          {/* The comparison comes before the cards: "which one is right for
              you?" is the question a visitor arrives at the pricing block with,
              and three cards cannot answer it — they can only be chosen from
              once it is answered. */}
          <PricingExplainer
            language={props.language}
            onFreeCheck={props.signedIn ? undefined : () => props.onStartSite(null)}
          />
          <PricingCards language={props.language} onChoose={choosePlan} />
        </section>

        <section className="home__last-call" aria-labelledby="last-call-title">
          <div>
            <div className="home__eyebrow">{t.home.lastCall.eyebrow}</div>
            <h2 id="last-call-title">
              {t.home.lastCall.titleLine1}
              <br />
              <em>{t.home.lastCall.titleEm}</em>
            </h2>
          </div>
          <Button variant="primary" onClick={props.onStart}>
            {t.home.lastCall.cta} <span aria-hidden="true">→</span>
          </Button>
        </section>
        <footer className="home__footer">
          <span>{t.home.footer.brand}</span>
          <span className="home__footer-links">
            <BuyerPageLinks language={props.language} />
            <a href={publicPagePath('checks', props.language)}>{t.home.footer.coverageLink}</a>
            <a href={publicPagePath('exampleReport', props.language)}>
              {t.home.footer.exampleLink}
            </a>
            <a href={publicPagePath('faq', props.language)} title={t.nav.descriptions.faq}>
              {t.nav.faq}
            </a>
            <a href={publicPagePath('privacy', props.language)}>{t.home.footer.privacyLink}</a>
            <a href={publicPagePath('terms', props.language)}>{t.home.footer.termsLink}</a>
            <a href={publicPagePath('terms', props.language) + '#terms-paid'}>
              {t.home.footer.refundLink}
            </a>
            <a href={publicPagePath('cookies', props.language)}>{t.legal.cookies.title}</a>
            <a href={publicPagePath('checks', props.language) + '#methodology'}>
              {siteChromeCopy[props.language].howWeAudit}
            </a>
            <a href="/knowledge-base">{siteChromeCopy[props.language].knowledgeBase}</a>
            <a href="/blog">{t.home.footer.fieldNotes}</a>
          </span>
          <CreatedByFluxLab language={props.language} />
        </footer>
      </main>
      {props.authOpen ? (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) props.onCloseAuth();
          }}
        >
          <div
            ref={authDialogRef}
            className="auth-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-title"
          >
            {props.authMode === 'free-check' ? (
              <FreeCheckLinkForm
                site={props.pendingSite ?? null}
                language={props.language}
                error={props.authError}
                onBasic={() => {
                  props.onCloseAuth();
                  choosePlan('Basic');
                }}
                onRegister={props.signedIn ? undefined : props.onRegister}
                onClose={props.onCloseAuth}
              />
            ) : (
              <AuthScreen
                language={props.language}
                onAuthed={props.onAuthed}
                error={props.authError}
                onError={props.onAuthError}
                onBack={props.onCloseAuth}
                initialMode={props.authMode}
                emailAction={props.authAction}
                pendingSite={props.pendingSite ? new URL(props.pendingSite).hostname : null}
              />
            )}
          </div>
        </div>
      ) : null}
      {/* Not tied to `onGuestAccount`: the account the dialog makes turns this
          into the signed-in page, which has none, and the dialog must stay. */}
      {expressBasicOpen ? (
        <ExpressBasicDialog
          language={props.language}
          onClose={() => setExpressBasicOpen(false)}
          onAccount={(account) => onGuestAccount?.(account)}
          onSignIn={(site) => {
            setExpressBasicOpen(false);
            onSignInForPlan?.(site, 'Basic');
          }}
          onCreateAccount={() => {
            setExpressBasicOpen(false);
            props.onChoosePlan('Basic');
          }}
        />
      ) : null}
    </div>
  );
}
