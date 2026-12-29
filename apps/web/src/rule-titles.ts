// What each finding is called, in words an owner reads.
//
// The Issue Center headlined every row with the rule id — `SEO-ONPAGE-002` —
// and the only way to learn what that meant was to open the row. The registry's
// own titles (`meta description`, `HSTS`) are labels for engineers, English-only
// and silent about what is wrong. These name the problem, per report language.
//
// `rule-titles.test.ts` reads the rule registry in `packages/contracts` and fails
// when a rule that can produce a finding has no title here, so a new rule cannot
// reach a report as a bare id.

import type { Language } from './i18n';
import { reportLanguage } from './report-language';

export interface RuleTitle {
  readonly en: string;
  readonly uk: string;
  readonly ru: string;
}

export const RULE_TITLES: Readonly<Record<string, RuleTitle>> = {
  'SEO-TECH-015': {
    en: 'Search engines blocked by robots.txt',
    uk: 'Пошуковики заблоковані в robots.txt',
    ru: 'Поисковики заблокированы в robots.txt',
  },
  'SEO-TECH-016': {
    en: 'Broken stylesheet, script or font',
    uk: 'Не завантажується таблиця стилів, скрипт або шрифт',
    ru: 'Не загружается таблица стилей, скрипт или шрифт',
  },
  'SEO-ONPAGE-007': {
    en: 'Page is not configured for mobile screens',
    uk: 'Сторінка не налаштована для мобільних екранів',
    ru: 'Страница не настроена для мобильных экранов',
  },
  'SEC-PASSIVE-001': {
    en: 'TLS certificate is invalid or expires soon',
    uk: 'TLS-сертифікат недійсний або скоро спливає',
    ru: 'TLS-сертификат недействителен или скоро истекает',
  },
  'SEC-PASSIVE-007': {
    en: 'SPF or DMARC protection is missing or unsafe',
    uk: 'Захист SPF або DMARC відсутній чи небезпечний',
    ru: 'Защита SPF или DMARC отсутствует или небезопасна',
  },
  'A11Y-012': {
    en: 'Page prevents visitors from zooming in',
    uk: 'Сторінка забороняє відвідувачам збільшувати вміст',
    ru: 'Страница запрещает посетителям увеличивать содержимое',
  },
  'CONTENT-011': {
    en: 'Placeholder text is still published',
    uk: 'На сторінці залишився текст-заглушка',
    ru: 'На странице остался текст-заглушка',
  },
  'SEO-ADV-001': {
    en: 'Review local contact information',
    uk: 'Звірте локальні контактні дані',
    ru: 'Сверьте локальные контактные данные',
  },
  'SEO-STRUCT-003': {
    en: 'Review local business structured data',
    uk: 'Перевірте структуровані дані локального бізнесу',
    ru: 'Проверьте структурированные данные локального бизнеса',
  },
  'SEO-STRUCT-004': {
    en: 'Review local review-star eligibility',
    uk: 'Перевірте право на зірочки відгуків Google',
    ru: 'Проверьте право на звёздочки отзывов Google',
  },
  'CONTENT-008': {
    en: 'Review article attribution and dates',
    uk: 'Перевірте автора та дати статті',
    ru: 'Проверьте автора и даты статьи',
  },
  'CONTENT-012': {
    en: 'Review medical business transparency',
    uk: 'Перевірте прозорість медичного закладу',
    ru: 'Проверьте прозрачность медицинского учреждения',
  },

  'SEO-TECH-001': {
    en: 'robots.txt is missing or unreachable',
    uk: 'robots.txt відсутній або недоступний',
    ru: 'robots.txt отсутствует или недоступен',
  },
  'SEO-TECH-002': {
    en: 'No sitemap search engines can read',
    uk: 'Немає sitemap, який можуть прочитати пошуковики',
    ru: 'Нет sitemap, который могут прочитать поисковики',
  },
  'SEO-TECH-003': {
    en: 'Page does not answer with HTTP 200',
    uk: 'Сторінка не відповідає кодом HTTP 200',
    ru: 'Страница не отвечает кодом HTTP 200',
  },
  'SEO-TECH-004': {
    en: 'Canonical URL is missing or wrong',
    uk: 'Canonical URL відсутній або хибний',
    ru: 'Canonical URL отсутствует или неверен',
  },
  'SEO-TECH-005': {
    en: 'Redirect chain or redirect loop',
    uk: 'Ланцюжок або цикл редиректів',
    ru: 'Цепочка или цикл редиректов',
  },
  'SEO-TECH-006': {
    en: 'Links to pages that return an error (4xx/5xx)',
    uk: 'Посилання на сторінки, що повертають помилку (4xx/5xx)',
    ru: 'Ссылки на страницы, возвращающие ошибку (4xx/5xx)',
  },
  'SEO-TECH-007': {
    en: 'Same page reachable at several URLs',
    uk: 'Одна сторінка доступна за кількома URL',
    ru: 'Одна страница доступна по нескольким URL',
  },
  'SEO-TECH-008': {
    en: 'Noindex page is still in the sitemap or linked to',
    uk: 'Сторінка з noindex досі в sitemap або на неї посилаються',
    ru: 'Страница с noindex всё ещё в sitemap или на неё ссылаются',
  },
  'SEO-TECH-009': {
    en: 'Page only the sitemap links to',
    uk: 'Сторінка, на яку веде лише sitemap',
    ru: 'Страница, на которую ведёт только sitemap',
  },
  'SEO-TECH-010': {
    en: 'Page too many clicks from the entry page',
    uk: 'Сторінка задалеко за кліками від точки входу',
    ru: 'Страница слишком далеко по кликам от точки входа',
  },
  'SEO-TECH-011': {
    en: 'Page held by a single internal link',
    uk: 'Сторінку тримає єдине внутрішнє посилання',
    ru: 'Страницу держит единственная внутренняя ссылка',
  },
  'SEO-TECH-013': {
    en: 'Insecure (HTTP) resources on an HTTPS page',
    uk: 'Незахищені (HTTP) ресурси на HTTPS-сторінці',
    ru: 'Незащищённые (HTTP) ресурсы на HTTPS-странице',
  },
  'SEO-ONPAGE-001': {
    en: 'Page title is missing or the wrong length',
    uk: 'Заголовок сторінки (title) відсутній або неправильної довжини',
    ru: 'Заголовок страницы (title) отсутствует или неправильной длины',
  },
  'SEO-ONPAGE-002': {
    en: 'Meta description is missing or the wrong length',
    uk: 'Meta description відсутній або неправильної довжини',
    ru: 'Meta description отсутствует или неправильной длины',
  },
  'SEO-ONPAGE-003': {
    en: 'Heading structure is broken (H1–H6)',
    uk: 'Порушена структура заголовків (H1–H6)',
    ru: 'Нарушена структура заголовков (H1–H6)',
  },
  'SEO-ONPAGE-004': {
    en: 'Page title is not unique',
    uk: 'Заголовок сторінки (title) не унікальний',
    ru: 'Заголовок страницы (title) не уникален',
  },
  'SEO-ONPAGE-005': {
    en: 'Images without alt text',
    uk: 'Зображення без alt-тексту',
    ru: 'Изображения без alt-текста',
  },
  'SEO-ONPAGE-006': {
    en: 'Meta description is not unique',
    uk: 'Meta description не унікальний',
    ru: 'Meta description не уникален',
  },
  'SEO-STRUCT-001': {
    en: 'Structured data (JSON-LD) does not parse',
    uk: 'Структуровані дані (JSON-LD) не читаються',
    ru: 'Структурированные данные (JSON-LD) не читаются',
  },
  'SEO-STRUCT-002': {
    en: 'Structured data (JSON-LD) is incomplete',
    uk: 'Структуровані дані (JSON-LD) неповні',
    ru: 'Структурированные данные (JSON-LD) неполные',
  },
  'SEO-SOCIAL-001': {
    en: 'Link preview for social networks is incomplete',
    uk: 'Неповне превʼю посилання для соцмереж',
    ru: 'Неполное превью ссылки для соцсетей',
  },
  'SEO-SOCIAL-002': {
    en: 'Social icon does not lead to your profile',
    uk: 'Іконка соцмережі не веде на ваш профіль',
    ru: 'Иконка соцсети не ведёт на ваш профиль',
  },
  'SEC-PASSIVE-002': {
    en: 'Security headers are missing',
    uk: 'Відсутні заголовки безпеки',
    ru: 'Отсутствуют заголовки безопасности',
  },
  'SEC-PASSIVE-003': {
    en: 'HTTPS is not enforced (HSTS)',
    uk: 'HTTPS не обов’язковий (немає HSTS)',
    ru: 'HTTPS не обязателен (нет HSTS)',
  },
  'SEC-PASSIVE-005': {
    en: 'Cookies without secure attributes',
    uk: 'Cookies без захисних атрибутів',
    ru: 'Cookies без защитных атрибутов',
  },
  'SEC-ASVS-001': {
    en: 'Content-Security-Policy is missing or weak',
    uk: 'Content-Security-Policy відсутня або слабка',
    ru: 'Content-Security-Policy отсутствует или слабая',
  },
  'SEC-ASVS-002': {
    en: 'Permissions-Policy is missing',
    uk: 'Відсутня Permissions-Policy',
    ru: 'Отсутствует Permissions-Policy',
  },
  'SEC-ASVS-003': {
    en: 'CORS allows any origin with credentials',
    uk: 'CORS дозволяє будь-яке джерело разом з обліковими даними',
    ru: 'CORS разрешает любой источник вместе с учётными данными',
  },
  'REL-URL-001': {
    en: 'Page is unavailable',
    uk: 'Сторінка недоступна',
    ru: 'Страница недоступна',
  },
  'REL-URL-003': {
    en: 'Page answers with an unexpected error',
    uk: 'Сторінка відповідає неочікуваною помилкою',
    ru: 'Страница отвечает неожиданной ошибкой',
  },
  'REL-URL-009': {
    en: 'Slow server response',
    uk: 'Повільна відповідь сервера',
    ru: 'Медленный ответ сервера',
  },
  'REL-API-003': {
    en: 'Endpoint answers with an unexpected status',
    uk: 'Ендпоінт відповідає неочікуваним статусом',
    ru: 'Эндпоинт отвечает неожиданным статусом',
  },
  'REL-API-005': {
    en: 'Endpoint check carries credentials',
    uk: 'Перевірка ендпоінта містить облікові дані',
    ru: 'Проверка эндпоинта содержит учётные данные',
  },
  'A11Y-001': {
    en: 'Text contrast is too low',
    uk: 'Замалий контраст тексту',
    ru: 'Слишком низкий контраст текста',
  },
  'A11Y-002': {
    en: 'Images without a text alternative',
    uk: 'Зображення без текстової альтернативи',
    ru: 'Изображения без текстовой альтернативы',
  },
  'A11Y-003': {
    en: 'Page language is missing or headings are out of order',
    uk: 'Не вказано мову сторінки або порушено порядок заголовків',
    ru: 'Не указан язык страницы или нарушен порядок заголовков',
  },
  'A11Y-004': {
    en: 'Form fields without labels',
    uk: 'Поля форм без підписів',
    ru: 'Поля форм без подписей',
  },
  'A11Y-005': {
    en: 'Controls unreachable by keyboard',
    uk: 'Елементи недоступні з клавіатури',
    ru: 'Элементы недоступны с клавиатуры',
  },
  'A11Y-006': {
    en: 'Keyboard focus is not visible',
    uk: 'Фокус клавіатури не видно',
    ru: 'Фокус клавиатуры не виден',
  },
  'A11Y-007': {
    en: 'ARIA attributes are used incorrectly',
    uk: 'ARIA-атрибути використано неправильно',
    ru: 'ARIA-атрибуты используются неправильно',
  },
  'A11Y-008': {
    en: 'Buttons or links without an accessible name',
    uk: 'Кнопки чи посилання без доступної назви',
    ru: 'Кнопки или ссылки без доступного имени',
  },
  'A11Y-009': {
    en: 'Form errors are not announced',
    uk: 'Помилки форм не озвучуються',
    ru: 'Ошибки форм не озвучиваются',
  },
  'A11Y-010': {
    en: 'Page structure is unclear to screen readers',
    uk: 'Структура сторінки незрозуміла екранним читачам',
    ru: 'Структура страницы непонятна программам чтения с экрана',
  },
  'A11Y-011': {
    en: 'Needs a manual accessibility review',
    uk: 'Потрібна ручна перевірка доступності',
    ru: 'Нужна ручная проверка доступности',
  },
  'CONTENT-001': {
    en: 'Page content duplicates another page',
    uk: 'Зміст сторінки дублює іншу сторінку',
    ru: 'Содержимое страницы дублирует другую страницу',
  },
  'CONTENT-003': {
    en: 'Page has little or no content',
    uk: 'На сторінці мало або зовсім немає змісту',
    ru: 'На странице мало содержимого или оно отсутствует',
  },
  'CONTENT-004': {
    en: 'Broken images or media',
    uk: 'Биті зображення або медіа',
    ru: 'Битые изображения или медиа',
  },
  'CONTENT-005': {
    en: 'Text is hard to read',
    uk: 'Текст важко читати',
    ru: 'Текст трудно читать',
  },
  'PRIVACY-001': {
    en: 'Page sets cookies that may need consent',
    uk: 'Сторінка встановлює cookies, які можуть потребувати згоди',
    ru: 'Страница устанавливает cookies, которым может требоваться согласие',
  },
  'PRIVACY-002': {
    en: 'Trackers without a visible consent mechanism',
    uk: 'Трекери без видимого механізму згоди',
    ru: 'Трекеры без видимого механизма согласия',
  },
  'PRIVACY-003': {
    en: 'Third-party scripts load on the page',
    uk: 'На сторінці завантажуються сторонні скрипти',
    ru: 'На странице загружаются сторонние скрипты',
  },
  'PRIVACY-004': {
    en: 'Privacy policy is hard to find',
    uk: 'Політику конфіденційності важко знайти',
    ru: 'Политику конфиденциальности трудно найти',
  },
  'UX-CONV-STATIC-001': {
    en: 'Entry page has no clear main heading',
    uk: 'Вхідна сторінка без чіткого головного заголовка',
    ru: 'На входной странице нет чёткого главного заголовка',
  },
  'UX-CONV-STATIC-002': {
    en: 'Entry page has no clear next action',
    uk: 'На вхідній сторінці немає чіткої наступної дії',
    ru: 'На входной странице нет чёткого следующего действия',
  },
  'UX-CONV-STATIC-003': {
    en: 'Form without an explicit submit button',
    uk: 'Форма без явної кнопки надсилання',
    ru: 'Форма без явной кнопки отправки',
  },
  'UX-CONV-AI-001': {
    en: 'Value proposition is unclear',
    uk: 'Нечітка ціннісна пропозиція',
    ru: 'Нечёткое ценностное предложение',
  },
  'UX-CONV-AI-002': {
    en: 'Primary action is unclear',
    uk: 'Нечітка головна дія',
    ru: 'Нечёткое главное действие',
  },
  'UX-CONV-AI-003': {
    en: 'Friction or missing trust signals',
    uk: 'Тертя або бракує сигналів довіри',
    ru: 'Трение или нехватка сигналов доверия',
  },
  // Informational GEO rules (D-109) that reach the report's AI summary and,
  // for GEO-VIS-009, the Action Plan. The wording is "differs from your site",
  // never "AI is wrong": the site is the evidence, and it can be the stale side.
  'GEO-VIS-007': {
    en: 'An AI answer describes your business negatively',
    uk: 'Відповідь ШІ описує ваш бізнес негативно',
    ru: 'Ответ ИИ описывает ваш бизнес негативно',
  },
  'GEO-VIS-009': {
    en: 'AI answers differ from your site',
    uk: 'Відповіді ШІ розходяться з вашим сайтом',
    ru: 'Ответы ИИ расходятся с вашим сайтом',
  },
};

/**
 * The rule's title in the report language (Russian reads Ukrainian: a report is written in two
 * languages), or its id when the rule is unknown.
 */
export function ruleTitle(ruleId: string, language: Language): string {
  return RULE_TITLES[ruleId]?.[reportLanguage(language)] ?? ruleId;
}

/**
 * The rule's title as interface chrome, in the reader's own language, Russian included. Only the
 * screens the app writes itself (the monitoring actions list) use it; a report, a PDF and an email
 * keep `ruleTitle`.
 */
export function interfaceRuleTitle(ruleId: string, language: Language): string {
  return RULE_TITLES[ruleId]?.[language] ?? ruleId;
}

/**
 * A section's name, unlike a rule's, is the app's own word for one of its ten
 * modules: it heads a column, fills the Issue Center's section filter and
 * names a row of the report's section table. So it is chrome, and it exists in
 * the interface's three languages rather than the report's two.
 *
 * The printed document still reads Ukrainian, because every caller inside it
 * is handed a `ReportLanguage` (`PrintReport.tsx`).
 */
const MODULE_LABELS: Readonly<Record<string, RuleTitle>> = {
  SEO: { en: 'SEO', uk: 'SEO', ru: 'SEO' },
  'AI SEO / GEO': { en: 'AI SEO / GEO', uk: 'AI SEO / GEO', ru: 'AI SEO / GEO' },
  Security: { en: 'Security', uk: 'Безпека', ru: 'Безопасность' },
  Performance: { en: 'Performance', uk: 'Швидкодія', ru: 'Быстродействие' },
  Accessibility: { en: 'Accessibility', uk: 'Доступність', ru: 'Доступность' },
  Reliability: { en: 'Reliability', uk: 'Надійність', ru: 'Надёжность' },
  'Content Quality': { en: 'Content quality', uk: 'Якість контенту', ru: 'Качество контента' },
  Privacy: { en: 'Privacy', uk: 'Приватність', ru: 'Приватность' },
  'UX/Conversion': { en: 'UX / conversion', uk: 'UX / конверсія', ru: 'UX / конверсия' },
  Analytics: { en: 'Analytics', uk: 'Аналітика', ru: 'Аналитика' },
};

/** A report section's name, in the reader's own language. */
export function moduleLabel(module: string, language: Language): string {
  return MODULE_LABELS[module]?.[language] ?? module;
}

/**
 * The section whose findings are Google's data and never leave the product.
 *
 * It is also the section the Action Plan cannot plan from, which is why the
 * report has to know the name: a scan whose only open findings are here has
 * nothing to plan, and the server refuses the click
 * (`ACTION_PLAN_NOTHING_TO_PLAN`). Pinned against the API's own constant by
 * `apps/api/src/action-plan/web-declaration-parity.test.ts`.
 */
export const ANALYTICS_MODULE = 'Analytics';

/**
 * Where the public coverage page explains a section's checks. Sections the page
 * does not have a heading of their own for land on the evidence notes.
 */
const MODULE_ANCHORS: Readonly<Record<string, string>> = {
  SEO: 'seo',
  'AI SEO / GEO': 'ai-seo',
  Security: 'security',
  Accessibility: 'accessibility',
  Reliability: 'reliability',
  'Content Quality': 'content',
  Privacy: 'privacy',
};

export function moduleCoverageHref(module: string): string {
  return `/checks#checks-${MODULE_ANCHORS[module] ?? 'evidence'}`;
}
