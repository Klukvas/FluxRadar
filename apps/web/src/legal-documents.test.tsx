import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { cookieCopy } from './cookie-copy';
import { LegalDocumentScreen } from './LegalDocuments';
import { copy, type Language } from './i18n';
import { PLAUSIBLE_GOALS } from './plausible';

/**
 * Every interface language the documents are published in.
 *
 * Russian joined as a faithful translation: the Ukrainian text is still the
 * controlling one, and each disclosure below has to survive the translation,
 * because a consent notice that lost a sentence in one language has lost it.
 */
const LOCALES: readonly Language[] = ['en', 'uk', 'ru'];

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  window.localStorage.clear();
});

describe('public legal documents', () => {
  it('publishes the identified Ukrainian operator and makes Ukrainian controlling', () => {
    render(<LegalDocumentScreen kind="terms" language="uk" onLanguageChange={() => {}} />);

    const terms = screen.getByRole('article');
    expect(terms).toHaveAttribute('lang', 'uk');
    expect(terms).toHaveTextContent(/ФОП Павленко Андрій Володимирович/);
    expect(terms).toHaveTextContent(/РНОКПП: 3650600237/);
    expect(terms).toHaveTextContent(/2010350000000049793/);
    expect(terms).toHaveTextContent(/Не зареєстрований платником ПДВ/);
    expect(terms).toHaveTextContent(/Володимира Великого, буд\. 8, кв\. 64/);
    expect(terms).toHaveTextContent(/\+380 93 360 20 73/);
    expect(terms).toHaveTextContent(
      /Creem \(Armitage Labs OÜ, Таллінн, Естонія\) є окремим merchant of record/,
    );
    expect(document.body).not.toHaveTextContent(/FastSpring/i);
    expect(terms).toHaveTextContent(/Чинна з 26 жовтня 2026 року/);
    expect(screen.getByText(/юридично пріоритетна українська версія/i)).toBeInTheDocument();
  });

  it('marks English as informational and carries the same operator identity', () => {
    render(<LegalDocumentScreen kind="privacy" language="en" onLanguageChange={() => {}} />);

    const policy = screen.getByRole('article');
    expect(policy).toHaveAttribute('lang', 'en');
    expect(policy).toHaveTextContent(/Pavlenko Andrii Volodymyrovich/);
    expect(policy).toHaveTextContent(/Ukrainian individual entrepreneur trading as FluxLab/);
    expect(policy).toHaveTextContent(/Ukrainian taxpayer number: 3650600237/);
    expect(screen.getByText(/informational translation/i)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'support@fluxradar.net' }).length).toBeGreaterThan(
      0,
    );
  });

  it('carries the same operator identity in Russian and still says Ukrainian binds', () => {
    render(<LegalDocumentScreen kind="terms" language="ru" onLanguageChange={() => {}} />);

    const terms = screen.getByRole('article');
    expect(terms).toHaveAttribute('lang', 'ru');
    expect(terms).toHaveTextContent(/ФЛП Павленко Андрей Владимирович/);
    expect(terms).toHaveTextContent(/РНУКПН: 3650600237/);
    expect(terms).toHaveTextContent(/2010350000000049793/);
    expect(terms).toHaveTextContent(/Не зарегистрирован плательщиком НДС/);
    expect(terms).toHaveTextContent(/Владимира Великого, д\. 8, кв\. 64/);
    expect(terms).toHaveTextContent(/\+380 93 360 20 73/);
    expect(terms).toHaveTextContent(
      /Creem \(Armitage Labs OÜ, Таллинн, Эстония\) является отдельным merchant of record/,
    );
    expect(terms).toHaveTextContent(/Действует с 26 октября 2026 года/);
    // The translation never claims to be the controlling text.
    expect(screen.getByText(/Украинская версия имеет юридический приоритет/i)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/FastSpring/i);
  });

  // The same mandatory remedies, in the same order, in the Russian text: a
  // translation that dropped one would be a different contract.
  it('keeps the mandatory consumer remedies in the Russian terms', () => {
    render(<LegalDocumentScreen kind="terms" language="ru" onLanguageChange={() => {}} />);

    const terms = screen.getByRole('article');
    expect(terms).toHaveTextContent(/любой общедоступный сайт/i);
    expect(terms).toHaveTextContent(/выключаете соблюдение[\s\S]*законные полномочия/i);
    expect(terms).toHaveTextContent(/разовые аудиты без подписки и автоматического продления/i);
    expect(terms).toHaveTextContent(/в течение 24 часов/i);
    expect(terms).toHaveTextContent(/непредоставления[\s\S]*существенного технического дефекта/i);
    expect(terms).toHaveTextContent(/обязательного права потребителя[\s\S]*возврат средств/i);
    expect(terms).toHaveTextContent(/ограничивается суммой, уплаченной за конкретный аудит/i);
    expect(terms).toHaveTextContent(/правом Украины/i);
  });

  it('states the purchase, public-site and report rules without removing mandatory remedies', () => {
    render(<LegalDocumentScreen kind="terms" language="en" onLanguageChange={() => {}} />);

    const terms = screen.getByRole('article');
    expect(terms).toHaveTextContent(/any publicly accessible site/i);
    expect(terms).toHaveTextContent(/disable compliance with robots\.txt.*lawful authority/is);
    expect(terms).toHaveTextContent(/one-time audits.*no subscription or automatic renewal/is);
    expect(terms).toHaveTextContent(/within 24 hours/i);
    expect(terms).toHaveTextContent(/non-delivery.*verified material technical defect/is);
    expect(terms).toHaveTextContent(/mandatory consumer.*withdrawal.*refund/is);
    expect(terms).toHaveTextContent(/private and account-scoped.*download, share and publish/is);
    expect(terms).toHaveTextContent(/limited to the amount paid for the specific affected audit/i);
    expect(terms).toHaveTextContent(/Ukrainian law/i);
    expect(terms).toHaveTextContent(
      /Creem \(Armitage Labs OÜ, Tallinn, Estonia\) is a separate merchant of record/,
    );
    expect(terms).toHaveTextContent(/support@creem\.io/);
    expect(screen.getByRole('link', { name: 'Creem buyer terms' })).toHaveAttribute(
      'href',
      'https://creem.io/buyer-terms',
    );
    expect(document.body).not.toHaveTextContent(/FastSpring/i);
    expect(terms).toHaveTextContent(/Effective 26 October 2026/);
    expect(terms).not.toHaveTextContent(/all sales are final|no refunds/i);
  });

  it('accurately discloses AI, Google, providers and retention', () => {
    render(<LegalDocumentScreen kind="privacy" language="en" onLanguageChange={() => {}} />);

    const policy = screen.getByRole('article');
    expect(policy).toHaveTextContent(
      /Basic includes AI SEO \/ GEO, and Complete includes AI SEO \/ GEO and UX\/Conversion/is,
    );
    // The retired Website Audit package is not described as a current plan.
    expect(policy).not.toHaveTextContent(/Website Audit/);
    // Only the discovery questions search; a direct question naming the brand
    // is asked closed-book, so the policy may not claim search for both.
    expect(policy).toHaveTextContent(
      /visibility questions go to Anthropic and OpenAI.*discovery questions.*web search enabled.*closed-book/is,
    );
    expect(policy).not.toHaveTextContent(/both answering with their own web search/i);
    expect(policy).toHaveTextContent(
      /OpenAI is an active AI provider for the visibility questions/i,
    );
    // Naming the opt-in recipients is what makes the choice on the new-scan
    // screen honest; a policy that omitted them would be the dishonest half.
    expect(policy).toHaveTextContent(
      /Google \(Gemini\) and Perplexity are opt-in recipients.*receive nothing unless you select them/is,
    );
    expect(policy).toHaveTextContent(
      /AI Action Plan \(Basic and Complete\) sends Anthropic the report’s rule metadata only/i,
    );
    expect(policy).toHaveTextContent(
      /never sends evidence excerpts, screenshots, or anything from the Analytics section/i,
    );
    // The Query Ideas generator that sent Search Console queries to the AI
    // provider was removed; a policy still describing it would disclose a
    // transfer of Google user data the product no longer makes.
    expect(policy).not.toHaveTextContent(/Query Ideas/i);
    expect(policy).toHaveTextContent(
      /Search Console and Analytics data.*not sent to an AI provider/is,
    );
    expect(policy).toHaveTextContent(/Google OAuth tokens are never sent to an AI provider/i);
    expect(policy).toHaveTextContent(/Disconnecting Google deletes the stored tokens/i);
    expect(policy).toHaveTextContent(/Effective 29 December 2026/);
    // The merchant of record is Creem, and the policy says what FluxRadar sends
    // it before the buyer ever sees Creem's page — the account email, product
    // and checkout reference — as well as what comes back by webhook.
    expect(policy).toHaveTextContent(
      /Creem \(Armitage Labs OÜ, Rotermanni 14, Tallinn 10111, Estonia\) is the merchant of record and checkout provider/,
    );
    expect(policy).toHaveTextContent(
      /FluxRadar sends Creem your account email.*the product you chose and our checkout reference/is,
    );
    expect(screen.getByRole('link', { name: 'Creem Privacy Notice' })).toHaveAttribute(
      'href',
      'https://creem.io/privacy',
    );
    expect(policy).toHaveTextContent(
      /Purchases:.*Creem checkout, order and customer identifiers.*discount.*Card entry happens on the Creem checkout page/is,
    );
    expect(document.body).not.toHaveTextContent(/FastSpring/i);
    expect(policy).toHaveTextContent(/PageSpeed Insights and CrUX.*public URL or origin/is);
    expect(policy).toHaveTextContent(
      /Free and Basic reports.*30 days.*Complete reports.*365 days/is,
    );
    expect(policy).toHaveTextContent(/account-deletion request.*within 30 days/is);
    // Site analytics is disclosed as consent-based, with the settings the
    // property actually has (Signals, ads and remarketing off, 2-month retention).
    expect(policy).toHaveTextContent(/Site analytics, only if you allow it/i);
    expect(policy).toHaveTextContent(/without query strings or check identifiers/i);
    expect(policy).toHaveTextContent(/Google \(Google Analytics 4\).*as our processor/is);
    expect(policy).toHaveTextContent(/does not start before you allow it/i);
    expect(policy).toHaveTextContent(
      /Google Signals, ads personalization and remarketing are disabled.*2 months/is,
    );
    expect(policy).toHaveTextContent(/loads no Google Ads tag and no other advertising tracker/i);
    expect(policy).not.toHaveTextContent(/uses no advertising trackers/i);
    expect(policy).not.toHaveTextContent(/does not currently load Google Analytics 4/i);
    expect(
      screen.getByRole('link', { name: /Google API Services User Data Policy/i }),
    ).toHaveAttribute('href', 'https://developers.google.com/terms/api-services-user-data-policy');
  });

  // Who judges an answer is a recipient fact, not a wording detail: the judge
  // is always Anthropic, so an answer produced by OpenAI, Gemini or Perplexity
  // leaves that provider and reaches Anthropic together with this audit's
  // evidence. A policy saying "the same provider" would hide that transfer.
  // The Free check may ask one AI question. Its box is ticked by default and
  // unticking it sends nothing; the answer can also be added later from the
  // report by a button. The policy says so in every language, names Anthropic
  // as the only recipient, and never again claims the Free check sends nothing
  // at all.
  it.each<[Language, RegExp, RegExp]>([
    [
      'en',
      /Free homepage check asks Anthropic one closed-book question.*ticked by default\. If you untick it, the Free check sends nothing to an AI provider\..*add that answer later from the finished report, with a button.*reads your homepage again to check the answer.*No other AI provider receives anything from a Free check/is,
      /Effective 29 December 2026/,
    ],
    [
      'uk',
      /Безкоштовна перевірка головної сторінки ставить Anthropic одне питання.*поставлено за замовчуванням\. Якщо ви її знімете, безкоштовна перевірка нічого не надсилає AI‑провайдеру\..*додати й пізніше з готового звіту окремою кнопкою.*ще раз читає вашу головну сторінку.*Жоден інший AI‑провайдер нічого не отримує від безкоштовної перевірки/is,
      /Чинна з 29 грудня 2026 року/,
    ],
    [
      'ru',
      /Проверка главной страницы по тарифу Free задаёт Anthropic один вопрос.*стоит по умолчанию\. Если вы её снимете, проверка Free ничего не отправляет ИИ‑провайдеру\..*добавить и позже из готового отчёта отдельной кнопкой.*ещё раз читает вашу главную страницу.*Ни один другой ИИ‑провайдер ничего не получает от проверки Free/is,
      /29 декабря 2026 года/,
    ],
  ])('discloses the Free check’s optional AI question (%s)', (language, disclosure, effective) => {
    render(<LegalDocumentScreen kind="privacy" language={language} onLanguageChange={() => {}} />);
    const policy = screen.getByRole('article');
    expect(policy).toHaveTextContent(disclosure);
    expect(policy).toHaveTextContent(effective);
    expect(policy).not.toHaveTextContent(
      /free[^.]{0,80}never sends|ніколи не надсилає дані|никогда не отправляет данные/i,
    );
  });

  // The new-scan box no longer repeats this paragraph. The terms keep it, one
  // click from the checkbox, in the same language as the form.
  it.each<[Language, RegExp]>([
    [
      'en',
      /The box for one AI question starts ticked.*Anthropic \(Claude\).*Untick the box and nothing is sent to any AI service/is,
    ],
    [
      'uk',
      /Галочка одного питання ШІ стоїть одразу.*Anthropic \(Claude\).*Зніміть галочку — і жоден ШІ-сервіс нічого не отримає/is,
    ],
    [
      'ru',
      /Галочка одного вопроса ИИ стоит сразу.*Anthropic \(Claude\).*Снимите галочку, и ни один ИИ-сервис ничего не получит/is,
    ],
  ])('keeps the Free check AI explanation in the terms (%s)', (language, disclosure) => {
    render(<LegalDocumentScreen kind="terms" language={language} onLanguageChange={() => {}} />);
    expect(screen.getByRole('article').querySelector('#terms-free-ai')).toHaveTextContent(
      disclosure,
    );
  });

  it.each(['en', 'uk', 'ru'] as const)(
    'keeps the paid AI notices in the terms (%s)',
    (language) => {
      render(<LegalDocumentScreen kind="terms" language={language} onLanguageChange={() => {}} />);
      const article = screen.getByRole('article');
      const t = copy[language].newScan;
      expect(article.querySelector('#terms-paid-ai')).toHaveTextContent(t.aiConsentBody);
      expect(article.querySelector('#terms-action-plan')).toHaveTextContent(t.actionPlanInfoBody);
    },
  );

  it('names Anthropic as the sole judge of every provider’s answer, in both languages', () => {
    render(<LegalDocumentScreen kind="privacy" language="en" onLanguageChange={() => {}} />);

    const policy = screen.getByRole('article');
    expect(policy).toHaveTextContent(
      /each answer received.*whichever provider produced it.*further request to Anthropic/is,
    );
    expect(policy).toHaveTextContent(
      /from OpenAI, Gemini or Perplexity is therefore transferred to Anthropic/i,
    );
    expect(policy).toHaveTextContent(
      /Anthropic.*judges every visibility answer.*other providers produced/is,
    );
    expect(policy).not.toHaveTextContent(/further request to the same provider/i);
    // v6: tone is a purpose of that same request, named where the request is.
    expect(policy).toHaveTextContent(
      /core-ai-processing-notice-v6.*same request also judges the tone.*no data and no recipient/is,
    );
    // A v5 audit does make the evaluator request — only without the tone.
    expect(policy).toHaveTextContent(
      'An audit bought under a notice earlier than v5 does not make that request; one bought under v5 makes it without the tone judgement.',
    );

    cleanup();
    render(<LegalDocumentScreen kind="privacy" language="uk" onLanguageChange={() => {}} />);

    const controlling = screen.getByRole('article');
    expect(controlling).toHaveTextContent(/єдиним оцінювачем завжди є Anthropic/i);
    expect(controlling).toHaveTextContent(
      /відповідь OpenAI, Gemini чи Perplexity.*передається до Anthropic/is,
    );
    expect(controlling).toHaveTextContent(
      /discovery questions.*вебпошуком.*«із закритою книгою»/is,
    );
    expect(controlling).not.toHaveTextContent(/до того самого провайдера/i);
    expect(controlling).toHaveTextContent(
      /core-ai-processing-notice-v6.*оцінює, яким тоном відповідь описує ваш бізнес/is,
    );
    expect(controlling).toHaveTextContent(
      'Перевірка, куплена за повідомленням до v5, цього запиту не робить; куплена за v5 робить його без оцінки тону.',
    );
  });

  // Google's OAuth verification rejects a policy that does not say how Google
  // user data is secured, so each protection it relies on stays pinned here.
  it('states how Google user data is protected, in both languages', () => {
    render(<LegalDocumentScreen kind="privacy" language="en" onLanguageChange={() => {}} />);

    const policy = screen.getByRole('article');
    expect(screen.getByRole('heading', { name: 'How we protect Google user data' })).toBeVisible();
    expect(policy).toHaveTextContent(/served only over HTTPS with HSTS/i);
    expect(policy).toHaveTextContent(/refresh tokens are encrypted at rest with AES-256-GCM/i);
    expect(policy).toHaveTextContent(/Tokens are never sent to your browser/i);
    expect(policy).toHaveTextContent(/cannot change or delete anything in your Google account/i);
    expect(policy).toHaveTextContent(/does not read data about individual visitors/i);
    expect(policy).toHaveTextContent(/available only to the account that connected Google/i);
    expect(policy).toHaveTextContent(/database backups are encrypted with AES-256-GCM/i);
    expect(screen.getByRole('link', { name: 'Google Account connections' })).toHaveAttribute(
      'href',
      'https://myaccount.google.com/connections',
    );
    expect(screen.getByRole('navigation', { name: 'Document sections' })).toHaveTextContent(
      'Protecting Google data',
    );

    cleanup();
    render(<LegalDocumentScreen kind="privacy" language="uk" onLanguageChange={() => {}} />);

    expect(
      screen.getByRole('heading', { name: 'Як ми захищаємо дані користувача Google' }),
    ).toBeVisible();
    expect(screen.getByRole('article')).toHaveTextContent(/AES‑256‑GCM/);
  });

  it('provides a standalone, accurate cookie and storage inventory', () => {
    render(<LegalDocumentScreen kind="cookies" language="en" onLanguageChange={() => {}} />);

    const policy = screen.getByRole('article');
    expect(policy).toHaveAttribute('lang', 'en');
    expect(policy).toHaveTextContent(/fluxradar_session/);
    // The sign-in form no longer asks to be remembered for 7 days, so the row
    // states the one lifetime it has: the browser session, with the server's
    // own 7-day ceiling behind it.
    expect(policy).toHaveTextContent(/browser session closes.*no later than\s+7 days/is);
    expect(policy).not.toHaveTextContent(/“Remember me”/);
    expect(policy).toHaveTextContent(/fluxradar\.pendingCheckout/);
    expect(policy).toHaveTextContent(/fluxradar\.cookieConsent.*180 days/is);
    expect(policy).toHaveTextContent(/fluxradar\.language/);
    expect(policy).toHaveTextContent(/fluxradar\.verifyBannerHidden.*tab or session closes/is);
    expect(policy).toHaveTextContent(/Google Analytics 4 does not load until you allow analytics/i);
    // Both cookies gtag sets, the second named after the stream it reports to.
    expect(policy).toHaveTextContent(
      /_ga.*random identifier.*Up to 180 days from your last visit/is,
    );
    expect(policy).toHaveTextContent(/_ga_0N0B548CGE/);
    expect(policy).toHaveTextContent(
      /Google Signals, ads personalization and remarketing are disabled.*2 months/is,
    );
    expect(policy).toHaveTextContent(/Creem is the separate merchant of record/i);
    expect(policy).toHaveTextContent(/loads no script and sets no cookies on FluxRadar/i);
    expect(policy).toHaveTextContent(
      /redirects you there only when you intentionally begin a paid purchase/i,
    );
    expect(screen.getByRole('link', { name: 'privacy notice' })).toHaveAttribute(
      'href',
      'https://creem.io/privacy',
    );
    expect(document.body).not.toHaveTextContent(/FastSpring/i);
    expect(policy).toHaveTextContent(/Effective 29 December 2026/);
    const sections = screen.getByRole('navigation', { name: 'Document sections' });
    expect(sections).toHaveTextContent('Storage inventory');
    expect(sections).toHaveTextContent('Google Analytics');
    expect(sections).toHaveTextContent('Creem checkout');
    // Once every cookie is allowed the floating launcher is hidden, so the
    // policy page itself has to offer the way to withdraw.
    expect(screen.getByRole('button', { name: 'Cookie settings' })).toBeInTheDocument();
  });

  it('offers the cookie settings control on the Ukrainian cookie policy too', () => {
    render(<LegalDocumentScreen kind="cookies" language="uk" onLanguageChange={() => {}} />);

    expect(screen.getByRole('button', { name: 'Налаштування cookies' })).toBeInTheDocument();
  });

  it.each([
    ['en', 'Accept all', 'Only necessary', 'Customize', 'Save choice'],
    ['uk', 'Прийняти все', 'Лише необхідне', 'Налаштувати', 'Зберегти вибір'],
  ] as const)('describes the current cookie controls in %s', (language, ...controls) => {
    render(<LegalDocumentScreen kind="cookies" language={language} onLanguageChange={() => {}} />);
    const policy = screen.getByRole('article');
    for (const control of controls) expect(policy).toHaveTextContent(control);
    expect(policy).not.toHaveTextContent(/All optional storage|Усе необов’язкове сховище/);
  });

  // Error monitoring is a recipient like any other: who it is, where the data
  // sits, what a report carries — scrubbed as error-monitoring-scrub.ts and the
  // API's report-scrub.ts scrub it — and that it stores nothing in the browser.
  it('discloses Sentry error monitoring, in both languages', () => {
    render(<LegalDocumentScreen kind="privacy" language="en" onLanguageChange={() => {}} />);

    const policy = screen.getByRole('article');
    expect(policy).toHaveTextContent(
      /Sentry \(Functional Software, Inc\.\) provides error monitoring for the site and the service, with data stored in Sentry’s EU region \(Germany\)/,
    );
    expect(policy).toHaveTextContent(
      /error message and stack trace, the app release, the browser and operating-system version, the page address without query parameters/,
    );
    expect(policy).toHaveTextContent(
      /for server errors, the operation, the request path and internal identifiers/,
    );
    expect(policy).toHaveTextContent(
      /Before a report is sent, the email addresses, tokens and passwords recognised in it are removed automatically/,
    );
    expect(policy).toHaveTextContent(
      /Sentry sets no cookies and stores nothing in the browser, IP addresses are not stored, and reports are kept for up to 90 days/,
    );
    expect(policy).toHaveTextContent(/Error reports from the site and the service go to Sentry/);
    expect(policy).toHaveTextContent(/Error reports in Sentry: up to 90 days/);
    expect(screen.getByRole('link', { name: 'Sentry Privacy Policy' })).toHaveAttribute(
      'href',
      'https://sentry.io/privacy/',
    );

    cleanup();
    render(<LegalDocumentScreen kind="privacy" language="uk" onLanguageChange={() => {}} />);

    const controlling = screen.getByRole('article');
    expect(controlling).toHaveTextContent(
      /Sentry \(Functional Software, Inc\.\) — моніторинг помилок сайту й сервісу; дані зберігаються в європейському регіоні Sentry \(Німеччина\)/,
    );
    expect(controlling).toHaveTextContent(
      /текст помилки та stack trace, версію застосунку, версію браузера й операційної системи, адресу сторінки без query‑параметрів/,
    );
    expect(controlling).toHaveTextContent(
      /для помилок сервера — назву операції, шлях запиту та внутрішні ідентифікатори/,
    );
    expect(controlling).toHaveTextContent(
      /Перед надсиланням зі звіту автоматично вилучаються email‑адреси, токени й паролі, які в ньому розпізнано/,
    );
    expect(controlling).toHaveTextContent(
      /Sentry не встановлює cookies і нічого не зберігає в браузері, IP‑адреси не зберігаються, а звіти видаляються не пізніше ніж через 90 днів/,
    );
    expect(controlling).toHaveTextContent(/Звіти про помилки сайту й сервісу надходять до Sentry/);
    expect(controlling).toHaveTextContent(/Звіти про помилки в Sentry — до 90 днів/);
    expect(screen.getByRole('link', { name: 'Privacy Policy Sentry' })).toHaveAttribute(
      'href',
      'https://sentry.io/privacy/',
    );
  });

  // The measured steps are a closed list, and it has to match what the app
  // sends to GA4 (funnel-analytics.ts, checkout-analytics.ts, AuthScreen,
  // ScanProgress): a step sent but not named here is undisclosed measuring.
  // Plausible is the one analytics that runs without consent, so the documents
  // have to say four things a reader would otherwise have no way to check: that
  // it is not part of the cookie choice, why it needs no consent (it stores
  // nothing), which lawful basis replaces consent, and how to object anyway.
  // The processor, the EU storage and the retention are the rest of Article 13.
  // Plausible Cloud has no automatic retention window, so the retention
  // wording may not promise a fixed period: both documents say the statistics
  // live as long as we use Plausible, and `noFixedPeriod` keeps the old
  // 25-month promise from being made for Plausible in any language.
  //
  // The cookieless measurement also counts eight product steps
  // (plausible.ts), so both documents have to name all eight and say that a
  // counter carries no parameters. That sentence is the one a reader cannot
  // check from outside, so it is pinned in every language the documents have
  // and in both of them: three languages with different facts about one
  // measurement would be three different disclosures.
  //
  // `visitDetails` is the other half of that sentence, and it is the half that
  // keeps it true: a counter is not barer than a page view. It carries the
  // cleaned referrer (`COUNTER_KEPT_FIELDS` in plausible.ts), and Plausible
  // derives the country, the device and the browser from the request for every
  // event it receives. A disclosure that stopped at the name and the page would
  // promise less collection than the tracker performs.
  it.each([
    [
      'uk' as const,
      {
        processor: /Plausible Insights OÜ/,
        country: /Естонія/,
        // Nominative in the Cookie Policy, dative in the Privacy Policy. `\S`
        // rather than `\w`, which matches no Cyrillic letter at all.
        basis: /законн\S+ інтерес\S* за пунктом \(f\) частини 1 статті 6 GDPR/,
        retention:
          /Зведена статистика відвідувань зберігається у Plausible, доки FluxRadar ним користується, і ми видаляємо її, коли припиняємо користуватися сервісом або на запит\./,
        notPersonal:
          /У ній немає ні IP‑адрес, ні cookies, ні ідентифікаторів, тому пов’язати її з людиною неможливо\./,
        noFixedPeriod: /25 місяц/,
        noStorage: /не встановлює cookies/,
        optOut: /localStorage\.plausible_ignore=true/,
        eu: /зберігаються лише в ЄС/,
        steps: /вісім кроків у продукті/,
        // Nominative in the Privacy Policy, accusative in the Cookie Policy.
        counters:
          /завершен\S+ реєстраці\S+, запит безкоштовної перевірки, запит посилання на перевірку поштою, початок безкоштовної перевірки, перегляд повного або часткового безкоштовного звіту, натискання кнопки переходу на платний тариф, початок оформлення реальної покупки та завершен\S+ реальн\S+ покупк\S+/,
        visitDetails: /з тими самими деталями відвідування, що й перегляд сторінки/,
        noParameters:
          /Параметрів немає жодних: ні тарифу, ні ціни, ні того, чи ви увійшли в акаунт/,
      },
    ],
    [
      'en' as const,
      {
        processor: /Plausible Insights OÜ/,
        country: /Estonia/,
        basis: /legitimate interest under GDPR Article 6\(1\)\(f\)/,
        retention:
          /The aggregated visit statistics stay in Plausible for as long as FluxRadar uses it, and we delete them when we stop using the service or on request\./,
        notPersonal:
          /They hold no IP addresses, no cookies and no identifiers, so they cannot be tied to a person\./,
        noFixedPeriod: /25 months/,
        noStorage: /sets no cookies/,
        optOut: /localStorage\.plausible_ignore=true/,
        eu: /processed and stored in the EU only/,
        // Opens the sentence in the Privacy Policy, mid-sentence in the Cookie
        // Policy, so the leading letter may be either case.
        steps: /[Ee]ight product steps/,
        counters:
          /a completed registration, a request for a free check, a free check link requested by email, the start of a free check, a view of a completed or partial free report, a click on an upgrade button, the start of a live checkout, and a completed live purchase/,
        visitDetails: /with the same visit details as a page view/,
        noParameters:
          /There are no parameters of any kind: not the plan, not the price, not whether you were signed in/,
      },
    ],
    [
      'ru' as const,
      {
        processor: /Plausible Insights OÜ/,
        country: /Эстония/,
        basis: /законн\S+ интерес\S* по пункту \(f\) части 1 статьи 6 GDPR/,
        retention:
          /Сводная статистика посещений хранится в Plausible, пока FluxRadar им пользуется, и мы удаляем её, когда прекращаем пользоваться сервисом или по запросу\./,
        notPersonal:
          /В ней нет ни IP‑адресов, ни cookies, ни идентификаторов, поэтому связать её с человеком невозможно\./,
        noFixedPeriod: /25 месяц/,
        noStorage: /не устанавливает cookies/,
        optOut: /localStorage\.plausible_ignore=true/,
        // The two documents put the same fact in a different word order.
        eu: /(обрабатываются и хранятся|хранятся и обрабатываются) только в ЕС/,
        steps: /восемь шагов в продукте/,
        counters:
          /завершённ\S+ регистраци\S+, запрос бесплатной проверки, запрос ссылки на проверку по почте, начало бесплатной проверки, просмотр полного или частичного бесплатного отчёта, нажатие кнопки перехода на платный тариф, начало оформления реальной покупки и завершённ\S+ реальн\S+ покупк\S+/,
        visitDetails: /с теми же деталями посещения, что и просмотр страницы/,
        noParameters: /Параметров нет никаких: ни тарифа, ни цены, ни того, вошли ли вы в аккаунт/,
      },
    ],
  ])('discloses consent-free Plausible analytics in %s', (language, expected) => {
    render(<LegalDocumentScreen kind="privacy" language={language} onLanguageChange={() => {}} />);
    const privacy = screen.getByRole('article');
    expect(privacy).toHaveTextContent(expected.processor);
    expect(privacy).toHaveTextContent(expected.country);
    expect(privacy).toHaveTextContent(expected.basis);
    expect(privacy).toHaveTextContent(expected.retention);
    expect(privacy).toHaveTextContent(expected.notPersonal);
    // Metrilark does have a 25-month window, so the promise may appear once, in
    // its own retention item, and never beside Plausible.
    const fixedPeriods = within(privacy)
      .getAllByRole('listitem')
      .filter((item) => expected.noFixedPeriod.test(item.textContent ?? ''));
    expect(fixedPeriods).toHaveLength(1);
    expect(fixedPeriods[0]).toHaveTextContent('Metrilark');
    expect(fixedPeriods[0]).not.toHaveTextContent('Plausible');
    expect(privacy.textContent?.match(new RegExp(expected.noFixedPeriod, 'g'))).toHaveLength(1);
    expect(privacy).toHaveTextContent(expected.noStorage);
    expect(privacy).toHaveTextContent(expected.eu);
    expect(privacy).toHaveTextContent(expected.steps);
    expect(privacy).toHaveTextContent(expected.counters);
    expect(privacy).toHaveTextContent(expected.visitDetails);
    expect(privacy).toHaveTextContent(expected.noParameters);

    cleanup();
    render(<LegalDocumentScreen kind="cookies" language={language} onLanguageChange={() => {}} />);
    const cookies = screen.getByRole('article');
    expect(cookies).toHaveTextContent(expected.processor);
    expect(cookies).toHaveTextContent(expected.country);
    expect(cookies).toHaveTextContent(expected.basis);
    expect(cookies).toHaveTextContent(expected.retention);
    expect(cookies).toHaveTextContent(expected.notPersonal);
    expect(cookies).not.toHaveTextContent(expected.noFixedPeriod);
    expect(cookies).toHaveTextContent(expected.steps);
    expect(cookies).toHaveTextContent(expected.counters);
    expect(cookies).toHaveTextContent(expected.visitDetails);
    expect(cookies).toHaveTextContent(expected.noParameters);
    // The documented per-browser opt-out, which is the objection route for a
    // measurement the cookie banner deliberately does not gate. It covers the
    // counters too: it switches off the tracker, not one event.
    expect(cookies).toHaveTextContent(expected.optOut);
    expect(screen.getByRole('link', { name: /localStorage/i })).toHaveAttribute(
      'href',
      'https://plausible.io/docs/excluding-localstorage',
    );
  });

  // The counters are a closed list of eight, and the list the documents give is
  // what makes a consent-free measurement a disclosed one. An additional name added
  // to plausible.ts without a new sentence above would be undisclosed
  // measuring, so the app's own list is read here rather than restated.
  it('counts exactly the eight steps the documents name', () => {
    expect(PLAUSIBLE_GOALS).toEqual([
      'sign_up',
      'free_check_requested',
      'free_check_link_sent',
      'free_check_started',
      'free_report_viewed',
      'upgrade_clicked',
      'checkout_started',
      'purchase',
    ]);
  });

  // The consent story for GA4 must not be quietly loosened by the arrival of a
  // consent-free tag beside it: GA4 still waits for the analytics category.
  it.each([
    ['uk' as const, /Google Analytics 4 не завантажується, доки ви не дозволите/],
    ['en' as const, /Google Analytics 4 does not load until you allow analytics/],
  ])('still makes Google Analytics consent-gated in %s', (language, promise) => {
    render(<LegalDocumentScreen kind="cookies" language={language} onLanguageChange={() => {}} />);

    expect(screen.getByRole('article')).toHaveTextContent(promise);
  });

  it('names exactly the product steps the analytics measures, in every language', () => {
    const steps = {
      en: /— sign-up and sign-in, starting a check, a finished check, viewing a report, choosing or changing a plan, starting checkout and a completed purchase \(plan and price/,
      uk: /— реєстрація та вхід, запуск перевірки, завершена перевірка, перегляд звіту, вибір або зміна тарифу, початок оплати, завершена покупка \(тариф і ціна/,
      ru: /регистрация и вход, запуск проверки, завершённая проверка, просмотр отчёта, выбор или смена тарифа, начало оплаты, завершённая покупка \(тариф и цена/,
    };
    for (const language of LOCALES) {
      for (const kind of ['cookies', 'privacy'] as const) {
        render(<LegalDocumentScreen kind={kind} language={language} onLanguageChange={() => {}} />);
        const text = screen.getByRole('article');
        expect(text, `${kind} ${language}`).toHaveTextContent(steps[language]);
        expect(text).not.toHaveTextContent(
          /starting a free check|запуск безкоштовної перевірки|запуск бесплатной проверки/,
        );
        cleanup();
      }
    }
  });

  // Allowing analytics now also allows Google Ads measurement, so neither
  // document may still promise "no advertising", and both have to say what the
  // click identifier is for and what is still not done with it.
  it('discloses the Google Ads click measurement in both documents, in every language', () => {
    const disclosure = {
      en: {
        claim: /click identifier \(gclid\)/i,
        shared:
          /shares the measurement with Google Ads|reports that to Google Ads|passes to our Google Ads account/i,
        limits: /no remarketing and no ad personalisation|no Google Ads tag/i,
      },
      // Pinned as the phrase that says the measurement leaves for Google Ads,
      // not as the words "Google Ads": the sentence that promises no Google Ads
      // tag names the platform too, and would satisfy a looser pattern while
      // the disclosure itself was missing.
      uk: {
        claim: /ідентифікатор кліку \(gclid\)|ідентифікатор кліку Google \(gclid\)/i,
        shared: /передає це вимірювання в Google Ads|повідомляє Google Ads, що цей візит/,
        limits:
          /не ведемо remarketing|рекламного тега Google Ads та інших рекламних trackers FluxRadar не завантажує/,
      },
      ru: {
        claim: /идентификатор клика \(gclid\)|идентификатор клика Google \(gclid\)/i,
        shared: /передаёт это измерение в Google Ads|сообщает Google Ads, что этот визит/,
        limits:
          /не ведём remarketing|рекламный тег Google Ads и другие рекламные trackers FluxRadar не загружает/,
      },
    };
    for (const language of LOCALES) {
      for (const kind of ['cookies', 'privacy'] as const) {
        render(<LegalDocumentScreen kind={kind} language={language} onLanguageChange={() => {}} />);
        const text = screen.getByRole('article');
        expect(text, `${kind} ${language}`).toHaveTextContent(disclosure[language].claim);
        expect(text, `${kind} ${language}`).toHaveTextContent(disclosure[language].shared);
        expect(text, `${kind} ${language}`).toHaveTextContent(disclosure[language].limits);
        expect(text, `${kind} ${language}`).not.toHaveTextContent(
          /uses no advertising trackers|не використовує рекламні trackers|Рекламних trackers FluxRadar не використовує|не использует рекламные trackers/i,
        );
        cleanup();
      }
    }
  });

  // Allowing analytics now also covers ads in ChatGPT: the click id is kept on
  // the device for 30 days and a purchase is reported to OpenAI by our server.
  // Both documents have to say what is sent, what is not, and that OpenAI is a
  // recipient, in every language — and the storage key has to be inventoried.
  it('discloses the ChatGPT ad conversion in both documents, in every language', () => {
    const disclosure = {
      en: {
        kept: /OpenAI’s click identifier \(oppref\).*up to 30 days/is,
        sent: /amount, currency and plan, an order number and the time of purchase.*so the ad can be credited/is,
        notSent: /No email or other contact details, IP address or browser details are sent/,
      },
      uk: {
        kept: /ідентифікатор кліку OpenAI \(oppref\).*до 30 днів/is,
        sent: /суму, валюту й тариф.*номер замовлення й час покупки.*щоб приписати покупку рекламі/is,
        notSent: /Email та інші контактні дані, IP‑адреса й дані браузера не передаються/,
      },
      ru: {
        kept: /идентификатор клика OpenAI \(oppref\).*до 30 дней/is,
        sent: /сумму, валюту и тариф.*номер заказа и время покупки.*чтобы приписать покупку рекламе/is,
        notSent: /Email и другие контактные данные, IP‑адрес и данные браузера не передаются/,
      },
    };
    for (const language of LOCALES) {
      for (const kind of ['cookies', 'privacy'] as const) {
        render(<LegalDocumentScreen kind={kind} language={language} onLanguageChange={() => {}} />);
        const text = screen.getByRole('article');
        expect(text, `${kind} ${language}`).toHaveTextContent(disclosure[language].kept);
        expect(text, `${kind} ${language}`).toHaveTextContent(disclosure[language].sent);
        expect(text, `${kind} ${language}`).toHaveTextContent(disclosure[language].notSent);
        if (kind === 'cookies') {
          expect(text, `${kind} ${language}`).toHaveTextContent(/fluxradar\.chatgptAdClick/);
        } else {
          expect(text, `${kind} ${language}`).toHaveTextContent(
            /OpenAI \(ads in ChatGPT\)|OpenAI \(реклама в ChatGPT\)/,
          );
        }
        cleanup();
      }
    }
  });

  // The Ukrainian text is the controlling one, so the analytics disclosure is
  // pinned there as well as in the translation.
  // Metrilark runs behind the same analytics choice as Google Analytics. The
  // policy has to say what it receives, that the IP address is used but not
  // stored, and for how long the rest is kept — in every language it is read in.
  it.each<[Language, readonly RegExp[], readonly RegExp[]]>([
    [
      'en',
      [
        /Metrilark page statistics, only if you allow analytics:.*Pages of your account and your reports are not counted.*sets no cookies and writes nothing to your browser.*stores neither the IP address nor the full user agent/s,
        /Metrilark, our own web analytics service, only after you allow analytics, receives.*in\.metrilark\.com/s,
        /Metrilark page statistics: individual page views up to 13 months and aggregated counts up to 25 months in its database\. Deleted or expired data can remain in its encrypted backups for up to 35 days more\./,
        /netcup server in Germany.*backups are stored in Hetzner Object Storage, also in Germany/,
        /FluxRadar’s own backups at Hetzner are overwritten or deleted within 30 days/,
      ],
      [
        /Analytics loads Google Analytics 4 and Metrilark, see section 04/,
        /stops Google Analytics and Metrilark, and deletes the Google Analytics cookies/,
      ],
    ],
    [
      'uk',
      [
        /Статистика сторінок у Metrilark, лише з вашого дозволу аналітики:.*Сторінки вашого акаунта та ваші звіти не враховуються.*не встановлює cookies і нічого не записує у ваш браузер.*ні IP‑адреса, ні повний user agent не зберігаються/s,
        /Metrilark, наш власний сервіс вебаналітики, лише після вашого дозволу аналітики отримує.*in\.metrilark\.com/s,
        /Статистика сторінок у Metrilark: окремі перегляди до 13 місяців і зведені підсумки до 25 місяців у його базі даних\. Видалені дані або дані, строк зберігання яких минув, можуть залишатися в його зашифрованих резервних копіях ще до 35 днів\./,
        /сервері netcup у Німеччині.*копії зберігаються в Hetzner Object Storage, також у Німеччині/,
        /Власні backups FluxRadar у Hetzner/,
      ],
      [
        /Аналітика завантажує Google Analytics 4 і Metrilark, див\. розділ 04/,
        /зупиняє Google Analytics і Metrilark та видаляє cookies Google Analytics/,
      ],
    ],
    [
      'ru',
      [
        /Статистика страниц в Metrilark, только с вашего разрешения аналитики:.*Страницы вашего аккаунта и ваши отчёты не учитываются.*не устанавливает cookies и ничего не записывает в ваш браузер.*ни IP‑адрес, ни полный user agent не сохраняются/s,
        /Metrilark, наш собственный сервис веб‑аналитики, только после вашего разрешения аналитики получает.*in\.metrilark\.com/s,
        /Статистика страниц в Metrilark: отдельные просмотры до 13 месяцев и сводные итоги до 25 месяцев в его базе данных\. Удалённые данные или данные, срок хранения которых истёк, могут оставаться в его зашифрованных резервных копиях ещё до 35 дней\./,
        /сервере netcup в Германии.*копии хранятся в Hetzner Object Storage, также в Германии/,
        /Собственные backups FluxRadar в Hetzner/,
      ],
      [
        /Аналитика загружает Google Analytics 4 и Metrilark, см\. раздел 04/,
        /останавливает Google Analytics и Metrilark и удаляет cookies Google Analytics/,
      ],
    ],
  ])('discloses Metrilark behind the analytics choice (%s)', (language, inPrivacy, inCookies) => {
    const { unmount } = render(
      <LegalDocumentScreen kind="privacy" language={language} onLanguageChange={() => {}} />,
    );
    for (const claim of inPrivacy) expect(screen.getByRole('article')).toHaveTextContent(claim);
    unmount();
    render(<LegalDocumentScreen kind="cookies" language={language} onLanguageChange={() => {}} />);
    for (const claim of inCookies) expect(screen.getByRole('article')).toHaveTextContent(claim);
    expect(cookieCopy[language].analyticsHint).toContain('Metrilark');
  });

  it('discloses consent-based Google Analytics in the controlling Ukrainian text', () => {
    render(<LegalDocumentScreen kind="cookies" language="uk" onLanguageChange={() => {}} />);
    const cookies = screen.getByRole('article');
    expect(cookies).toHaveTextContent(/Google Analytics 4 не завантажується, доки ви не дозволите/);
    expect(cookies).toHaveTextContent(/_ga_0N0B548CGE/);
    expect(cookies).toHaveTextContent(/fluxradar\.verifyBannerHidden/);
    expect(cookies).toHaveTextContent(/user та event data зберігаються 2 місяці/);
    expect(cookies).toHaveTextContent(/Creem є окремим merchant of record/);
    expect(cookies).toHaveTextContent(
      /На сторінках FluxRadar Creem не завантажує скриптів і не встановлює cookies/,
    );
    expect(cookies).toHaveTextContent(/Чинна з 29 грудня 2026 року/);
    expect(screen.getByRole('navigation', { name: 'Розділи документа' })).toHaveTextContent(
      'Checkout Creem',
    );
    expect(document.body).not.toHaveTextContent(/FastSpring/i);

    cleanup();
    render(<LegalDocumentScreen kind="privacy" language="uk" onLanguageChange={() => {}} />);
    const privacy = screen.getByRole('article');
    expect(privacy).toHaveTextContent(/Аналітика сайту — лише з вашого дозволу/);
    expect(privacy).toHaveTextContent(/Google \(Google Analytics 4\).*як наш обробник/s);
    expect(privacy).toHaveTextContent(/Чинна з 29 грудня 2026 року/);
    expect(privacy).toHaveTextContent(
      /Creem \(Armitage Labs OÜ, Rotermanni 14, Tallinn 10111, Естонія\) — merchant of record і checkout provider/,
    );
    expect(privacy).toHaveTextContent(
      /FluxRadar передає Creem email вашого акаунта.*обраний товар і наш checkout reference/s,
    );
    expect(document.body).not.toHaveTextContent(/FastSpring/i);
  });
});

describe('report branding legal copy', () => {
  it.each(['uk', 'en'] as const)(
    'discloses branding fields, retention and deletion in %s',
    (language) => {
      render(
        <LegalDocumentScreen kind="privacy" language={language} onLanguageChange={() => {}} />,
      );
      const policy = screen.getByRole('article');
      expect(policy.querySelector('#privacy-data')).toHaveTextContent(
        language === 'uk'
          ? /Оформлення звітів:.*логотип, назва, колір і рядок контактів/
          : /Report branding:.*logo, display name, colour and contact line/,
      );
      expect(policy.querySelector('#privacy-retention')).toHaveTextContent(
        language === 'uk'
          ? /Оформлення звітів зберігається, доки ви його не видалите або не видалите акаунт/
          : /Report branding is kept until you delete it or delete the account/,
      );
      expect(policy.querySelector('#privacy-retention')).toHaveTextContent(
        language === 'uk'
          ? /активні сесії, звіти, оформлення звітів/
          : /sessions, reports, report branding/,
      );
    },
  );
  it.each(['uk', 'en'] as const)(
    'allows own-brand delivery without certification in %s',
    (language) => {
      render(<LegalDocumentScreen kind="terms" language={language} onLanguageChange={() => {}} />);
      const rights = screen.getByRole('article').querySelector('#terms-rights');
      expect(rights).toHaveTextContent(
        language === 'uk'
          ? /Complete можна передавати власним клієнтам під своїм брендом/
          : /Complete reports may be delivered to your own clients under your own brand/,
      );
      expect(rights).toHaveTextContent(
        language === 'uk'
          ? /не можете подавати автоматичний звіт.*сертифікацію/
          : /may not present an automated report.*certification/,
      );
      expect(document.querySelector('#terms-use')).toHaveTextContent(
        language === 'uk' ? /сертифікац/ : /certification/,
      );
    },
  );
});

it.each([
  [
    'en',
    /free check by email/i,
    /passwordless account/i,
    /14 days/i,
    /until you request deletion/i,
    /after account deletion so each site gets one free check/i,
  ],
  [
    'uk',
    /безкоштовну перевірку поштою/i,
    /акаунт без пароля/i,
    /14 днів/i,
    /доки ви не попросите його видалити/i,
    /зберігаємо її після видалення акаунта/i,
  ],
  [
    'ru',
    /бесплатную проверку по почте/i,
    /аккаунт без пароля/i,
    /14 дней/i,
    /до вашего запроса на удаление/i,
    /храним его после удаления аккаунта/i,
  ],
] as const)('discloses email-link account creation and retention in %s', (language, ...facts) => {
  render(<LegalDocumentScreen kind="privacy" language={language} onLanguageChange={() => {}} />);
  const retention = document.getElementById('privacy-retention');
  for (const fact of facts) expect(retention).toHaveTextContent(fact);
});
