import type { JSX } from 'react';

import { GA_MEASUREMENT_ID } from '../analytics-config';
import { CookieSettingsButton } from '../CookieConsent';
import { RussianCookiePolicy } from './CookiePolicy.ru';
import type { Language } from '../i18n';
import { EffectiveNotice, OperatorDetails, SupportLink, type EffectiveDate } from './SharedLegal';

/**
 * 29 December 2026: Metrilark, the owner's own analytics, joined the analytics
 * category: public pages only, never without consent, no cookie and no storage
 * (apps/web/src/metrilark.ts). Section 03 gains no row.
 *
 * 16 December 2026: Adds the cookieless count of free-check email link requests.
 *
 * 13 December 2026 (effective date deliberately kept at 1 December 2026):
 * added Free check starts, Free report views, upgrade clicks
 * and live checkout starts to the cookieless counter disclosure.
 *
 * 1 December 2026: the analytics category grew to cover ads in ChatGPT. With
 * analytics allowed, a visit from one keeps OpenAI's click identifier (oppref)
 * in localStorage under fluxradar.chatgptAdClick for up to 30 days — a new row
 * in section 03 — and a confirmed purchase is reported to OpenAI by the API,
 * server to server (section 04). No OpenAI script, pixel or cookie runs on the
 * site, and withdrawing analytics deletes the stored identifier (section 07).
 *
 * 2 November 2026: section 05 grew by three counters. Besides page views, the
 * cookieless count now counts a completed registration, a free check requested
 * and a completed purchase, each as a bare count of that step against the
 * cleaned page it happened on, with no parameter of any kind. Nothing about the
 * three consent categories changed, and nothing about this document's own
 * subject changed either: a counter still sets no cookie and writes no storage
 * key, so the inventory in section 03 gains no row, the lawful basis stays
 * legitimate interest, and the opt-out in section 07 covers the counters along
 * with the page views because it switches off the tracker and not one event.
 *
 * 28 October 2026: Plausible (Plausible Insights OÜ, Estonia) joined as a
 * cookieless visit count that runs for every visitor, and it sits OUTSIDE the
 * three consent categories rather than inside the analytics one, because it
 * leaves nothing in the browser for a cookie choice to switch off. Section 05
 * is its own; Creem moved to 06 and the controls to 07. The inventory in
 * section 03 gained no row, and that is the point of the section: Plausible
 * sets no cookie and writes no storage key, and the one device key named after
 * it, localStorage.plausible_ignore, is written by the visitor and only read.
 * Its lawful basis is legitimate interest rather than consent, so the way to
 * refuse it is the documented per-browser opt-out in section 07 and not the
 * cookie settings button, which is unchanged and still covers preferences and
 * analytics alone. What Plausible is told is what apps/web/src/plausible.ts and
 * public/blog/blog.js send, and the Google Ads click identifier below is not
 * part of it.
 *
 * 27 October 2026: the analytics category grew to cover Google Ads. The address
 * of the page a visit lands on now carries the Google Ads click identifier when
 * the visit came from an ad, and Google Analytics reports to Google Ads which
 * visits and which sign-ups and purchases the ad produced. The previous date,
 * 19 October 2026, grew the measured product steps to the GA4 funnel: starting
 * a check (free or paid), a finished check, viewing a report and choosing or
 * changing a plan joined sign-up, checkout and purchase. Before that,
 * 28 September 2026 made the third-party checkout Creem's hosted redirect
 * page, which loads no provider script on fluxradar.net, and
 * 21 September 2026 added the analytics category and Google Analytics 4.
 */
const COOKIES_EFFECTIVE: EffectiveDate = {
  uk: '29 грудня 2026 року',
  en: '29 December 2026',
  ru: '29 декабря 2026 года',
};

/** The second cookie gtag sets is named after the stream, so the inventory names it exactly. */
const GA_SESSION_COOKIE = `_ga_${GA_MEASUREMENT_ID.replace(/^G-/, '')}`;

export function CookiePolicy({ language }: { readonly language: Language }): JSX.Element {
  if (language === 'uk') return <UkrainianCookiePolicy />;
  if (language === 'ru')
    return (
      <RussianCookiePolicy effectiveOn={COOKIES_EFFECTIVE} sessionCookie={GA_SESSION_COOKIE} />
    );
  return <EnglishCookiePolicy />;
}

function UkrainianCookiePolicy(): JSX.Element {
  return (
    <article className="legal-document" lang="uk">
      <EffectiveNotice
        language="uk"
        documentName="Політика cookies і browser storage для FluxRadar, що надається під найменуванням FluxLab."
        effectiveOn={COOKIES_EFFECTIVE}
      />
      <p>
        Тепер, якщо ви дозволите аналітику, ми також рахуємо відвідування публічних сторінок через
        Metrilark, наш власний сервіс аналітики.
      </p>
      <section id="cookies-controller" className="legal-section">
        <span className="legal-section__label">01 / ХТО ВІДПОВІДАЄ</span>
        <h2>Оператор і сфера дії</h2>
        <p>
          Ця Політика пояснює, які cookies та browser storage використовує FluxRadar на
          fluxradar.net, навіщо вони потрібні, скільки зберігаються і як ними керувати. Оператором
          сервісу є:
        </p>
        <OperatorDetails language="uk" />
      </section>
      <section id="cookies-categories" className="legal-section">
        <span className="legal-section__label">02 / КАТЕГОРІЇ</span>
        <h2>Необхідне, preferences та аналітика</h2>
        <p>
          Необхідні cookies і storage забезпечують вхід, безпеку, відновлення checkout та збереження
          самого вибору cookies. Вони працюють без окремої згоди, бо без них відповідна функція не
          може працювати належно.
        </p>
        <p>
          Дві інші категорії необов’язкові. «Прийняти все» дозволяє обидві, а «Лише необхідне»
          вимикає їх одним натисканням. «Налаштувати» відкриває окремі параметри та кнопку «Зберегти
          вибір». До вашого рішення необов’язкове сховище й аналітика не діють. Preferences
          запам’ятовують мову інтерфейсу. Аналітика завантажує Google Analytics 4 і Metrilark, див.
          розділ 04; сюди входить і вимірювання того, чи прийшов ваш візит з реклами Google, а якщо
          ви прийшли з реклами в ChatGPT, то й збереження її ідентифікатора кліку, щоб приписати їй
          покупку. FluxRadar не веде remarketing, не персоналізує рекламу й не вмикає Google
          Signals.
        </p>
        <p>
          Поза цими категоріями ми рахуємо відвідування без cookies через Plausible, див. розділ 05.
          Ця статистика не потрапляє до вибору вище, бо не зберігає у вашому браузері нічого, що
          потім можна прочитати, тож вимикати в налаштуваннях cookies нема чого. Її правова підстава
          не згода, а наш законний інтерес, і заперечити проти неї можна так, як описано в розділі
          07.
        </p>
      </section>
      <section id="cookies-inventory" className="legal-section">
        <span className="legal-section__label">03 / РЕЄСТР</span>
        <h2>Що саме зберігається</h2>
        <div className="legal-storage-table" role="region" aria-label="Реєстр cookies і storage">
          <table>
            <thead>
              <tr>
                <th>Назва</th>
                <th>Тип і мета</th>
                <th>Строк</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <code>fluxradar_session</code>
                </td>
                <td>Необхідний HTTP-only cookie для автентифікації та захисту акаунта.</td>
                <td>
                  До закриття browser session. Серверна сесія в будь-якому разі спливає не пізніше
                  ніж через 7 днів.
                </td>
              </tr>
              <tr>
                <td>
                  <code>fluxradar.pendingCheckout</code>
                </td>
                <td>
                  Необхідний localStorage: прив’язує поточний checkout до акаунта і дозволяє
                  відновити підтвердження платежу після reload або повернення зі сторінки checkout
                  Creem.
                </td>
                <td>До підтвердження, скасування або очищення поточного checkout.</td>
              </tr>
              <tr>
                <td>
                  <code>fluxradar.cookieConsent</code>
                </td>
                <td>Необхідний localStorage: записує ваш вибір щодо preferences і аналітики.</td>
                <td>180 днів, після чого вибір запитується знову.</td>
              </tr>
              <tr>
                <td>
                  <code>fluxradar.verifyBannerHidden</code>
                </td>
                <td>
                  Необхідний sessionStorage: запам’ятовує, що ви сховали повідомлення «підтвердьте
                  email», і зберігає ідентифікатор акаунта, який його сховав.
                </td>
                <td>До закриття вкладки або сеансу браузера.</td>
              </tr>
              <tr>
                <td>
                  <code>fluxradar.language</code>
                </td>
                <td>Необов’язковий localStorage: запам’ятовує мову інтерфейсу на пристрої.</td>
                <td>До відкликання дозволу, очищення browser storage або зміни зберігання.</td>
              </tr>
              <tr>
                <td>
                  <code>_ga</code>
                </td>
                <td>
                  Необов’язковий cookie Google Analytics 4 після дозволу аналітики: випадковий
                  ідентифікатор, що відрізняє відвідувачів.
                </td>
                <td>
                  До 180 днів від останнього візиту. Видаляється, щойно ви відкликаєте аналітику,
                  або під час наступного візиту після того, як дозвіл сплив.
                </td>
              </tr>
              <tr>
                <td>
                  <code>{GA_SESSION_COOKIE}</code>
                </td>
                <td>
                  Необов’язковий cookie Google Analytics 4 після дозволу аналітики: стан поточного
                  візиту.
                </td>
                <td>
                  Так само, як <code>_ga</code>.
                </td>
              </tr>
              <tr>
                <td>
                  <code>fluxradar.chatgptAdClick</code>
                </td>
                <td>
                  Необов’язковий localStorage після дозволу аналітики, лише якщо ви прийшли з
                  реклами в ChatGPT: ідентифікатор кліку OpenAI (oppref), щоб приписати рекламі
                  покупку.
                </td>
                <td>
                  До 30 днів від кліку. Видаляється, щойно ви відкликаєте аналітику або дозвіл
                  спливає.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section id="cookies-analytics" className="legal-section">
        <span className="legal-section__label">04 / GOOGLE ANALYTICS</span>
        <h2>Аналітика сайту</h2>
        <p>
          Google Analytics 4 не завантажується, доки ви не дозволите аналітику: до цього браузер
          навіть не звертається до Google. Після дозволу ми бачимо, які сторінки відвідують, звідки
          приходять відвідувачі й на яких кроках вони зупиняються — реєстрація та вхід, запуск
          перевірки, завершена перевірка, перегляд звіту, вибір або зміна тарифу, початок оплати,
          завершена покупка (тариф і ціна, без даних картки).
        </p>
        <p>
          Ми запускаємо пошукову рекламу Google. Коли ви переходите з оголошення, Google додає до
          посилання свій ідентифікатор кліку (gclid), і Google Analytics 4 зчитує його з адреси
          сторінки, на яку ви потрапили. Саме так візит розпізнається як рекламний, і Google
          Analytics передає це вимірювання в Google Ads, щоб приписати кампанії реєстрації та
          покупки, які вона принесла. Ідентифікатор є лише в адресі цієї першої сторінки, а наступні
          сторінки передаються без нього. Ми не ведемо remarketing і не персоналізуємо рекламу,
          Google Signals лишається вимкненим, рекламний тег Google Ads на сайт не завантажується, і
          нічого з цього нікому не продається.
        </p>
        <p>
          Окрім цього ідентифікатора, адреси сторінок передаються без query string та
          ідентифікаторів перевірок, тож посилання для підтвердження email чи відновлення пароля й
          домени, які ви перевіряєте, до Google не потрапляють. Google Signals, ads personalization
          і remarketing вимкнені, а user та event data зберігаються 2 місяці. Google обробляє ці
          дані як наш обробник; див.{' '}
          <a href="https://policies.google.com/technologies/partner-sites">
            як Google використовує дані сайтів, що користуються його сервісами
          </a>
          .
        </p>
        <p>
          Ми також запускаємо рекламу в ChatGPT. Коли ви переходите з такого оголошення, OpenAI
          додає до посилання свій ідентифікатор кліку (oppref). Якщо ви дозволили аналітику,
          FluxRadar зберігає цей ідентифікатор на вашому пристрої до 30 днів і передає його нашому
          серверу, коли ви починаєте оплату. Якщо оплату підтверджено, наш сервер, а не ваш браузер,
          повідомляє OpenAI про замовлення: суму, валюту й тариф, номер замовлення й час покупки,
          цей ідентифікатор і адресу нашої сторінки повернення з оплати, щоб приписати покупку
          рекламі. Email та інші контактні дані, IP‑адреса й дані браузера не передаються, скрипт чи
          піксель OpenAI на сайт не завантажується, і OpenAI не ставить тут cookies. До Google
          Analytics і Plausible цей ідентифікатор не потрапляє, а наш сервер видаляє свою копію,
          щойно про замовлення повідомлено, або через 30 днів. Див.{' '}
          <a href="https://openai.com/policies/privacy-policy/">OpenAI Privacy Policy</a>.
        </p>
        <p>
          Той самий дозвіл завантажує на публічних сторінках Metrilark, наш власний сервіс
          вебаналітики. Він не встановлює cookies і нічого не записує у ваш браузер, тому в розділі
          03 для нього немає рядка. Що він отримує і скільки це зберігається, описано в{' '}
          <a href="/uk/privacy">Політиці приватності</a>.
        </p>
      </section>
      <section id="cookies-plausible" className="legal-section">
        <span className="legal-section__label">05 / PLAUSIBLE</span>
        <h2>Підрахунок відвідувань без cookies</h2>
        <p>
          Plausible рахує відвідування сайту для всіх і не питає згоди, бо не встановлює cookies і
          взагалі нічого не записує у ваш браузер. Єдине, що він читає на пристрої, це позначка
          <code> plausible_ignore</code> у localStorage, якою ви самі можете відмовитися від
          підрахунку. Обробник статистики це Plausible Insights OÜ (Естонія), дані обробляються й
          зберігаються лише в ЄС.
        </p>
        <p>
          Передається адреса сторінки без query string та ідентифікаторів перевірок, сайт, з якого
          ви перейшли, країна, регіон і місто за IP‑адресою, тип пристрою, браузер, операційна
          система й розмір екрана, а також час на сторінці та глибина прокручування. Окрім
          переглядів сторінок, Plausible підраховує вісім кроків у продукті: завершену реєстрацію,
          запит безкоштовної перевірки, запит посилання на перевірку поштою, початок безкоштовної
          перевірки, перегляд повного або часткового безкоштовного звіту, натискання кнопки переходу
          на платний тариф, початок оформлення реальної покупки та завершену реальну покупку. Кожен
          із них передається як назва кроку й сторінка, на якій він стався, з тими самими деталями
          відвідування, що й перегляд сторінки. Параметрів немає жодних: ні тарифу, ні ціни, ні
          того, чи ви увійшли в акаунт, ні будь‑чого про вас. IP‑адреса й user agent потрібні лише
          щоб обчислити денний ідентифікатор як хеш із секретною сіллю; сама сіль знищується кожні
          24 години, а ні IP‑адреса, ні user agent не зберігаються. Тому та сама людина наступного
          дня вже не розпізнається, і між сайтами чи пристроями її не відслідковують. Ідентифікатор
          кліку Google (gclid) та ідентифікатор кліку OpenAI (oppref) до Plausible не передаються.
        </p>
        <p>
          Правовою підставою є наш законний інтерес за пунктом (f) частини 1 статті 6 GDPR: ми
          хочемо знати, скільки відвідувань має сайт і які сторінки читають. Зведена статистика
          відвідувань зберігається у Plausible, доки FluxRadar ним користується, і ми видаляємо її,
          коли припиняємо користуватися сервісом або на запит. У ній немає ні IP‑адрес, ні cookies,
          ні ідентифікаторів, тому пов’язати її з людиною неможливо. Браузер звертається до
          Plausible лише через домен fluxradar.net, бо і скрипт, і події проходять через наш сервер.
          Див. <a href="https://plausible.io/data-policy">Data Policy Plausible</a>.
        </p>
      </section>
      <section id="cookies-providers" className="legal-section">
        <span className="legal-section__label">06 / CREEM</span>
        <h2>Checkout стороннього провайдера</h2>
        <p>
          Creem є окремим merchant of record. Оплата відбувається на сторінці checkout, яку Creem
          розміщує на власному домені: FluxRadar перенаправляє вас туди лише коли ви навмисно
          починаєте платну покупку, а після оплати повертає на fluxradar.net. На сторінках FluxRadar
          Creem не завантажує скриптів і не встановлює cookies. На власних сторінках Creem може
          встановлювати необхідні cookies та storage для checkout, запобігання fraud, оплати й
          податкового розрахунку за своєю{' '}
          <a href="https://creem.io/privacy">політикою приватності</a>. FluxRadar не керує строками
          зберігання Creem.
        </p>
      </section>
      <section id="cookies-controls" className="legal-section">
        <span className="legal-section__label">07 / КЕРУВАННЯ</span>
        <h2>Як змінити вибір</h2>
        <p>
          Натисніть «Налаштування cookies» нижче, щоб увімкнути або вимкнути preferences і
          аналітику. Поки дозволено не все, ця кнопка також є внизу кожної сторінки. Після
          відкликання FluxRadar видаляє збережену мову й збережений ідентифікатор кліку з реклами в
          ChatGPT, зупиняє Google Analytics і Metrilark та видаляє cookies Google Analytics. Ви
          також можете очистити cookies та site data у браузері; видалення необхідного storage може
          завершити вхід або перервати відновлення незавершеного checkout.
        </p>
        <p>
          Підрахунок відвідувань без cookies у цю кнопку не входить, бо не залежить від згоди.
          Відмовитися від нього в конкретному браузері можна так, як це описує Plausible: відкрийте
          консоль розробника на fluxradar.net і виконайте{' '}
          <code>localStorage.plausible_ignore=true</code>. Після цього Plausible перестає рахувати
          ваші відвідування в цьому браузері, а повернути підрахунок можна командою{' '}
          <code>delete localStorage.plausible_ignore</code>. Позначку потрібно ставити в кожному
          браузері окремо, див.{' '}
          <a href="https://plausible.io/docs/excluding-localstorage">
            інструкцію Plausible щодо localStorage
          </a>
          . Можна також написати на <SupportLink /> і заперечити проти цієї обробки.
        </p>
        <div className="button-row">
          <CookieSettingsButton language="uk" />
        </div>
        <p>
          Питання або запити щодо cookies надсилайте на <SupportLink />. Українська версія є
          юридично пріоритетною; переклади надаються для зручності.
        </p>
      </section>
    </article>
  );
}

function EnglishCookiePolicy(): JSX.Element {
  return (
    <article className="legal-document" lang="en">
      <EffectiveNotice
        language="en"
        documentName="Cookie and browser-storage policy for FluxRadar, provided under the FluxLab trade name."
        effectiveOn={COOKIES_EFFECTIVE}
      />
      <p>
        We now also count visits to public pages with Metrilark, our own analytics service, if you
        allow analytics.
      </p>
      <section id="cookies-controller" className="legal-section">
        <span className="legal-section__label">01 / WHO IS RESPONSIBLE</span>
        <h2>Operator and scope</h2>
        <p>
          This Policy explains which cookies and browser storage FluxRadar uses on fluxradar.net,
          why they are needed, how long they remain and how to control them. The service operator
          is:
        </p>
        <OperatorDetails language="en" />
      </section>
      <section id="cookies-categories" className="legal-section">
        <span className="legal-section__label">02 / CATEGORIES</span>
        <h2>Necessary, preferences and analytics</h2>
        <p>
          Necessary cookies and storage support sign-in, security, checkout recovery and the cookie
          choice itself. They operate without separate consent because the requested function cannot
          work properly without them.
        </p>
        <p>
          The two other categories are optional. “Accept all” allows both, and “Only necessary”
          turns both off in one press. “Customize” opens the individual options and “Save choice”.
          Optional storage and analytics stay off until you decide. Preferences remember the
          interface language. Analytics loads Google Analytics 4 and Metrilark, see section 04, and
          that includes measuring whether your visit came from a Google Ads click and, if you came
          from an ad in ChatGPT, keeping its click identifier so a purchase can be credited to it.
          FluxRadar runs no remarketing, no ad personalisation and no Google Signals.
        </p>
        <p>
          Outside these categories we count visits without cookies through Plausible, see section
          05. Those statistics are not part of the choice above, because nothing is kept in your
          browser that could be read back later, so there is nothing for cookie settings to switch
          off. Their lawful basis is our legitimate interest rather than consent, and section 07
          explains how to object to them.
        </p>
      </section>
      <section id="cookies-inventory" className="legal-section">
        <span className="legal-section__label">03 / INVENTORY</span>
        <h2>What is stored</h2>
        <div
          className="legal-storage-table"
          role="region"
          aria-label="Cookie and storage inventory"
        >
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Type and purpose</th>
                <th>Duration</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <code>fluxradar_session</code>
                </td>
                <td>An essential HTTP-only cookie for authentication and account security.</td>
                <td>
                  Until the browser session closes. The server session always expires no later than
                  7 days.
                </td>
              </tr>
              <tr>
                <td>
                  <code>fluxradar.pendingCheckout</code>
                </td>
                <td>
                  Essential localStorage: associates an in-progress checkout with the account and
                  restores payment confirmation after a reload or return from the Creem checkout
                  page.
                </td>
                <td>Until the current checkout is confirmed, cancelled or cleared.</td>
              </tr>
              <tr>
                <td>
                  <code>fluxradar.cookieConsent</code>
                </td>
                <td>Essential localStorage: records your preferences and analytics choice.</td>
                <td>180 days, after which the choice is requested again.</td>
              </tr>
              <tr>
                <td>
                  <code>fluxradar.verifyBannerHidden</code>
                </td>
                <td>
                  Essential sessionStorage: remembers that you hid the “confirm your email” notice,
                  holding the identifier of the account that hid it.
                </td>
                <td>Until the browser tab or session closes.</td>
              </tr>
              <tr>
                <td>
                  <code>fluxradar.language</code>
                </td>
                <td>Optional localStorage: remembers the interface language on the device.</td>
                <td>
                  Until permission is withdrawn, browser storage is cleared or the saved value is
                  changed.
                </td>
              </tr>
              <tr>
                <td>
                  <code>_ga</code>
                </td>
                <td>
                  Optional Google Analytics 4 cookie, set only after you allow analytics: a random
                  identifier that tells visitors apart.
                </td>
                <td>
                  Up to 180 days from your last visit. Deleted as soon as you withdraw analytics, or
                  on your next visit after the permission expired.
                </td>
              </tr>
              <tr>
                <td>
                  <code>{GA_SESSION_COOKIE}</code>
                </td>
                <td>
                  Optional Google Analytics 4 cookie, set only after you allow analytics: the state
                  of the current visit.
                </td>
                <td>
                  The same as <code>_ga</code>.
                </td>
              </tr>
              <tr>
                <td>
                  <code>fluxradar.chatgptAdClick</code>
                </td>
                <td>
                  Optional localStorage, set only after you allow analytics and only when you
                  arrived from an ad in ChatGPT: OpenAI’s click identifier (oppref), so the ad can
                  be credited with a purchase.
                </td>
                <td>
                  Up to 30 days from the click. Deleted as soon as you withdraw analytics or the
                  permission expires.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section id="cookies-analytics" className="legal-section">
        <span className="legal-section__label">04 / GOOGLE ANALYTICS</span>
        <h2>Site analytics</h2>
        <p>
          Google Analytics 4 does not load until you allow analytics: before that, your browser does
          not contact Google at all. Once allowed, it shows us which pages are visited, where
          visitors come from and which steps they stop at — sign-up and sign-in, starting a check, a
          finished check, viewing a report, choosing or changing a plan, starting checkout and a
          completed purchase (plan and price, never card details).
        </p>
        <p>
          We run Google search ads. When you arrive from an ad, Google appends its click identifier
          (gclid) to the link, and Google Analytics 4 reads it from the address of the page you land
          on. That is how a visit is recognised as coming from an ad, and Google Analytics shares
          the measurement with Google Ads so the campaign can be credited for the sign-ups and
          purchases it brought. The identifier travels in that first page address only; every later
          page is reported without it. We run no remarketing and no ad personalisation, Google
          Signals stays off, no Google Ads tag is loaded on the site, and none of this is sold to
          anyone.
        </p>
        <p>
          Apart from that identifier, page addresses are reported without query strings or check
          identifiers, so email verification and password-reset links and the domains you audit
          never reach Google. Google Signals, ads personalization and remarketing are disabled, and
          user and event data are kept for 2 months. Google processes this data as our processor;
          see{' '}
          <a href="https://policies.google.com/technologies/partner-sites">
            how Google uses information from sites that use its services
          </a>
          .
        </p>
        <p>
          We also run ads in ChatGPT. When you arrive from one, OpenAI adds its own click identifier
          (oppref) to the link. If you allow analytics, FluxRadar keeps that identifier on your
          device for up to 30 days and passes it to our server when you start a paid checkout. If
          the payment is confirmed, our server, not your browser, tells OpenAI about the order: its
          amount, currency and plan, an order number and the time of purchase, that identifier and
          the address of our checkout return page, so the ad can be credited with the purchase. No
          email or other contact details, IP address or browser details are sent, no OpenAI script
          or pixel is loaded on the site, and OpenAI sets no cookies here. The identifier never
          reaches Google Analytics or Plausible, and our server deletes its copy as soon as the
          order has been reported, or after 30 days. See the{' '}
          <a href="https://openai.com/policies/privacy-policy/">OpenAI Privacy Policy</a>.
        </p>
        <p>
          The same permission loads Metrilark, our own web analytics service, on public pages. It
          sets no cookies and writes nothing to your browser, so section 03 has no row for it. What
          it receives and how long that is kept is described in the{' '}
          <a href="/privacy">Privacy Policy</a>.
        </p>
      </section>
      <section id="cookies-plausible" className="legal-section">
        <span className="legal-section__label">05 / PLAUSIBLE</span>
        <h2>Counting visits without cookies</h2>
        <p>
          Plausible counts visits to the site for everyone and asks for no consent, because it sets
          no cookies and writes nothing at all to your browser. The only thing it reads on the
          device is the <code>plausible_ignore</code> flag in localStorage, which is how you can opt
          out of being counted yourself. The processor for these statistics is Plausible Insights OÜ
          (Estonia), and the data is processed and stored in the EU only.
        </p>
        <p>
          What is sent is the page address without query strings or check identifiers, the referring
          site, the country, region and city derived from your IP address, the device type, browser,
          operating system and screen size, and the time on the page and how far down it you
          scrolled. Besides page views, Plausible counts eight product steps: a completed
          registration, a request for a free check, a free check link requested by email, the start
          of a free check, a view of a completed or partial free report, a click on an upgrade
          button, the start of a live checkout, and a completed live purchase. Each one is sent as
          the name of the step and the page it happened on, with the same visit details as a page
          view. There are no parameters of any kind: not the plan, not the price, not whether you
          were signed in, nothing about you. The IP address and user agent are needed only to
          compute a daily identifier as a salted hash; the salt itself is destroyed every 24 hours,
          and neither the IP address nor the user agent is stored. The same person is therefore no
          longer recognisable the next day, and is not followed across sites or devices. Neither the
          Google click identifier (gclid) nor the OpenAI click identifier (oppref) is ever passed to
          Plausible.
        </p>
        <p>
          The lawful basis is our legitimate interest under GDPR Article 6(1)(f): we want to know
          how many visits the site gets and which pages get read. The aggregated visit statistics
          stay in Plausible for as long as FluxRadar uses it, and we delete them when we stop using
          the service or on request. They hold no IP addresses, no cookies and no identifiers, so
          they cannot be tied to a person. The browser only ever contacts Plausible through the
          fluxradar.net domain, because both the script and the events pass through our own server.
          See the <a href="https://plausible.io/data-policy">Plausible Data Policy</a>.
        </p>
      </section>
      <section id="cookies-providers" className="legal-section">
        <span className="legal-section__label">06 / CREEM</span>
        <h2>Third-party checkout</h2>
        <p>
          Creem is the separate merchant of record. Payment happens on a checkout page that Creem
          hosts on its own domain: FluxRadar redirects you there only when you intentionally begin a
          paid purchase and brings you back to fluxradar.net afterwards. Creem loads no script and
          sets no cookies on FluxRadar’s pages. On its own pages Creem may set the necessary cookies
          and storage for checkout, fraud prevention, payment and tax calculation under its{' '}
          <a href="https://creem.io/privacy">privacy notice</a>. FluxRadar does not control Creem’s
          retention periods.
        </p>
      </section>
      <section id="cookies-controls" className="legal-section">
        <span className="legal-section__label">07 / CONTROLS</span>
        <h2>How to change your choice</h2>
        <p>
          Select “Cookie settings” below to turn preferences and analytics on or off. Until
          everything is allowed, the same button also sits at the bottom of every page. When you
          withdraw, FluxRadar removes the saved language and the saved ChatGPT ad click identifier,
          stops Google Analytics and Metrilark, and deletes the Google Analytics cookies. You can
          also clear cookies and site data in your browser; deleting necessary storage may sign you
          out or interrupt recovery of an unfinished checkout.
        </p>
        <p>
          Counting visits without cookies is not part of that button, because it does not depend on
          consent. To opt out of it in a particular browser, do what Plausible documents: open the
          developer console on fluxradar.net and run <code>localStorage.plausible_ignore=true</code>
          . Plausible then stops counting your visits in that browser, and{' '}
          <code>delete localStorage.plausible_ignore</code> brings the counting back. The flag has
          to be set in each browser separately, see{' '}
          <a href="https://plausible.io/docs/excluding-localstorage">
            Plausible’s localStorage instructions
          </a>
          . You can also write to <SupportLink /> to object to this processing.
        </p>
        <div className="button-row">
          <CookieSettingsButton language="en" />
        </div>
        <p>
          Send cookie questions or requests to <SupportLink />. The Ukrainian version controls;
          translations are provided for convenience.
        </p>
      </section>
    </article>
  );
}
