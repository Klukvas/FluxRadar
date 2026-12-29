// The monthly report's own words, in en, uk and ru.
//
// Every string the monthly PDF puts on a page is here, so a missing translation is a type error.
// The copy keeps §3 I true: every number carries its dates and the assistant it came from, a
// monthly observation is labelled as a single observation, Gemini answers from model knowledge
// with no web search, the grant scan carries the reduced-limit label, only a stop on the
// customer's money reads "monthly cost limit reached", and a Partial with no reason never promises
// a retry.

import type {
  GrantScanReportStatus,
  MonitoringEngine,
  MonthlyReportLanguage,
  SearchMode,
} from '@fluxradar/contracts';

import { GRANT_SCAN_REQUEST_LABEL } from '../../export/pdf/copy.ts';

export type ReportEngine = MonitoringEngine | 'headline';
type Availability = 'measured' | 'no-data-yet' | 'not-in-plan' | 'not-consented';
type GrantStatus = GrantScanReportStatus;

export interface MonthlyReportCopy {
  readonly documentTitle: (domain: string) => string;
  /** The agency's document carries no product name. */
  readonly brandedDocumentTitle: (domain: string) => string;
  readonly title: (domain: string) => string;
  readonly preparedBy: (name: string) => string;
  readonly periodLabel: string;
  readonly finalLabel: string;
  readonly range: (from: string, to: string) => string;
  readonly headlineHeading: string;
  readonly headlineWindow: (endingDate: string, fromWeek: string, toWeek: string) => string;
  readonly headlineShare: (percent: string, mentioned: number, answered: number) => string;
  readonly headlineNone: string;
  readonly weeklyHeading: string;
  readonly weekColumn: string;
  readonly shareColumn: string;
  readonly answersColumn: string;
  readonly enginesHeading: string;
  readonly engineColumn: string;
  readonly searchColumn: string;
  readonly windowColumn: string;
  readonly engineNames: Readonly<Record<ReportEngine, string>>;
  readonly searchModes: Readonly<Record<SearchMode, string>>;
  readonly availability: Readonly<Record<Exclude<Availability, 'measured'>, string>>;
  readonly monthlyHeading: string;
  readonly singleObservation: (from: string) => string;
  readonly monthlyNone: string;
  readonly competitorsHeading: string;
  readonly competitorsLead: (window: string) => string;
  /** Names are told apart with the site profile as it is now, not as it was in the month. */
  readonly profileNote: string;
  readonly nameColumn: string;
  readonly competitorsNone: string;
  readonly domainsHeading: string;
  readonly domainColumn: string;
  readonly citationsColumn: string;
  readonly domainsNone: string;
  readonly urlsHeading: string;
  readonly urlsLead: string;
  readonly grantHeading: string;
  readonly grantStatus: Readonly<Record<GrantStatus, string>>;
  readonly grantPartialBudget: string;
  readonly grantPartialNoReason: string;
  readonly grantVoid: string;
  readonly grantRequestLabel: (limit: number) => string;
  readonly grantPlan: (plan: string) => string;
  readonly grantFinished: (date: string) => string;
  readonly grantIssues: (total: number) => string;
  readonly severities: Readonly<Record<'Critical' | 'High' | 'Medium' | 'Low', string>>;
  readonly grantTopIssues: string;
  readonly grantReportPath: (path: string) => string;
  readonly actionsHeading: string;
  readonly actionsOpen: (date: string) => string;
  readonly actionsDone: string;
  readonly actionsResolved: string;
  readonly actionsNone: string;
  readonly actionDated: (title: string, date: string) => string;
  readonly questionsHeading: (count: number) => string;
  readonly questionsNone: string;
  readonly moreRows: (count: number) => string;
  readonly methodHeading: string;
  readonly methodLines: readonly string[];
  readonly finalNote: (date: string) => string;
  readonly footer: string;
  readonly brandedFooter: string;
  readonly unsupportedGlyphs: (count: number) => string;
}

const EN: MonthlyReportCopy = {
  documentTitle: (domain) => `FluxRadar monthly report — ${domain}`,
  brandedDocumentTitle: (domain) => `Monthly report — ${domain}`,
  title: (domain) => `Monthly visibility report for ${domain}`,
  preparedBy: (name) => `Prepared by ${name}`,
  periodLabel: 'Service month',
  finalLabel: 'Final on',
  range: (from, to) => `${from} – ${to}`,
  headlineHeading: 'Do assistants name your site?',
  headlineWindow: (ending, from, to) => `4 ISO weeks ending ${ending} (${from} – ${to})`,
  headlineShare: (percent, mentioned, answered) =>
    `${percent} of answers named your site: ${mentioned} of ${answered}.`,
  headlineNone: 'No answers were collected in this window.',
  weeklyHeading: 'Week by week (rolling 4 weeks ending each week)',
  weekColumn: 'Week',
  shareColumn: 'Named',
  answersColumn: 'Answers',
  enginesHeading: 'By assistant',
  engineColumn: 'Assistant',
  searchColumn: 'How it answers',
  windowColumn: 'Weeks',
  engineNames: {
    headline: 'ChatGPT + Perplexity',
    chatgpt: 'ChatGPT',
    perplexity: 'Perplexity',
    gemini: 'Gemini',
    claude: 'Claude',
  },
  searchModes: {
    'web-search': 'Searches the web',
    'model-knowledge': 'Model knowledge, no web search',
  },
  availability: {
    'no-data-yet': 'no answers in this window',
    'not-in-plan': 'not part of the plan this month',
    'not-consented': 'not checked: no consent to send questions to this assistant',
  },
  monthlyHeading: 'Monthly observations',
  singleObservation: (from) => `single observation, month from ${from}`,
  monthlyNone: 'No monthly observation in this month.',
  competitorsHeading: 'Named instead of you',
  competitorsLead: (window) => `Businesses the assistants named, with answer counts, ${window}.`,
  profileNote: 'Names are matched against your current site profile.',
  nameColumn: 'Name',
  competitorsNone: 'No other business was named in this window.',
  domainsHeading: 'Sources the answers cited',
  domainColumn: 'Domain',
  citationsColumn: 'Citations',
  domainsNone: 'No source was cited in this window.',
  urlsHeading: 'Cited pages',
  urlsLead: 'Directory pages the answers cited, as plain text.',
  grantHeading: 'Monthly site scan',
  grantStatus: {
    none: 'Not run this month.',
    running: 'Still running.',
    finished: 'Finished.',
    partial: 'Partial: some checks did not run.',
    failed: 'The scan did not finish this month.',
    removed: 'This month’s scan report is no longer kept.',
  },
  grantPartialBudget: 'Partial: monthly cost limit reached.',
  grantPartialNoReason: 'Partial: some checks did not run.',
  grantVoid: 'This month was refunded; its scan report is not available.',
  grantRequestLabel: GRANT_SCAN_REQUEST_LABEL.en,
  grantPlan: (plan) => `Plan: ${plan}.`,
  grantFinished: (date) => `Finished ${date}.`,
  grantIssues: (total) => `Findings: ${total}.`,
  severities: { Critical: 'Critical', High: 'High', Medium: 'Medium', Low: 'Low' },
  grantTopIssues: 'Most important problems',
  grantReportPath: (path) => `Full scan report in your account: ${path}`,
  actionsHeading: 'What to fix',
  actionsOpen: (date) => `Open on ${date}`,
  actionsDone: 'Marked done this month',
  actionsResolved: 'Confirmed fixed by a check this month',
  actionsNone: 'Nothing here this month.',
  actionDated: (title, date) => `${title} (${date})`,
  questionsHeading: (count) => `Questions asked this month (${count})`,
  questionsNone: 'No question was asked this month.',
  moreRows: (count) => `and ${count} more`,
  methodHeading: 'How this was measured',
  methodLines: [
    'We ask your questions through the official APIs of the assistants with web search, without personalisation, from the EU. We show the trend and the share of mentions, not an exact copy of what a particular person sees.',
    'Gemini answers from model knowledge, with no web search.',
    'Every figure names the assistants and the weeks it covers. A monthly observation is one answer per question in that month.',
  ],
  finalNote: (date) =>
    `Final as of ${date}: later weeks, question edits, plan changes, pauses, consent changes, health checks and action updates do not change its figures.`,
  footer:
    'FluxRadar monthly report. Figures are observations of assistant answers, not guarantees.',
  brandedFooter: 'Monthly report. Figures are observations of assistant answers, not guarantees.',
  unsupportedGlyphs: (count) =>
    `${count} character(s) have no shape in the embedded fonts and are written as Unicode escapes such as \\u{9801}.`,
};

const UK: MonthlyReportCopy = {
  documentTitle: (domain) => `Місячний звіт FluxRadar — ${domain}`,
  brandedDocumentTitle: (domain) => `Місячний звіт — ${domain}`,
  title: (domain) => `Місячний звіт про видимість в асистентах для ${domain}`,
  preparedBy: (name) => `Підготовлено: ${name}`,
  periodLabel: 'Сервісний місяць',
  finalLabel: 'Остаточний з',
  range: (from, to) => `${from} – ${to}`,
  headlineHeading: 'Чи називають асистенти ваш сайт?',
  headlineWindow: (ending, from, to) => `4 ISO-тижні до ${ending} (${from} – ${to})`,
  headlineShare: (percent, mentioned, answered) =>
    `${percent} відповідей назвали ваш сайт: ${mentioned} з ${answered}.`,
  headlineNone: 'У цьому вікні відповідей не зібрано.',
  weeklyHeading: 'Тиждень за тижнем (ковзні 4 тижні до кожного тижня)',
  weekColumn: 'Тиждень',
  shareColumn: 'Назвали',
  answersColumn: 'Відповіді',
  enginesHeading: 'За асистентами',
  engineColumn: 'Асистент',
  searchColumn: 'Як відповідає',
  windowColumn: 'Тижні',
  engineNames: {
    headline: 'ChatGPT + Perplexity',
    chatgpt: 'ChatGPT',
    perplexity: 'Perplexity',
    gemini: 'Gemini',
    claude: 'Claude',
  },
  searchModes: {
    'web-search': 'Шукає в інтернеті',
    'model-knowledge': 'Знання моделі, без пошуку в інтернеті',
  },
  availability: {
    'no-data-yet': 'немає відповідей у цьому вікні',
    'not-in-plan': 'не входить у тариф цього місяця',
    'not-consented': 'не перевірено: немає згоди надсилати запитання цьому асистенту',
  },
  monthlyHeading: 'Місячні спостереження',
  singleObservation: (from) => `одне спостереження, місяць з ${from}`,
  monthlyNone: 'У цьому місяці місячного спостереження немає.',
  competitorsHeading: 'Кого назвали замість вас',
  competitorsLead: (window) =>
    `Компанії, яких назвали асистенти, з кількістю відповідей, ${window}.`,
  profileNote: 'Назви зіставляються з поточним профілем вашого сайту.',
  nameColumn: 'Назва',
  competitorsNone: 'У цьому вікні інших компаній не названо.',
  domainsHeading: 'Джерела, на які посилалися відповіді',
  domainColumn: 'Домен',
  citationsColumn: 'Посилання',
  domainsNone: 'У цьому вікні джерел не наведено.',
  urlsHeading: 'Сторінки, на які посилалися',
  urlsLead: 'Сторінки каталогів, на які посилалися відповіді, звичайним текстом.',
  grantHeading: 'Місячне сканування сайту',
  grantStatus: {
    none: 'Цього місяця не запускалося.',
    running: 'Ще триває.',
    finished: 'Завершено.',
    partial: 'Частково: деякі перевірки не виконано.',
    failed: 'Сканування цього місяця не завершилося.',
    removed: 'Звіт сканування за цей місяць більше не зберігається.',
  },
  grantPartialBudget: 'Частково: досягнуто місячного ліміту витрат.',
  grantPartialNoReason: 'Частково: деякі перевірки не виконано.',
  grantVoid: 'Цей місяць повернуто; звіт сканування недоступний.',
  grantRequestLabel: GRANT_SCAN_REQUEST_LABEL.uk,
  grantPlan: (plan) => `Тариф: ${plan}.`,
  grantFinished: (date) => `Завершено ${date}.`,
  grantIssues: (total) => `Знахідок: ${total}.`,
  severities: { Critical: 'Критичні', High: 'Високі', Medium: 'Середні', Low: 'Низькі' },
  grantTopIssues: 'Найважливіші проблеми',
  grantReportPath: (path) => `Повний звіт сканування у вашому кабінеті: ${path}`,
  actionsHeading: 'Що виправити',
  actionsOpen: (date) => `Відкрито на ${date}`,
  actionsDone: 'Позначено виконаним цього місяця',
  actionsResolved: 'Виправлення підтверджено перевіркою цього місяця',
  actionsNone: 'Цього місяця тут нічого немає.',
  actionDated: (title, date) => `${title} (${date})`,
  questionsHeading: (count) => `Запитання цього місяця (${count})`,
  questionsNone: 'Цього місяця запитань не ставили.',
  moreRows: (count) => `і ще ${count}`,
  methodHeading: 'Як це виміряно',
  methodLines: [
    'Ми ставимо ваші запитання через офіційні API асистентів із пошуком в інтернеті, без персоналізації, з ЄС. Ми показуємо тренд і частку згадувань, а не точну копію того, що бачить конкретна людина.',
    'Gemini відповідає зі знань моделі, без пошуку в інтернеті.',
    'Кожне число називає асистентів і тижні, які воно охоплює. Місячне спостереження — це одна відповідь на запитання за місяць.',
  ],
  finalNote: (date) =>
    `Остаточний з ${date}: пізніші тижні, зміни запитань, тарифу, паузи, згоди, перевірки сайту й оновлення дій не змінюють його чисел.`,
  footer:
    'Місячний звіт FluxRadar. Числа — спостереження за відповідями асистентів, а не гарантії.',
  brandedFooter: 'Місячний звіт. Числа — спостереження за відповідями асистентів, а не гарантії.',
  unsupportedGlyphs: (count) =>
    `${count} символ(ів) не мають накреслення у вбудованих шрифтах і записані як Unicode-послідовності на кшталт \\u{9801}.`,
};

const RU: MonthlyReportCopy = {
  documentTitle: (domain) => `Месячный отчёт FluxRadar — ${domain}`,
  brandedDocumentTitle: (domain) => `Месячный отчёт — ${domain}`,
  title: (domain) => `Месячный отчёт о видимости в ассистентах для ${domain}`,
  preparedBy: (name) => `Подготовлено: ${name}`,
  periodLabel: 'Сервисный месяц',
  finalLabel: 'Окончательный с',
  range: (from, to) => `${from} – ${to}`,
  headlineHeading: 'Называют ли ассистенты ваш сайт?',
  headlineWindow: (ending, from, to) => `4 ISO-недели до ${ending} (${from} – ${to})`,
  headlineShare: (percent, mentioned, answered) =>
    `${percent} ответов назвали ваш сайт: ${mentioned} из ${answered}.`,
  headlineNone: 'В этом окне ответов не собрано.',
  weeklyHeading: 'Неделя за неделей (скользящие 4 недели до каждой недели)',
  weekColumn: 'Неделя',
  shareColumn: 'Назвали',
  answersColumn: 'Ответы',
  enginesHeading: 'По ассистентам',
  engineColumn: 'Ассистент',
  searchColumn: 'Как отвечает',
  windowColumn: 'Недели',
  engineNames: {
    headline: 'ChatGPT + Perplexity',
    chatgpt: 'ChatGPT',
    perplexity: 'Perplexity',
    gemini: 'Gemini',
    claude: 'Claude',
  },
  searchModes: {
    'web-search': 'Ищет в интернете',
    'model-knowledge': 'Знания модели, без поиска в интернете',
  },
  availability: {
    'no-data-yet': 'нет ответов в этом окне',
    'not-in-plan': 'не входит в тариф этого месяца',
    'not-consented': 'не проверено: нет согласия отправлять вопросы этому ассистенту',
  },
  monthlyHeading: 'Месячные наблюдения',
  singleObservation: (from) => `одно наблюдение, месяц с ${from}`,
  monthlyNone: 'В этом месяце месячного наблюдения нет.',
  competitorsHeading: 'Кого назвали вместо вас',
  competitorsLead: (window) => `Компании, которых назвали ассистенты, с числом ответов, ${window}.`,
  profileNote: 'Названия сопоставляются с текущим профилем вашего сайта.',
  nameColumn: 'Название',
  competitorsNone: 'В этом окне других компаний не названо.',
  domainsHeading: 'Источники, на которые ссылались ответы',
  domainColumn: 'Домен',
  citationsColumn: 'Ссылки',
  domainsNone: 'В этом окне источников не приведено.',
  urlsHeading: 'Страницы, на которые ссылались',
  urlsLead: 'Страницы каталогов, на которые ссылались ответы, обычным текстом.',
  grantHeading: 'Месячное сканирование сайта',
  grantStatus: {
    none: 'В этом месяце не запускалось.',
    running: 'Ещё идёт.',
    finished: 'Завершено.',
    partial: 'Частично: некоторые проверки не выполнены.',
    failed: 'Сканирование этого месяца не завершилось.',
    removed: 'Отчёт сканирования за этот месяц больше не хранится.',
  },
  grantPartialBudget: 'Частично: достигнут месячный лимит расходов.',
  grantPartialNoReason: 'Частично: некоторые проверки не выполнены.',
  grantVoid: 'За этот месяц сделан возврат; отчёт сканирования недоступен.',
  grantRequestLabel: GRANT_SCAN_REQUEST_LABEL.ru,
  grantPlan: (plan) => `Тариф: ${plan}.`,
  grantFinished: (date) => `Завершено ${date}.`,
  grantIssues: (total) => `Находок: ${total}.`,
  severities: { Critical: 'Критичные', High: 'Высокие', Medium: 'Средние', Low: 'Низкие' },
  grantTopIssues: 'Самые важные проблемы',
  grantReportPath: (path) => `Полный отчёт сканирования в вашем кабинете: ${path}`,
  actionsHeading: 'Что исправить',
  actionsOpen: (date) => `Открыто на ${date}`,
  actionsDone: 'Отмечено выполненным в этом месяце',
  actionsResolved: 'Исправление подтверждено проверкой в этом месяце',
  actionsNone: 'В этом месяце здесь ничего нет.',
  actionDated: (title, date) => `${title} (${date})`,
  questionsHeading: (count) => `Вопросы этого месяца (${count})`,
  questionsNone: 'В этом месяце вопросов не задавали.',
  moreRows: (count) => `и ещё ${count}`,
  methodHeading: 'Как это измерено',
  methodLines: [
    'Мы задаём ваши вопросы через официальные API ассистентов с поиском в интернете, без персонализации, из ЕС. Мы показываем тренд и долю упоминаний, а не точную копию того, что видит конкретный человек.',
    'Gemini отвечает из знаний модели, без поиска в интернете.',
    'Каждое число называет ассистентов и недели, которые оно охватывает. Месячное наблюдение — это один ответ на вопрос за месяц.',
  ],
  finalNote: (date) =>
    `Окончательный с ${date}: более поздние недели, изменения вопросов, тарифа, паузы, согласия, проверки сайта и обновления действий не меняют его чисел.`,
  footer: 'Месячный отчёт FluxRadar. Числа — наблюдения за ответами ассистентов, а не гарантии.',
  brandedFooter: 'Месячный отчёт. Числа — наблюдения за ответами ассистентов, а не гарантии.',
  unsupportedGlyphs: (count) =>
    `${count} символ(ов) не имеют начертания во встроенных шрифтах и записаны как Unicode-последовательности вида \\u{9801}.`,
};

export const MONTHLY_REPORT_COPY: Readonly<Record<MonthlyReportLanguage, MonthlyReportCopy>> = {
  en: EN,
  uk: UK,
  ru: RU,
};
