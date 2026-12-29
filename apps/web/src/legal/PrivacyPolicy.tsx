import type { JSX } from 'react';

import type { Language } from '../i18n';
import { RussianPrivacy } from './PrivacyPolicy.ru';
import { EffectiveNotice, OperatorDetails, SupportLink, type EffectiveDate } from './SharedLegal';

/**
 * 29 December 2026: Metrilark, the owner's own analytics, joined the analytics
 * category: public pages only, never without consent, no cookie and no storage
 * (apps/web/src/metrilark.ts). The IP address and retention statements follow
 * the Metrilark repository: docs/adr/0005 and migrations/clickhouse/0001.
 * Its location, providers and backup window come from the Metrilark side, which
 * read them from the production server; that repository's Helsinki note is outdated.
 *
 * 16 December 2026: Documents email-link checks, account retention and retained site addresses.
 *
 * 13 December 2026 (effective date deliberately kept at 1 December 2026):
 * added Free check starts, Free report views, upgrade clicks
 * and live checkout starts to the cookieless counter disclosure.
 *
 * 1 December 2026: allowing analytics now also covers ads in ChatGPT. A visit
 * from one lands with OpenAI's click identifier (`oppref`) in the address; the
 * browser keeps it for up to 30 days (apps/web/src/chatgpt-ad-click.ts) and a
 * paid checkout carries it to the API, which reports a confirmed order to
 * OpenAI's Conversions API server to server, from live-mode orders only:
 * amount, currency, plan, an order number (our checkout reference, as the
 * event id), the time of purchase, the identifier and the checkout return
 * page, and no email, IP address or user agent (apps/api/src/billing/openai-ads/). OpenAI joins the recipients for
 * that purpose; no OpenAI script, pixel or cookie runs on the site. The server
 * copy is cleared once reported, or after 30 days by the retention sweep.
 *
 * 17 November 2026: the Free check's AI box is ticked by default. What is sent
 * and to whom is unchanged (Anthropic, one closed-book question and one check
 * of its answer, under core-ai-processing-notice-v6); what changed is that the
 * owner now unticks the box to send nothing, instead of ticking it to send.
 * A Free report whose box was unticked can also add that one answer later
 * from the finished report, by a button shown beside the same disclosure; the
 * click is recorded under that notice exactly like the tick, and the homepage
 * is read again at that moment to check the answer
 * (apps/api/src/scans/late-free-preview.ts).
 *
 * 7 November 2026: the Free homepage check can ask one AI question. It sends
 * nothing to an AI provider unless the owner ticks its box on the scan form;
 * with the tick it asks Anthropic one closed-book question naming the business
 * or domain, and Anthropic checks that answer against the profile fields and
 * homepage text of that check, under the existing core-ai-processing-notice-v6
 * (apps/web/src/free-preview-copy.ts consent, apps/api/src/scans/free-ai-consent.ts).
 * No new recipient: Anthropic was already one.
 *
 * 2 November 2026: the cookieless count now also counts three product steps,
 * not page views alone: a completed registration, a free check requested, and a
 * completed purchase. Each one is a bare count of that step against the cleaned
 * page it happened on, with no parameter of any kind and nothing about the
 * person who reached it, so it adds no new category of data to this policy and
 * nothing that could be tied back to a reader. The same three steps are already
 * reported to Google Analytics 4 with parameters, where they wait for the
 * analytics category; that is unchanged, and the point of counting them again
 * without consent is that the consent-gated count sees only part of the
 * visitors. The lawful basis, the processor, the EU storage and the opt-out are
 * unchanged, and what is sent is still what apps/web/src/plausible.ts allows:
 * four event names and nothing else. Nothing new is written to the device by
 * either tag: a repeated confirmation is recognised from the browser's own
 * navigation type, which is read and never stored.
 *
 * 28 October 2026: Plausible (Plausible Insights OÜ, Estonia) joined as a
 * second, cookieless site analytics that runs for every visitor without
 * consent, beside the consent-gated Google Analytics 4, which is unchanged and
 * still waits for the analytics category. Plausible is served through this
 * origin (deploy/Caddyfile), writes nothing to the device and keeps no
 * identifier: the IP address and user agent it receives are used only to
 * compute a daily, salted hash, and the salt is destroyed every 24 hours. The
 * lawful basis is legitimate interest, not consent, which is what makes a
 * cookie banner unnecessary for it; the objection route is the documented
 * per-browser opt-out. What it is told is what apps/web/src/plausible.ts and
 * public/blog/blog.js send: the cleaned address GA4 also gets, and never a
 * query string, a token, an email or a scan id.
 *
 * 27 October 2026: allowing analytics now also allows Google Ads measurement.
 * A visit arriving from a Google search ad carries Google's click identifier
 * (gclid) in the address of the page it lands on, Google Analytics 4 reads it
 * there, and the measurement reaches Google Ads so the campaign is credited
 * with the sign-ups and purchases it produced. Nothing else about the ads
 * changed: no Google Ads tag on the site, no remarketing, no ad
 * personalisation, Google Signals still off.
 *
 * 23 October 2026: Sentry (Functional Software, Inc.) joined the providers as
 * error monitoring for the site and the service, stored in its EU region. What
 * the policy says it receives is what apps/api/src/observability/ and
 * apps/web/src/error-monitoring*.ts send, scrubbing included.
 *
 * 21 October 2026: the processing notice became core-ai-processing-notice-v6 —
 * the evaluator request that checks each GEO answer against the audit's
 * evidence now also judges the tone in which the answer describes the
 * business. Same request, same recipient, same data; a new purpose of it.
 *
 * 19 October 2026 also extended the AI Action Plan passages from Complete to
 * Basic and Complete (owner decision of that day): the plan sends the same
 * rule metadata to Anthropic, only when its button is pressed.
 *
 * 19 October 2026 also removed the Website Audit package from the AI and
 * retention passages: Basic and Complete are the paid audits.
 *
 * Changed when the measured product steps grew to the GA4 funnel: starting a
 * check (free or paid), a finished check, viewing a report and choosing or
 * changing a plan joined sign-up, checkout and purchase. The previous date,
 * 28 September 2026, was Creem (Armitage Labs OÜ, Estonia) replacing FastSpring
 * as merchant of record and checkout provider, which also made the account
 * email travel to the provider when a checkout starts; before that,
 * 25 September 2026, was GEO's direct questions becoming closed-book and every
 * visibility answer being judged in a further request to Anthropic; before
 * that, 23 September 2026, was OpenAI becoming an active AI recipient beside
 * Anthropic, Google and Perplexity becoming opt-in recipients, the AI Action
 * Plan as an AI purpose, and consent-based Google Analytics 4.
 */
const PRIVACY_EFFECTIVE: EffectiveDate = {
  uk: '29 грудня 2026 року',
  en: '29 December 2026',
  ru: '29 декабря 2026 года',
};

export function PrivacyPolicy({ language }: { readonly language: Language }): JSX.Element {
  if (language === 'uk') return <UkrainianPrivacy />;
  if (language === 'ru') return <RussianPrivacy effectiveOn={PRIVACY_EFFECTIVE} />;
  return <EnglishPrivacy />;
}

function UkrainianPrivacy(): JSX.Element {
  return (
    <article className="legal-document" lang="uk">
      <EffectiveNotice
        language="uk"
        documentName="Політика приватності FluxRadar, що надається під найменуванням FluxLab."
        effectiveOn={PRIVACY_EFFECTIVE}
      />
      <p>
        Тепер, якщо ви дозволите аналітику, ми також рахуємо відвідування публічних сторінок через
        Metrilark, наш власний сервіс аналітики.
      </p>
      <section id="privacy-controller" className="legal-section">
        <span className="legal-section__label">01 / КОНТРОЛЕР</span>
        <h2>Хто відповідає за дані</h2>
        <p>
          Контролером персональних даних у FluxRadar є ФОП Павленко Андрій Володимирович, який
          працює під комерційним найменуванням FluxLab. З питань приватності, реалізації прав або
          видалення акаунта звертайтеся за наведеними нижче контактами.
        </p>
        <OperatorDetails language="uk" />
      </section>
      <section id="privacy-data" className="legal-section">
        <span className="legal-section__label">02 / ДАНІ</span>
        <h2>Які дані ми обробляємо</h2>
        <ul>
          <li>
            <strong>Акаунт і підтримка:</strong> email, hash пароля, записи верифікації та
            відновлення, сесії входу, доставка сервісних листів і ваші звернення. Ми надсилаємо лише
            операційні повідомлення про акаунт, доступ до куплених звітів і безпеку — без
            маркетингових розсилок.
          </li>
          <li>
            <strong>Профілі й аудити:</strong> домен, назва, галузь, опис, товари чи послуги,
            регіон, мови, аудиторія, назви конкурентів, конфігурація crawl, завантажені публічні
            сторінки й технічні сигнали, знахідки, оцінки, докази, AI‑запити та відповіді й експорт
            звіту. Назви конкурентів звіряються з AI-відповідями цього акаунта лише на наших
            серверах; вони ніколи не надсилаються AI-провайдеру.
          </li>
          <li>
            <strong>Оформлення звітів:</strong> логотип, назва, колір і рядок контактів, які ви
            додаєте для звітів своїм клієнтам.
          </li>
          <li>
            <strong>Інтеграції:</strong> зашифровані Google або Bing access/refresh tokens, дозволи,
            вибрані ресурси та дані, прочитані для запитаної функції. Google може надати URL,
            пошукові запити, clicks, impressions, CTR, positions і агреговані Analytics metrics.
          </li>
          <li>
            <strong>Покупки:</strong> Creem checkout, order і customer identifiers, товар, сума,
            валюта, податок, знижка, статус платежу, повернення чи спору. Webhook може містити ім’я,
            email, країну та інші дані покупця. Номер платіжної картки вводиться на сторінці
            checkout Creem і не зберігається FluxRadar.
          </li>
          <li>
            <strong>Безпека й робота сервісу:</strong> IP‑адреса, request/error data та rate‑limit
            записи для захисту акаунтів, запобігання повторному використанню безкоштовної перевірки
            й діагностики несправностей. Звіти про помилки сайту й сервісу надходять до Sentry
            (розділ 06).
          </li>
          <li>
            <strong>Аналітика сайту — лише з вашого дозволу:</strong> переглянуті сторінки
            fluxradar.net (без query string та ідентифікаторів перевірок), сайт, з якого ви
            перейшли, приблизне місцезнаходження, яке Google визначає за IP‑адресою, тип пристрою й
            браузера та кроки в продукті — реєстрація та вхід, запуск перевірки, завершена
            перевірка, перегляд звіту, вибір або зміна тарифу, початок оплати, завершена покупка
            (тариф і ціна). Google Analytics зберігає випадковий ідентифікатор у cookies{' '}
            <code>_ga</code>. Якщо ви прийшли з пошукової реклами Google, адреса сторінки, на яку ви
            потрапили, несе ще й ідентифікатор кліку Google (<code>gclid</code>), і Google Analytics
            повідомляє Google Ads, що цей візит і виконані в ньому кроки прийшли з тієї реклами.
            Якщо ви прийшли з реклами в ChatGPT, ідентифікатор кліку OpenAI (<code>oppref</code>) з
            адреси, на яку ви потрапили, зберігається на вашому пристрої до 30 днів і передається на
            наш сервер, коли ви починаєте оплату; якщо оплату підтверджено, наш сервер повідомляє
            OpenAI суму, валюту, тариф, номер і час замовлення разом із цим ідентифікатором, щоб
            приписати покупку рекламі.
          </li>
          <li>
            <strong>Статистика сторінок у Metrilark, лише з вашого дозволу аналітики:</strong>{' '}
            адреса переглянутої публічної сторінки fluxradar.net (з query string лише параметри
            кампанії <code>utm_*</code> і <code>ref</code>), домен сайту, з якого ви перейшли, час
            візиту, скільки часу сторінка була видимою, а також браузер, операційна система й тип
            пристрою. Сторінки вашого акаунта та ваші звіти не враховуються. Metrilark не встановлює
            cookies і нічого не записує у ваш браузер. IP‑адресу та user agent він використовує в
            пам’яті, щоб обчислити ідентифікатор відвідувача, який змінюється щодня, і обмежити
            частоту запитів; ні IP‑адреса, ні повний user agent не зберігаються.
          </li>
          <li>
            <strong>Статистика відвідувань без cookies, для всіх відвідувачів:</strong> переглянута
            сторінка fluxradar.net (без query string та ідентифікаторів перевірок), сайт, з якого ви
            перейшли, країна, регіон і місто за IP‑адресою, тип пристрою, браузер, операційна
            система й розмір екрана, а також час на сторінці та глибина прокручування. Так само
            підраховуються вісім кроків у продукті: завершена реєстрація, запит безкоштовної
            перевірки, запит посилання на перевірку поштою, початок безкоштовної перевірки, перегляд
            повного або часткового безкоштовного звіту, натискання кнопки переходу на платний тариф,
            початок оформлення реальної покупки та завершена реальна покупка. Кожен із них
            передається як назва кроку й сторінка, на якій він стався, з тими самими деталями
            відвідування, що й перегляд сторінки. Параметрів немає жодних: ні тарифу, ні ціни, ні
            того, чи ви увійшли в акаунт, ні будь‑чого про вас. Цю статистику веде Plausible (розділ
            06). Вона не питає згоди, бо не встановлює cookies і нічого не записує у ваш браузер.
            IP‑адреса та user agent потрібні їй лише щоб обчислити денний ідентифікатор як хеш із
            секретною сіллю, і сама сіль знищується кожні 24 години; ні IP‑адреса, ні user agent не
            зберігаються. Ідентифікатор кліку Google до Plausible не передається.
          </li>
        </ul>
        <p>
          Публічна сторінка або введений контекст можуть містити персональні дані. Не додавайте
          паролі, конфіденційну інформацію, спеціальні категорії даних або чужі персональні дані,
          якщо не маєте законної підстави їх передавати й обробляти.
        </p>
      </section>
      <section id="privacy-google" className="legal-section">
        <span className="legal-section__label">03 / GOOGLE</span>
        <h2>Дані підключеного Google‑акаунта</h2>
        <p>
          Підключення Google надає FluxRadar read‑only доступ до Search Console та Google Analytics
          у межах дозволів
          <code> webmasters.readonly</code> і <code>analytics.readonly</code>. Ми використовуємо
          вибрані property data лише для функцій аудиту й звіту, не продаємо їх, не використовуємо
          для реклами, кредитних рішень або навчання загальних AI‑моделей. Використання Google API
          data підпорядковується{' '}
          <a href="https://developers.google.com/terms/api-services-user-data-policy">
            Google API Services User Data Policy
          </a>
          , включно з Limited Use requirements.
        </p>
        <p>
          Дані Search Console та Analytics показуються у ваших звітах і налаштуваннях інтеграцій та
          не передаються AI‑провайдеру; Google OAuth tokens також ніколи не передаються
          AI‑провайдеру. Прочитані дані зберігаються разом зі звітом, для якого їх отримано,
          протягом описаного нижче строку зберігання звітів. Відключення Google видаляє збережені
          tokens.
        </p>
      </section>
      <section id="privacy-security" className="legal-section">
        <span className="legal-section__label">04 / БЕЗПЕКА</span>
        <h2>Як ми захищаємо дані користувача Google</h2>
        <ul>
          <li>
            <strong>Шифрування під час передавання:</strong> сайт і API FluxRadar працюють лише
            через HTTPS з HSTS, а до Google API FluxRadar звертається лише через HTTPS.
          </li>
          <li>
            <strong>Зашифровані tokens:</strong> Google OAuth access і refresh tokens зберігаються
            зашифрованими за AES‑256‑GCM окремим ключем, який зберігається в серверних секретах, а
            не в базі даних. Tokens ніколи не передаються у ваш браузер або AI‑провайдеру.
          </li>
          <li>
            <strong>Мінімальні дозволи:</strong> FluxRadar запитує лише read‑only дозволи{' '}
            <code>webmasters.readonly</code> і <code>analytics.readonly</code> та не може нічого
            змінити чи видалити у вашому Google‑акаунті. З Google Analytics читаються список
            доступних вам properties і агреговані показники вибраного property — users, sessions,
            page views, events і key events; дані про окремих відвідувачів не читаються.
          </li>
          <li>
            <strong>Контроль доступу:</strong> дані Google доступні лише акаунту, який підключив
            Google, і кожен запит перевіряється щодо цього акаунта. Сесійні cookies мають атрибути
            HttpOnly і Secure; у базі зберігаються лише SHA‑256 hash сесійного token і bcrypt hash
            пароля. OAuth flow захищено одноразовим state з обмеженим строком дії.
          </li>
          <li>
            <strong>Інфраструктура:</strong> база даних недоступна з Інтернету, файли звітів
            зберігаються в приватному bucket, а резервні копії бази шифруються за AES‑256‑GCM ще до
            того, як залишають сервер. Адміністративний доступ до production‑систем має лише
            оператор.
          </li>
        </ul>
        <p>
          Якщо інцидент безпеки зачепить дані користувача Google, ми локалізуємо його, замінимо
          скомпрометовані облікові дані й повідомимо зачеплених користувачів, а також компетентні
          органи, якщо цього вимагає закон. Відкликати доступ FluxRadar можна будь‑коли у FluxRadar
          або в розділі{' '}
          <a href="https://myaccount.google.com/connections">підключень Google‑акаунта</a>.
        </p>
      </section>
      <section id="privacy-use" className="legal-section">
        <span className="legal-section__label">05 / МЕТА</span>
        <h2>Навіщо й на якій підставі ми використовуємо дані</h2>
        <p>
          Дані акаунта, профілю, аудиту, покупки та інтеграції потрібні для автентифікації,
          виконання вибраної перевірки, формування приватного звіту, сервісних повідомлень і
          підтримки. Правовою підставою обробки, об’єктивно необхідної для вибраної основної
          функції, є виконання договору. Безпека, запобігання зловживанням і захист прав є нашими
          законними інтересами з урахуванням прав користувача; окремі записи зберігаються через
          правовий обов’язок. Необов’язкове browser storage й аналітика сайту ґрунтуються на вашій
          згоді, яку ви надаєте й відкликаєте в налаштуваннях cookies; аналітику ми використовуємо
          лише щоб розуміти, які сторінки й кроки допомагають відвідувачам і де вони зупиняються.
        </p>
        <p>
          Статистика відвідувань без cookies, яку веде Plausible, ґрунтується на нашому законному
          інтересі за пунктом (f) частини 1 статті 6 GDPR, а не на згоді: ми хочемо знати загальну
          кількість відвідувань і те, які сторінки читають, і для цього достатньо агрегованих
          показників без cookies та без ідентифікаторів, які зберігаються. Проти такої обробки можна
          заперечити, і як саме, описано в <a href="/uk/cookies">Політиці cookies</a>.
        </p>
        <p>
          Платні аудити включають застосовний AI‑аналіз: Basic — AI SEO / GEO, Complete — AI SEO /
          GEO та UX/Conversion. До оплати й запуску помітний дисклеймер називає активних провайдерів
          та пояснює передачу публічних сторінок і введеного контексту. На дату цієї Політики
          запитання про видимість отримують <strong>Anthropic</strong> і <strong>OpenAI</strong>: на
          discovery questions кожен відповідає з увімкненим власним вебпошуком, а прямі запитання з
          назвою або доменом ставляться «із закритою книгою» — без вебпошуку та інших інструментів.
          UX/Conversion і AI‑план дій отримує лише Anthropic. <strong>Google (Gemini)</strong> і{' '}
          <strong>Perplexity</strong> доступні як необовʼязковий вибір перед оплатою: вони не
          отримують нічого, доки ви не оберете їх для конкретної перевірки, і цей вибір зберігається
          разом із нею. Дані акаунта, оплати, повний номер картки та Google/Bing tokens не входять
          до AI‑запиту.
        </p>
        <p>
          Безкоштовна перевірка головної сторінки ставить <strong>Anthropic</strong> одне питання,
          що називає ваш бізнес або домен, «із закритою книгою», без вебпошуку та інших
          інструментів, а потім Anthropic окремим запитом звіряє цю відповідь з обмеженим знімком
          цієї перевірки: полями профілю, які ви зберегли, і текстом вашої головної сторінки.
          Галочку для цього у формі перевірки поставлено за замовчуванням. Якщо ви її знімете,
          безкоштовна перевірка нічого не надсилає AI‑провайдеру. Таку відповідь можна додати й
          пізніше з готового звіту окремою кнопкою, поруч із якою показано це саме повідомлення;
          тоді FluxRadar ще раз читає вашу головну сторінку, щоб перевірити відповідь. Галочку або
          натискання кнопки записують разом із перевіркою за повідомленням
          core-ai-processing-notice-v6. Жоден інший AI‑провайдер нічого не отримує від безкоштовної
          перевірки, а питання ставлять щонайбільше один раз на перевірку.
        </p>
        <p>
          AI‑план дій (Basic і Complete) надсилає до Anthropic лише метадані правил цього звіту:
          ідентифікатор і назву правила, розділ, найвищу відкриту серйозність, кількість відкритих
          знахідок, до трьох адрес сторінок без параметрів запиту й фрагментів, рекомендації правила
          й статуси розділів. Уривки доказів, знімки екрана та будь‑що з розділу «Аналітика» (дані
          Google) не надсилаються.
        </p>
        <p>
          У Basic і Complete GEO може надсилати нейтралізований контекст для створення discovery
          questions без назви й домену, а потім окремо ставити прямі питання із назвою або доменом.
          За повідомленням core-ai-processing-notice-v5 кожну отриману відповідь — незалежно від
          того, який провайдер її дав — додатково перевіряють окремим запитом до Anthropic: єдиним
          оцінювачем завжди є <strong>Anthropic</strong>. У цьому запиті передають саму відповідь і
          обмежений набір доказів цієї перевірки — збережені поля профілю та уривки тексту з
          публічних сторінок, які обійшов сканер. За повідомленням core-ai-processing-notice-v6 той
          самий запит також оцінює, яким тоном відповідь описує ваш бізнес; нових даних і нових
          отримувачів це не додає. Тому відповідь OpenAI, Gemini чи Perplexity для такої перевірки
          передається до Anthropic. Перевірка, куплена за повідомленням до v5, цього запиту не
          робить; куплена за v5 робить його без оцінки тону. У Complete UX/Conversion може включати
          обмежені публічні докази: URL, titles, headings, calls to action, links і form
          information. Автоматичне приховування секретів не гарантує видалення всіх персональних
          даних. Уже надісланий провайдеру запит неможливо відкликати.
        </p>
        <p>
          У звіті Basic або Complete власник може також попросити AI‑план дій: короткий
          упорядкований список змін, який Claude від Anthropic складає за цим звітом. Нічого не
          надсилається, доки власник не натисне кнопку. Натискання кнопки надсилає до Anthropic
          домен сайту, статус, оцінку й покриття кожного розділу, а для кожного правила з відкритими
          проблемами надсилаються його назва, серйозність, кількість відкритих проблем, до трьох
          адрес сторінок без параметрів запиту й фрагментів і рекомендації правила. Уривки доказів,
          знімки екрана й трасування не надсилаються, як і будь‑що з розділу «Аналітика» (дані
          Google Search Console і GA4). План зберігається разом зі звітом і видаляється з ним; до
          експорту JSON чи CSV він не входить.
        </p>
        <p>
          Ми не продаємо персональні дані. До рекламних платформ потрапляють лише вимірювання
          переходу з реклами Google і повідомлення про покупку після реклами в ChatGPT, описані в
          розділі 02, і лише якщо ви дозволили аналітику; аудити, звіти та їхні докази рекламним
          партнерам не передаються. Дозволено використовувати лише знеособлені й агреговані
          результати аудитів для покращення правил і якості сервісу без публікації окремого сайту
          або звіту.
        </p>
      </section>
      <section id="privacy-providers" className="legal-section">
        <span className="legal-section__label">06 / ОТРИМУВАЧІ</span>
        <h2>Провайдери та міжнародна обробка</h2>
        <ul>
          <li>
            <strong>Hetzner Online GmbH</strong> — production application, PostgreSQL, приватне
            object storage і backups на інфраструктурі в Німеччині.
          </li>
          <li>
            <strong>Google і Microsoft/Bing</strong> — read‑only integration requests;
            <strong> Google PageSpeed Insights і CrUX</strong> отримують публічний URL або origin
            для performance check у Complete без підключення користувацького Google‑акаунта.
          </li>
          <li>
            <strong>Anthropic</strong> — AI‑провайдер для описаних вище AI‑запитів. Його discovery
            questions виконуються з увімкненим вебпошуком провайдера, прямі запитання — «із закритою
            книгою», і він додатково оцінює кожну відповідь про видимість, зокрема отримані від
            інших провайдерів, разом з описаними вище обмеженими доказами. Retention і processing
            залежать від чинних API terms та налаштувань; ми не обіцяємо zero retention у
            провайдера. Див.{' '}
            <a href="https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data">
              інформацію Anthropic про зберігання комерційних даних
            </a>
            .
          </li>
          <li>
            <strong>OpenAI</strong> — активний AI‑провайдер для запитань про видимість. Кожен запит
            надсилається з <code>store: false</code>; за замовчуванням дані API не використовуються
            для навчання, копія може зберігатися до 30 днів для моніторингу зловживань, і ми не
            обіцяємо zero retention (вебпошук не підпадає під ZDR). Див.{' '}
            <a href="https://developers.openai.com/api/docs/guides/your-data">
              OpenAI API data controls
            </a>{' '}
            і <a href="https://openai.com/policies/privacy-policy/">Privacy Policy OpenAI</a>.
          </li>
          <li>
            <strong>Google (Gemini)</strong> і <strong>Perplexity</strong> — необовʼязкові
            отримувачі. Вони не отримують нічого, доки ви явно не оберете їх перед оплатою; тоді
            вони отримують ті самі запитання про видимість, що й активні провайдери, і жодних
            доказів зі сторінок, а їхні відповіді так само перевіряє Anthropic. Див.{' '}
            <a href="https://ai.google.dev/gemini-api/terms">Gemini API Terms</a> і{' '}
            <a href="https://www.perplexity.ai/hub/legal/privacy-policy">
              Privacy Policy Perplexity
            </a>
            .
          </li>
          <li>
            <strong>Creem</strong> (Armitage Labs OÜ, Rotermanni 14, Tallinn 10111, Естонія) —
            merchant of record і checkout provider. Коли ви починаєте платну покупку, FluxRadar
            передає Creem email вашого акаунта (для попереднього заповнення checkout і квитанції),
            обраний товар і наш checkout reference; решту даних, зокрема дані картки, ви вводите на
            сайті Creem. Див. <a href="https://creem.io/privacy">Creem Privacy Notice</a>.
          </li>
          <li>
            <strong>Resend</strong> — коли transactional email увімкнено, отримує email і вміст
            сервісного листа. Див.{' '}
            <a href="https://resend.com/legal/privacy-policy">Resend Privacy Policy</a>.
          </li>
          <li>
            <strong>Google (Google Analytics 4)</strong> — лише після вашого дозволу аналітики
            обробляє описані вище дані аналітики сайту як наш обробник. Якщо ви прийшли з реклами
            Google, Google Analytics передає в наш акаунт Google Ads вимірювання того, що візит і
            виконані в ньому кроки належать рекламній кампанії. Google Signals, ads personalization
            і remarketing вимкнені; user та event data зберігаються 2 місяці. Див.{' '}
            <a href="https://policies.google.com/technologies/partner-sites">
              як Google використовує дані сайтів, що користуються його сервісами
            </a>
            .
          </li>
          <li>
            <strong>OpenAI (реклама в ChatGPT)</strong> — лише після вашого дозволу аналітики й лише
            для покупки, що сталася після кліку на нашу рекламу в ChatGPT, отримує від нашого
            сервера суму, валюту й тариф замовлення, номер замовлення й час покупки, ідентифікатор
            кліку OpenAI та адресу нашої сторінки повернення з оплати, щоб приписати покупку рекламі
            (вимірювання конверсій реклами). Email та інші контактні дані, IP‑адреса й дані браузера
            не передаються, а скрипт, піксель чи cookies OpenAI на сайті не працюють. Див.{' '}
            <a href="https://openai.com/policies/privacy-policy/">OpenAI Privacy Policy</a>.
          </li>
          <li>
            <strong>Metrilark</strong>, наш власний сервіс вебаналітики, лише після вашого дозволу
            аналітики отримує описану вище статистику сторінок. Браузер звертається до нього напряму
            за адресою in.metrilark.com, тому сервіс отримує й технічні дані будь‑якого вебзапиту,
            зокрема IP‑адресу та версію браузера. Metrilark працює на сервері netcup у Німеччині, а
            його зашифровані резервні копії зберігаються в Hetzner Object Storage, також у
            Німеччині.
          </li>
          <li>
            <strong>Plausible</strong> (Plausible Insights OÜ, Естонія) веде описану вище статистику
            відвідувань без cookies як наш обробник. Дані обробляються й зберігаються лише в ЄС і
            межі ЄС не покидають. Plausible не встановлює cookies, нічого не записує у браузер, не
            стежить за людиною між сайтами, днями чи пристроями й не використовує ці дані для
            реклами. Браузер звертається до Plausible лише через домен fluxradar.net: і скрипт, і
            події проходять через наш сервер. Див.{' '}
            <a href="https://plausible.io/data-policy">Data Policy Plausible</a>.
          </li>
          <li>
            <strong>Sentry</strong> (Functional Software, Inc.) — моніторинг помилок сайту й
            сервісу; дані зберігаються в європейському регіоні Sentry (Німеччина). Sentry отримує
            звіти про помилки: текст помилки та stack trace, версію застосунку, версію браузера й
            операційної системи, адресу сторінки без query‑параметрів разом зі сторінками,
            відкритими раніше під час того самого візиту, і запитами, які надсилала сторінка (адреса
            без query‑параметрів, метод і статус відповіді), а для помилок сервера — назву операції,
            шлях запиту та внутрішні ідентифікатори. Перед надсиланням зі звіту автоматично
            вилучаються email‑адреси, токени й паролі, які в ньому розпізнано. Sentry не встановлює
            cookies і нічого не зберігає в браузері, IP‑адреси не зберігаються, а звіти видаляються
            не пізніше ніж через 90 днів. Див.{' '}
            <a href="https://sentry.io/privacy/">Privacy Policy Sentry</a>.
          </li>
        </ul>
        <p>
          Окремі провайдери можуть обробляти дані за межами вашої країни, зокрема у США, за власними
          умовами й застосовними механізмами передачі. Зверніться до <SupportLink />, якщо потрібна
          інформація про домовленості, застосовні до конкретної обробки.
        </p>
      </section>
      <section id="privacy-retention" className="legal-section">
        <span className="legal-section__label">07 / СТРОКИ</span>
        <h2>Зберігання та видалення</h2>
        <ul>
          <li>Оформлення звітів зберігається, доки ви його не видалите або не видалите акаунт.</li>
          <li>Free і Basic reports — 30 днів від створення scan; Complete reports — 365 днів.</li>
          <li>
            Якщо ви просите безкоштовну перевірку поштою, ми створюємо акаунт без пароля для нової
            адреси. Надсилаємо лише посилання на перевірку та повідомлення про звіт. Якщо посиланням
            так і не скористалися й покупок немає, акаунт з усім вмістом видаляємо через 14 днів.
            Після підтвердження зберігаємо акаунт, доки ви не попросите його видалити. Щоб кожен
            сайт отримав одну безкоштовну перевірку, ми записуємо адресу перевіреного сайту й
            зберігаємо її після видалення акаунта.
          </li>
          <li>
            Акаунт, створений лише за email для купівлі звіту, видаляється з усім вмістом через 14
            днів, якщо з нього нічого не купили й адресу так і не підтвердили посиланням для входу
            чи через Google.
          </li>
          <li>
            Профілі, конфігурації й інтеграції зберігаються до видалення користувачем або акаунта,
            якщо коротший строк не встановлено для конкретного report artifact.
          </li>
          <li>
            Звичайні application і security logs — до 30 днів. Записи конкретного security incident,
            fraud investigation, legal obligation або спору можуть зберігатися до його завершення.
          </li>
          <li>Звіти про помилки в Sentry — до 90 днів.</li>
          <li>
            Ідентифікатор кліку з реклами в ChatGPT — до 30 днів на вашому пристрої; на нашому
            сервері — доки покупку не повідомлено OpenAI, і не довше 30 днів від початку оплати.
          </li>
          <li>
            Статистика сторінок у Metrilark: окремі перегляди до 13 місяців і зведені підсумки до 25
            місяців у його базі даних. Видалені дані або дані, строк зберігання яких минув, можуть
            залишатися в його зашифрованих резервних копіях ще до 35 днів.
          </li>
          <li>
            Зведена статистика відвідувань зберігається у Plausible, доки FluxRadar ним
            користується, і ми видаляємо її, коли припиняємо користуватися сервісом або на запит. У
            ній немає ні IP‑адрес, ні cookies, ні ідентифікаторів, тому пов’язати її з людиною
            неможливо.
          </li>
          <li>
            Незв’язані або відхилені payment events можуть видалятися через 30 днів. Пов’язані
            purchase records зберігаються стільки, скільки потрібно для договору, бухгалтерських,
            податкових, fraud і dispute obligations.
          </li>
        </ul>
        <p>
          Після підтвердженого запиту на видалення акаунта ми видаляємо пов’язані профілі, токени,
          активні сесії, звіти, оформлення звітів та AI records протягом 30 днів, крім мінімальних
          записів, які необхідні за законом або для fraud/dispute defense. Власні backups FluxRadar
          у Hetzner перезаписуються або видаляються протягом 30 днів. Дані в Creem, email‑провайдера
          чи іншого незалежного провайдера підпорядковуються його власним строкам і правовим
          обов’язкам.
        </p>
      </section>
      <section id="privacy-cookies" className="legal-section">
        <span className="legal-section__label">08 / COOKIES</span>
        <h2>Cookies і browser storage</h2>
        <p>
          Необхідні засоби зберігання підтримують вхід, checkout recovery і ваш вибір cookies;
          preference storage запам’ятовує мову лише після дозволу. З вашого дозволу FluxRadar також
          завантажує Google Analytics 4. До дозволу вона не запускається, а відкликання зупиняє її й
          видаляє її cookies. Google Signals, ads personalization і remarketing вимкнені, а user та
          event data зберігаються 2 місяці. Google Analytics також вимірює, чи прийшов візит з
          реклами Google, і повідомляє про це Google Ads; рекламного тега Google Ads та інших
          рекламних trackers FluxRadar не завантажує. Той самий дозвіл також зберігає на пристрої
          ідентифікатор кліку OpenAI до 30 днів, якщо ви прийшли з реклами в ChatGPT; про покупку
          OpenAI повідомляє наш сервер, а не скрипт на сайті. Той самий дозвіл також завантажує на
          публічних сторінках Metrilark, наш власний сервіс вебаналітики; він не встановлює cookies
          і нічого не записує у браузер, а відкликання його зупиняє. Окремо від цього вибору працює
          Plausible: статистику відвідувань без cookies ми ведемо для всіх, бо вона нічого не
          зберігає у браузері, тож вимикати її в налаштуваннях cookies нема чого. Як заперечити
          проти неї, сказано в Політиці cookies. Повний перелік, строки й керування наведено в{' '}
          <a href="/uk/cookies">Політиці cookies</a>.
        </p>
      </section>
      <section id="privacy-rights" className="legal-section">
        <span className="legal-section__label">09 / ВАШІ ПРАВА</span>
        <h2>Доступ, виправлення, заперечення та видалення</h2>
        <p>
          Ви можете від’єднати інтеграцію, видалити browser preferences або звернутися до{' '}
          <SupportLink /> щодо доступу, виправлення, portable copy, обмеження, заперечення чи
          видалення даних. Ми можемо перевірити, що запит стосується вашого акаунта. Залежно від
          застосовного закону ви також можете відкликати згоду там, де вона є правовою підставою, та
          подати скаргу до компетентного органу із захисту даних.
        </p>
        <p>
          Ми оновлюємо цю Політику й дату набрання чинності, коли змінюється обробка, та надаємо
          повідомлення про суттєві зміни, якщо це потрібно. Українська версія є юридично
          пріоритетною; переклади надаються для зручності.
        </p>
      </section>
    </article>
  );
}

function EnglishPrivacy(): JSX.Element {
  return (
    <article className="legal-document" lang="en">
      <EffectiveNotice
        language="en"
        documentName="Privacy Policy for FluxRadar, provided under the FluxLab trade name."
        effectiveOn={PRIVACY_EFFECTIVE}
      />
      <p>
        We now also count visits to public pages with Metrilark, our own analytics service, if you
        allow analytics.
      </p>
      <section id="privacy-controller" className="legal-section">
        <span className="legal-section__label">01 / CONTROLLER</span>
        <h2>Who is responsible for data</h2>
        <p>
          The controller of personal data in FluxRadar is Pavlenko Andrii Volodymyrovich, a
          Ukrainian individual entrepreneur trading as FluxLab. Use the contact details below for
          privacy questions, rights requests or account deletion.
        </p>
        <OperatorDetails language="en" />
      </section>
      <section id="privacy-data" className="legal-section">
        <span className="legal-section__label">02 / DATA</span>
        <h2>Data we handle</h2>
        <ul>
          <li>
            <strong>Account and support:</strong> email, password hash, verification and reset
            records, sign-in sessions, service-email delivery and support messages. We send only
            operational account, report-access and security messages, not marketing email.
          </li>
          <li>
            <strong>Profiles and audits:</strong> domain, name, industry, description, products or
            services, region, languages, audience, competitor names, crawl configuration, fetched
            public pages and technical signals, findings, scores, evidence, AI inputs and responses
            and exports. Competitor names are matched against this account's own AI answers on our
            servers only; they are never sent to an AI provider.
          </li>
          <li>
            <strong>Report branding:</strong> the logo, display name, colour and contact line you
            add for reports to your own clients.
          </li>
          <li>
            <strong>Integrations:</strong> encrypted Google or Bing access and refresh tokens,
            scopes, selected properties and data read for a requested feature. Google data can
            include URLs, search queries, clicks, impressions, CTR, positions and aggregate
            Analytics metrics.
          </li>
          <li>
            <strong>Purchases:</strong> Creem checkout, order and customer identifiers, product,
            amount, currency, tax, discount, payment, refund and dispute status. Webhooks can
            contain buyer name, email, country and other buyer details. Card entry happens on the
            Creem checkout page; FluxRadar does not store the full card number.
          </li>
          <li>
            <strong>Security and operations:</strong> IP address, request/error data and rate-limit
            records used to protect accounts, prevent repeated free checks and diagnose failures.
            Error reports from the site and the service go to Sentry (section 06).
          </li>
          <li>
            <strong>Site analytics, only if you allow it:</strong> pages viewed on fluxradar.net
            (without query strings or check identifiers), the referring site, an approximate
            location Google derives from your IP address, device and browser type, and product steps
            — sign-up and sign-in, starting a check, a finished check, viewing a report, choosing or
            changing a plan, starting checkout and a completed purchase (plan and price). Google
            Analytics keeps a random identifier in the <code>_ga</code> cookies. If you arrived from
            a Google search ad, the address of the page you landed on also carries Google’s click
            identifier (<code>gclid</code>), and Google Analytics reports to Google Ads that the
            visit and the steps in it came from that ad. If you arrived from an ad in ChatGPT,
            OpenAI’s click identifier (<code>oppref</code>) from the address you landed on is kept
            on your device for up to 30 days and passed to our server when you start a paid
            checkout; if the payment is confirmed, our server reports the order’s amount, currency,
            plan, order number and time of purchase to OpenAI with that identifier, so the ad can be
            credited with the purchase.
          </li>
          <li>
            <strong>Metrilark page statistics, only if you allow analytics:</strong> the address of
            the public page viewed on fluxradar.net (of the query string, only the campaign
            parameters <code>utm_*</code> and <code>ref</code>), the domain of the referring site,
            the time of the visit, how long the page was visible, and the browser, operating system
            and device type. Pages of your account and your reports are not counted. Metrilark sets
            no cookies and writes nothing to your browser. It uses your IP address and user agent in
            memory to compute a visitor identifier that changes every day and to limit the rate of
            requests, and stores neither the IP address nor the full user agent.
          </li>
          <li>
            <strong>Cookieless visit statistics, for every visitor:</strong> the page viewed on
            fluxradar.net (without query strings or check identifiers), the referring site, the
            country, region and city derived from your IP address, the device type, browser,
            operating system and screen size, and the time on the page and how far down it you
            scrolled. Eight product steps are counted the same way: a completed registration, a
            request for a free check, a free check link requested by email, the start of a free
            check, a view of a completed or partial free report, a click on an upgrade button, the
            start of a live checkout, and a completed live purchase. Each one is sent as the name of
            the step and the page it happened on, with the same visit details as a page view. There
            are no parameters of any kind: not the plan, not the price, not whether you were signed
            in, nothing about you. Plausible keeps these statistics (section 06). It asks for no
            consent because it sets no cookies and writes nothing to your browser. It needs your IP
            address and user agent only to compute a daily identifier as a salted hash, and the salt
            itself is destroyed every 24 hours; neither the IP address nor the user agent is stored.
            The Google click identifier is never passed to Plausible.
          </li>
        </ul>
        <p>
          A public page or supplied context can contain personal data. Do not provide passwords,
          confidential information, special-category or sensitive data, or another person’s data
          unless you have a lawful basis to disclose and process it.
        </p>
      </section>
      <section id="privacy-google" className="legal-section">
        <span className="legal-section__label">03 / GOOGLE</span>
        <h2>Connected Google account data</h2>
        <p>
          Connecting Google gives FluxRadar read-only Search Console and Google Analytics access
          within the <code>webmasters.readonly</code> and <code>analytics.readonly</code> scopes. We
          use selected property data only for requested audit and report features, and do not sell
          it or use it for advertising, credit decisions or general-purpose AI model training. Our
          use of Google API data is subject to the{' '}
          <a href="https://developers.google.com/terms/api-services-user-data-policy">
            Google API Services User Data Policy
          </a>
          , including its Limited Use requirements.
        </p>
        <p>
          Search Console and Analytics data is shown in your reports and integration settings and is
          not sent to an AI provider; Google OAuth tokens are never sent to an AI provider either.
          The data read is kept with the report it was read for, for the report retention period
          described below. Disconnecting Google deletes the stored tokens.
        </p>
      </section>
      <section id="privacy-security" className="legal-section">
        <span className="legal-section__label">04 / SECURITY</span>
        <h2>How we protect Google user data</h2>
        <ul>
          <li>
            <strong>Encryption in transit:</strong> the FluxRadar site and API are served only over
            HTTPS with HSTS, and FluxRadar calls Google APIs only over HTTPS.
          </li>
          <li>
            <strong>Encrypted tokens:</strong> Google OAuth access and refresh tokens are encrypted
            at rest with AES-256-GCM under a dedicated key that is kept in server secrets, not in
            the database. Tokens are never sent to your browser or to an AI provider.
          </li>
          <li>
            <strong>Least privilege:</strong> FluxRadar requests only the read-only{' '}
            <code>webmasters.readonly</code> and <code>analytics.readonly</code> scopes and cannot
            change or delete anything in your Google account. From Google Analytics it reads the
            list of properties you can access and aggregate totals for the property you select —
            users, sessions, page views, events and key events; it does not read data about
            individual visitors.
          </li>
          <li>
            <strong>Access control:</strong> Google data is available only to the account that
            connected Google, and every request is checked against that account. Session cookies are
            HttpOnly and Secure; only a SHA-256 hash of the session token and a bcrypt hash of the
            password are stored. The OAuth flow is protected by a single-use, expiring state value.
          </li>
          <li>
            <strong>Infrastructure:</strong> the database is not reachable from the Internet, report
            files are kept in a private storage bucket, and database backups are encrypted with
            AES-256-GCM before they leave the server. Administrative access to production systems is
            limited to the operator.
          </li>
        </ul>
        <p>
          If a security incident affects Google user data, we contain it, rotate the affected
          credentials and notify affected users and, where the law requires, the competent
          authorities. You can remove FluxRadar’s access at any time in FluxRadar or in your{' '}
          <a href="https://myaccount.google.com/connections">Google Account connections</a>.
        </p>
      </section>
      <section id="privacy-use" className="legal-section">
        <span className="legal-section__label">05 / PURPOSE</span>
        <h2>Why and on what basis we use data</h2>
        <p>
          Account, profile, audit, purchase and integration data is used to authenticate you,
          perform the selected check, build a private report, send service messages and provide
          support. Processing objectively necessary for a chosen core feature is based on
          performance of the service contract. Security, abuse prevention and protection of rights
          serve our legitimate interests, subject to user rights; some records are kept to meet a
          legal obligation. Optional browser storage and site analytics rely on your consent, which
          you give and withdraw in cookie settings; we use site analytics only to understand which
          pages and steps help visitors and where they stop.
        </p>
        <p>
          The cookieless visit statistics Plausible keeps rely on our legitimate interest under GDPR
          Article 6(1)(f) rather than on consent: we want to know how many visits there are and
          which pages get read, and aggregate measurements with no cookies and no stored identifier
          are enough for that. You can object to this processing, and the{' '}
          <a href="/cookies">Cookie Policy</a> explains how.
        </p>
        <p>
          Paid audits include the applicable AI analysis: Basic includes AI SEO / GEO, and Complete
          includes AI SEO / GEO and UX/Conversion. Before payment and launch, a prominent disclaimer
          names the active providers and explains the transfer of public pages and supplied project
          context. At this Policy’s effective date the visibility questions go to{' '}
          <strong>Anthropic</strong> and <strong>OpenAI</strong>: each answers the discovery
          questions with its own web search enabled, while the direct questions naming the brand or
          the domain are asked closed-book, with no web search and no other tools. UX/Conversion and
          the AI Action Plan go to Anthropic only. <strong>Google (Gemini)</strong> and{' '}
          <strong>Perplexity</strong> are an opt-in choice made before purchase: they receive
          nothing at all unless you select them for a particular audit, and that choice is stored
          with it. Account details, payment data, the full card number and Google/Bing tokens are
          not AI inputs.
        </p>
        <p>
          The Free homepage check asks <strong>Anthropic</strong> one closed-book question that
          names your business or domain, with no web search and no other tools, and Anthropic then
          checks that answer in a separate request against a bounded snapshot of this check: the
          profile fields you saved and text from your homepage. The box for it on the scan form is
          ticked by default. If you untick it, the Free check sends nothing to an AI provider. You
          can also add that answer later from the finished report, with a button shown beside this
          same disclosure; FluxRadar then reads your homepage again to check the answer. The tick or
          the button press is recorded with the check under the core-ai-processing-notice-v6
          disclosure. No other AI provider receives anything from a Free check, and the question is
          asked at most once per check.
        </p>
        <p>
          The AI Action Plan (Basic and Complete) sends Anthropic the report’s rule metadata only:
          the rule id and title, the section, the highest open severity, the number of open
          findings, up to three page addresses with query and fragment removed, the rule’s
          recommendations and the section statuses. It never sends evidence excerpts, screenshots,
          or anything from the Analytics section, which is Google data.
        </p>
        <p>
          On Basic and Complete, GEO can send neutralized context to generate discovery questions
          without the name or domain, then separately ask direct questions that include the name or
          the domain. Under the core-ai-processing-notice-v5 disclosure each answer received —
          whichever provider produced it — is then checked in a further request to{' '}
          <strong>Anthropic</strong>, which is always the sole judge; that request carries that one
          answer and a bounded set of this audit’s own evidence: the profile fields you saved and
          excerpts of text from the public pages the crawl read. Under the
          core-ai-processing-notice-v6 disclosure the same request also judges the tone in which the
          answer describes the business; it adds no data and no recipient. An answer from OpenAI,
          Gemini or Perplexity is therefore transferred to Anthropic for that check. An audit bought
          under a notice earlier than v5 does not make that request; one bought under v5 makes it
          without the tone judgement. On Complete, UX/Conversion can include limited public evidence
          such as URLs, titles, headings, calls to action, links and form information. Automated
          secret redaction cannot guarantee removal of all personal data. A request already sent to
          a provider cannot be recalled.
        </p>
        <p>
          On a Basic or Complete report the owner may also ask for an AI Action Plan: a short,
          ordered list of changes that Anthropic’s Claude writes from that report. Nothing is sent
          until the owner presses the button. Pressing it sends Anthropic the site’s domain, each
          section’s status, score and coverage, and for each rule with open issues its name,
          severity, number of open issues, up to three page addresses without query strings or
          fragments, and the rule’s recommendations. Evidence excerpts, screenshots and traces are
          not sent, and neither is anything from the Analytics section (Google Search Console and
          GA4 data). The plan is kept with the report and deleted with it; it is not part of the
          JSON or CSV export.
        </p>
        <p>
          We do not sell personal data. The only things that reach advertising platforms are the
          Google Ads click measurement and the ChatGPT ad purchase report described in section 02,
          and only if you allow analytics; audits, reports and their evidence are never shared with
          advertising partners. We may use only anonymized and aggregated audit results to improve
          service rules and quality, without publishing an individual site or report.
        </p>
      </section>
      <section id="privacy-providers" className="legal-section">
        <span className="legal-section__label">06 / RECIPIENTS</span>
        <h2>Providers and international processing</h2>
        <ul>
          <li>
            <strong>Hetzner Online GmbH</strong> hosts the production application, PostgreSQL,
            private object storage and backups on infrastructure in Germany.
          </li>
          <li>
            <strong>Google and Microsoft/Bing</strong> receive read-only integration requests;
            <strong> Google PageSpeed Insights and CrUX</strong> receive a public URL or origin for
            Complete performance checks without a connected user Google account.
          </li>
          <li>
            <strong>Anthropic</strong> is an AI provider for the AI requests described above. Its
            discovery questions run with the provider’s web search turned on and its direct
            questions run closed-book, and it additionally judges every visibility answer, including
            the ones the other providers produced, against the bounded evidence described above.
            Retention and processing depend on applicable API terms and settings; we do not promise
            zero provider retention. See{' '}
            <a href="https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data">
              Anthropic’s commercial retention information
            </a>
            .
          </li>
          <li>
            <strong>OpenAI</strong> is an active AI provider for the visibility questions. Every
            request is sent with <code>store: false</code>; by default API inputs are not used for
            training, an abuse-monitoring copy may be kept for up to 30 days, and we do not promise
            zero provider retention (web search is not ZDR-eligible). See{' '}
            <a href="https://developers.openai.com/api/docs/guides/your-data">
              OpenAI API data controls
            </a>{' '}
            and <a href="https://openai.com/policies/privacy-policy/">OpenAI Privacy Policy</a>.
          </li>
          <li>
            <strong>Google (Gemini)</strong> and <strong>Perplexity</strong> are opt-in recipients.
            They receive nothing unless you select them before purchase; when you do, they receive
            the same visibility questions the active providers receive and no page evidence, and
            their answers are judged by Anthropic in the same way. See the{' '}
            <a href="https://ai.google.dev/gemini-api/terms">Gemini API Terms</a> and the{' '}
            <a href="https://www.perplexity.ai/hub/legal/privacy-policy">
              Perplexity Privacy Policy
            </a>
            .
          </li>
          <li>
            <strong>Creem</strong> (Armitage Labs OÜ, Rotermanni 14, Tallinn 10111, Estonia) is the
            merchant of record and checkout provider. When you start a paid purchase, FluxRadar
            sends Creem your account email (to pre-fill the checkout and address the receipt), the
            product you chose and our checkout reference; everything else, including card details,
            you enter on Creem’s site. See the{' '}
            <a href="https://creem.io/privacy">Creem Privacy Notice</a>.
          </li>
          <li>
            <strong>Resend</strong>, when transactional email is enabled, receives the recipient
            email and service-message content. See the{' '}
            <a href="https://resend.com/legal/privacy-policy">Resend Privacy Policy</a>.
          </li>
          <li>
            <strong>Google (Google Analytics 4)</strong>, only after you allow analytics, processes
            the site-analytics data above as our processor. If you arrived from a Google ad, Google
            Analytics passes to our Google Ads account the measurement that the visit and the steps
            in it belong to the ad campaign. Google Signals, ads personalization and remarketing are
            disabled; user and event data are kept for 2 months. See{' '}
            <a href="https://policies.google.com/technologies/partner-sites">
              how Google uses information from sites that use its services
            </a>
            .
          </li>
          <li>
            <strong>OpenAI (ads in ChatGPT)</strong>, only after you allow analytics and only for a
            purchase that followed a click on our ad in ChatGPT, receives from our server the
            order’s amount, currency and plan, an order number and the time of purchase, OpenAI’s
            click identifier and the address of our checkout return page, so the ad can be credited
            with the purchase (ad conversion measurement). No email or other contact details, IP
            address or browser details are sent, and no OpenAI script, pixel or cookie runs on the
            site. See the{' '}
            <a href="https://openai.com/policies/privacy-policy/">OpenAI Privacy Policy</a>.
          </li>
          <li>
            <strong>Metrilark</strong>, our own web analytics service, only after you allow
            analytics, receives the page statistics described above. Your browser contacts it
            directly at in.metrilark.com, so it also receives the technical data of any web request,
            including your IP address and browser version. It runs on a netcup server in Germany,
            and its encrypted backups are stored in Hetzner Object Storage, also in Germany.
          </li>
          <li>
            <strong>Plausible</strong> (Plausible Insights OÜ, Estonia) keeps the cookieless visit
            statistics described above as our processor. The data is processed and stored in the EU
            only and does not leave it. Plausible sets no cookies, writes nothing to the browser,
            does not follow a person across sites, days or devices, and does not use this data for
            advertising. The browser only ever contacts Plausible through the fluxradar.net domain:
            both the script and the events pass through our own server. See the{' '}
            <a href="https://plausible.io/data-policy">Plausible Data Policy</a>.
          </li>
          <li>
            <strong>Sentry</strong> (Functional Software, Inc.) provides error monitoring for the
            site and the service, with data stored in Sentry’s EU region (Germany). It receives
            error reports: the error message and stack trace, the app release, the browser and
            operating-system version, the page address without query parameters together with the
            pages opened earlier in the same visit and the requests the page made (addresses without
            query parameters, method and response status), and, for server errors, the operation,
            the request path and internal identifiers. Before a report is sent, the email addresses,
            tokens and passwords recognised in it are removed automatically. Sentry sets no cookies
            and stores nothing in the browser, IP addresses are not stored, and reports are kept for
            up to 90 days. See the <a href="https://sentry.io/privacy/">Sentry Privacy Policy</a>.
          </li>
        </ul>
        <p>
          Some providers may process data outside your country, including in the United States,
          under their terms and applicable transfer mechanisms. Contact <SupportLink /> for details
          about arrangements applicable to a particular processing activity.
        </p>
      </section>
      <section id="privacy-retention" className="legal-section">
        <span className="legal-section__label">07 / RETENTION</span>
        <h2>Storage and deletion</h2>
        <ul>
          <li>Report branding is kept until you delete it or delete the account.</li>
          <li>Free and Basic reports: 30 days from scan creation; Complete reports: 365 days.</li>
          <li>
            When you request a free check by email, we create a passwordless account for a new
            address. We use the address only for the check link and report messages. If the link is
            never used and there are no purchases, we delete the account and all its contents after
            14 days. Once confirmed, the account is kept until you request deletion. We record the
            checked site’s address and keep it after account deletion so each site gets one free
            check.
          </li>
          <li>
            An account created from an email alone, to buy a report, is deleted with everything in
            it after 14 days if nothing was bought with it and the address was never confirmed by a
            sign-in link or Google.
          </li>
          <li>
            Profiles, configurations and integrations remain until deleted by the user or with the
            account, unless a shorter period applies to a particular report artifact.
          </li>
          <li>
            Ordinary application and security logs: up to 30 days. Records of an active security
            incident, fraud investigation, legal obligation or dispute may remain until resolved.
          </li>
          <li>Error reports in Sentry: up to 90 days.</li>
          <li>
            The ChatGPT ad click identifier: up to 30 days on your device; on our server until the
            purchase is reported to OpenAI, and no longer than 30 days from the start of the
            checkout.
          </li>
          <li>
            Metrilark page statistics: individual page views up to 13 months and aggregated counts
            up to 25 months in its database. Deleted or expired data can remain in its encrypted
            backups for up to 35 days more.
          </li>
          <li>
            The aggregated visit statistics stay in Plausible for as long as FluxRadar uses it, and
            we delete them when we stop using the service or on request. They hold no IP addresses,
            no cookies and no identifiers, so they cannot be tied to a person.
          </li>
          <li>
            Unlinked or rejected payment events may be removed after 30 days. Linked purchase
            records remain as needed for contract, accounting, tax, fraud and dispute obligations.
          </li>
        </ul>
        <p>
          After a verified account-deletion request, we remove linked profiles, tokens, active
          sessions, reports, report branding and AI records within 30 days, except minimal records
          required by law or for fraud/dispute defense. FluxRadar’s own backups at Hetzner are
          overwritten or deleted within 30 days. Creem, email-provider and other independent
          provider records follow their own retention and legal obligations.
        </p>
      </section>
      <section id="privacy-cookies" className="legal-section">
        <span className="legal-section__label">08 / COOKIES</span>
        <h2>Cookies and browser storage</h2>
        <p>
          Necessary storage supports sign-in, checkout recovery and the cookie choice; preference
          storage remembers language only after permission. With your permission FluxRadar also
          loads Google Analytics 4. It does not start before you allow it, and withdrawing stops it
          and deletes its cookies. Google Signals, ads personalization and remarketing are disabled,
          and user and event data are kept for 2 months. Google Analytics also measures whether a
          visit came from a Google Ads click and reports that to Google Ads; FluxRadar loads no
          Google Ads tag and no other advertising tracker. The same permission also keeps OpenAI’s
          ad click identifier on the device for up to 30 days when you arrive from an ad in ChatGPT;
          the purchase is reported to OpenAI by our server, not by a script on the site. The same
          permission also loads Metrilark, our own web analytics service, on public pages; it sets
          no cookies and writes nothing to your browser, and withdrawing stops it. Plausible works
          independently of that choice: we keep its cookieless visit statistics for everyone,
          because it stores nothing in the browser and so there is nothing for cookie settings to
          switch off. The Cookie Policy explains how to object to it. See the full inventory,
          durations and controls in the <a href="/cookies">Cookie Policy</a>.
        </p>
      </section>
      <section id="privacy-rights" className="legal-section">
        <span className="legal-section__label">09 / YOUR RIGHTS</span>
        <h2>Access, correction, objection and deletion</h2>
        <p>
          You can disconnect an integration, remove browser preferences or contact <SupportLink />
          for access, correction, a portable copy, restriction, objection or deletion. We may verify
          that a request concerns your account. Depending on applicable law, you may also withdraw
          consent where it is the legal basis and complain to a competent data-protection authority.
        </p>
        <p>
          We update this Policy and its effective date when processing changes and provide notice of
          material changes where required. The Ukrainian version controls; translations are for
          convenience.
        </p>
      </section>
    </article>
  );
}
