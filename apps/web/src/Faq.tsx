import { useEffect } from 'react';

import { OperatorFooter } from './OperatorFooter';
import { BuyerPageLinks } from './BuyerPageLinks';
import { publicPagePath } from './public-page-routing';
import { MenuBar, CreatedByFluxLab } from './components';
import { copy, type Language } from './i18n';
import { faqAnswer } from './faq-subscription';
import { applyMonitoringFaqStructuredData } from './seo';
import { siteChromeCopy } from './site-chrome-copy';
import { useMonitoringOffers } from './use-monitoring-offers';

// Public FAQ page (/faq). It reuses the document shell of the other public
// pages, so the reading layout, the sticky index and the responsive rules stay
// identical across /checks, /privacy, /terms and this page.
//
// The header is the shared `MenuBar` in its public variant: the same row of
// destinations the home page, /checks and the legal documents show. FAQ and
// the blog are footer links; this page's footer marks FAQ as the open page.
// The public variant is what links out with
// plain `href`s instead of an SPA callback this page does not have — it is not a
// shorter menu. Its workspace tabs follow the reader's session, as they do on
// every page the app renders and in the static blog header.

/**
 * The shell writes the one-time structured data in an effect of its own, which React runs
 * after this one, so the monitoring answers are written in a microtask.
 */
function useMonitoringStructuredData(language: Language, isSelling: boolean): void {
  useEffect(() => {
    if (!isSelling) return undefined;
    let isCurrent = true;
    queueMicrotask(() => {
      if (isCurrent) applyMonitoringFaqStructuredData(language);
    });
    return () => {
      isCurrent = false;
    };
  }, [language, isSelling]);
}

export function FaqScreen(props: {
  language: Language;
  onLanguageChange: (language: Language) => void;
  /** Whether the reader has a session; false until the app knows. See `MenuBar`. */
  signedIn?: boolean;
}) {
  const t = copy[props.language].faq;
  // Null on the server and on the first client render, so both draw the one-time answers.
  const sellsMonitoring = useMonitoringOffers() !== null;
  useMonitoringStructuredData(props.language, sellsMonitoring);

  return (
    <div className="app-shell legal-shell">
      <MenuBar
        variant="public"
        active="faq"
        signedIn={props.signedIn}
        language={props.language}
        onLanguageChange={props.onLanguageChange}
      />
      <main className="legal-main" aria-labelledby="faq-title">
        <header className="legal-header">
          <div>
            <div className="legal-kicker">
              <span className="legal-kicker__mark">?</span>
              {t.kicker}
            </div>
            <div className="legal-meta">
              {t.meta.map((item) => (
                <span key={item}>{item}</span>
              ))}
            </div>
            <h1 id="faq-title">{t.title}</h1>
            <p className="legal-lede">{t.lede}</p>
          </div>
          <a className="legal-back" href={publicPagePath('home', props.language)}>
            {t.back}
          </a>
        </header>

        <div className="legal-layout">
          <nav className="legal-index" aria-label={t.contents}>
            <span className="legal-index__label">{t.contents}</span>
            {t.sections.map((section) => (
              <a key={section.id} href={`#faq-${section.id}`}>
                {section.nav}
              </a>
            ))}
          </nav>

          <article className="legal-document" aria-label={t.title}>
            <div className="legal-document__notice">
              <span>
                <strong>{t.noticeLabel}</strong> · {t.notice}
              </span>
              <span>{t.noticeTag}</span>
            </div>

            {t.sections.map((section) => (
              <section key={section.id} id={`faq-${section.id}`} className="legal-section">
                <span className="legal-section__label">{section.label}</span>
                <h2>{section.title}</h2>
                {section.entries.map((entry) => (
                  <div className="faq-entry" key={entry.question}>
                    <h3>{entry.question}</h3>
                    {faqAnswer(entry, props.language, sellsMonitoring).map((paragraph) => (
                      <p key={paragraph}>{paragraph}</p>
                    ))}
                  </div>
                ))}
              </section>
            ))}

            <section className="legal-section">
              <p>
                {t.contact} <a href={`mailto:${t.contactEmail}`}>{t.contactEmail}</a>
              </p>
            </section>
          </article>
        </div>

        <footer className="legal-footer">
          <span>{t.footerBrand}</span>
          <span>
            <BuyerPageLinks language={props.language} separator=" · " />
            <a href="/knowledge-base">
              {siteChromeCopy[props.language].knowledgeBaseReport}
            </a> ·{' '}
            <a href={publicPagePath('checks', props.language) + '#methodology'}>
              {siteChromeCopy[props.language].methodology}
            </a>{' '}
            · <a href={publicPagePath('home', props.language)}>{t.footerHome}</a> ·{' '}
            <a href={publicPagePath('checks', props.language)}>{t.footerCoverage}</a> ·{' '}
            <a href={publicPagePath('privacy', props.language)}>{t.footerPrivacy}</a> ·{' '}
            <a href={publicPagePath('terms', props.language)}>{t.footerTerms}</a> ·{' '}
            <a
              href={publicPagePath('faq', props.language)}
              aria-current="page"
              title={copy[props.language].nav.descriptions.faq}
            >
              {copy[props.language].nav.faq}
            </a>{' '}
            · <a href="/blog">{copy[props.language].home.footer.fieldNotes}</a>
          </span>
          <OperatorFooter language={props.language} />
          <CreatedByFluxLab language={props.language} />
        </footer>
      </main>
    </div>
  );
}
