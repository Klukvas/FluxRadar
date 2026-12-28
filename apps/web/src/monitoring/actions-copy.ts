// The words of the actions panel, in every interface language (the draft dialog keeps its own).
//
// The API renders titles only for the digest and the PDF; the panel draws its own from
// the item's kind and params, in the same words (action-copy.ts in the API). Copy that
// must stay true (section 3 I): llms.txt is a proposed convention that no answer engine
// has confirmed using, FAQ markup carries no rich-result promise, a directory is "not
// seen in answers" and never "you are not listed", drafts are suggestions to review, and
// before/after numbers are dated, show n and are never causal.
//
// D-C63: a host the answers chose never appears in a title. Its name stays in the app,
// in the item's description.

import { INTL_LOCALES, type Language } from '../i18n';
import { interfaceRuleTitle } from '../rule-titles';
import type {
  ActionDraftKind,
  ActionItemView,
  ActionSeverity,
  ActionSourceType,
  ActionStatus,
} from './actions-api';
import { formatShare, formatWindowRange, type WeekRange } from './dashboard-api';
import { counted, type PluralForms } from './subscription-plural';
import { keepYearMark } from './year-mark';

type Localized = Readonly<Record<Language, string>>;
type Params = ActionItemView['params'];

const DATE_LOCALES: Readonly<Record<Language, string>> = { ...INTL_LOCALES, en: 'en-GB' };
const MAX_PARAM_TEXT = 120;

/**
 * A calendar day in the account's display time zone; an unknown zone falls back to UTC. The year
 * mark ("р." / "г.") stays with its year when the line wraps.
 */
export function formatActionDay(iso: string, timeZone: string, language: Language): string {
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  const date = new Date(iso);
  try {
    return keepYearMark(
      new Intl.DateTimeFormat(DATE_LOCALES[language], { ...options, timeZone }).format(date),
    );
  } catch {
    return keepYearMark(
      new Intl.DateTimeFormat(DATE_LOCALES[language], { ...options, timeZone: 'UTC' }).format(date),
    );
  }
}

/** Customer-entered text and host names are shown as they are, only shortened. */
function shorten(value: string | number | undefined, fallback: string): string {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text === '') return fallback;
  return text.length > MAX_PARAM_TEXT ? `${text.slice(0, MAX_PARAM_TEXT - 1)}…` : text;
}

const MAX_PAGE_TEXT = 60;
const PAGE_TEXT_HEAD = 20;

function decodedPath(url: string): string {
  let path = url;
  try {
    const parsed = new URL(url);
    path = `${parsed.pathname}${parsed.search}`;
  } catch {
    // Not an absolute address: it is shown as it is.
  }
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

/**
 * The page of the customer's own site a finding is about, as a readable path. A long one is cut
 * in the middle, so two pages that differ only at the end still read differently.
 */
export function pagePathOf(url: string | number | undefined): string | null {
  if (typeof url !== 'string') return null;
  const path = decodedPath(url)
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .trim();
  if (path === '') return null;
  if (path.length <= MAX_PAGE_TEXT) return path;
  return `${path.slice(0, PAGE_TEXT_HEAD)}…${path.slice(PAGE_TEXT_HEAD + 1 - MAX_PAGE_TEXT)}`;
}

const HEALTH_TITLES: Readonly<Record<string, Localized>> = {
  'site-unavailable': {
    en: 'Your site could not be reached',
    uk: 'Ваш сайт не вдалося відкрити',
    ru: 'Ваш сайт не удалось открыть',
  },
  'checker-blocked': {
    en: 'Our check was blocked by your site',
    uk: 'Ваш сайт заблокував нашу перевірку',
    ru: 'Ваш сайт заблокировал нашу проверку',
  },
  'robots-blocks-ai': {
    en: 'Your robots.txt blocks assistant crawlers',
    uk: 'Ваш robots.txt блокує краулери асистентів',
    ru: 'Ваш robots.txt блокирует краулеры ассистентов',
  },
  'certificate-expiring': {
    en: 'Your TLS certificate expires soon',
    uk: 'Ваш TLS-сертифікат скоро спливає',
    ru: 'Ваш TLS-сертификат скоро истекает',
  },
  'certificate-invalid': {
    en: 'Your TLS certificate is invalid',
    uk: 'Ваш TLS-сертифікат недійсний',
    ru: 'Ваш TLS-сертификат недействителен',
  },
  'ttfb-regressed': {
    en: 'Your home page got slower to respond',
    uk: 'Ваша головна сторінка стала повільніше відповідати',
    ru: 'Ваша главная страница стала медленнее отвечать',
  },
  'structured-data-missing': {
    en: 'A page lost its structured data',
    uk: 'Сторінка втратила структуровані дані',
    ru: 'Страница потеряла структурированные данные',
  },
};

const HEALTH_DESCRIPTIONS: Readonly<Record<string, Localized>> = {
  'site-unavailable': {
    en: 'Our weekly check could not open your home page. Open it yourself and check your hosting.',
    uk: 'Наша щотижнева перевірка не змогла відкрити головну сторінку. Відкрийте її самі та перевірте хостинг.',
    ru: 'Наша еженедельная проверка не смогла открыть главную страницу. Откройте её сами и проверьте хостинг.',
  },
  'checker-blocked': {
    en: 'Our check was blocked, so we could not read your pages. Your visitors may be fine.',
    uk: 'Нашу перевірку заблоковано, тож ми не змогли прочитати сторінки. Відвідувачі можуть бачити сайт без проблем.',
    ru: 'Нашу проверку заблокировали, поэтому мы не смогли прочитать страницы. Посетители могут видеть сайт без проблем.',
  },
  'robots-blocks-ai': {
    en: 'Your robots.txt asks some assistant crawlers to stay away. Check that this is what you want.',
    uk: 'Ваш robots.txt просить частину краулерів асистентів не заходити. Перевірте, що це ваш намір.',
    ru: 'Ваш robots.txt просит часть краулеров ассистентов не заходить. Проверьте, что это ваше намерение.',
  },
  'certificate-expiring': {
    en: 'Renew the certificate before it expires, or browsers will warn your visitors.',
    uk: 'Поновіть сертифікат до завершення терміну, інакше браузери попереджатимуть відвідувачів.',
    ru: 'Продлите сертификат до окончания срока, иначе браузеры будут предупреждать посетителей.',
  },
  'certificate-invalid': {
    en: 'Browsers will warn visitors about this certificate. Ask your hosting provider to fix it.',
    uk: 'Браузери попереджатимуть відвідувачів про цей сертифікат. Попросіть хостинг-провайдера виправити.',
    ru: 'Браузеры будут предупреждать посетителей об этом сертификате. Попросите хостинг-провайдера исправить.',
  },
  'ttfb-regressed': {
    en: 'The first byte of your home page now takes noticeably longer than before.',
    uk: 'Перший байт головної сторінки тепер приходить помітно довше, ніж раніше.',
    ru: 'Первый байт главной страницы теперь приходит заметно дольше, чем раньше.',
  },
  'structured-data-missing': {
    en: 'A page that had structured data in earlier checks has none now.',
    uk: 'Сторінка, яка мала структуровані дані в попередніх перевірках, тепер їх не має.',
    ru: 'Страница, у которой были структурированные данные в прошлых проверках, теперь их не имеет.',
  },
};

/** A closed (done, dismissed or resolved) health item says nothing that may no longer hold. */
const CLOSED_HEALTH_DESCRIPTIONS: Readonly<Record<string, Localized>> = {
  'site-unavailable': {
    en: 'Our weekly check could not open your home page at the time.',
    uk: 'Наша щотижнева перевірка тоді не змогла відкрити головну сторінку.',
    ru: 'Наша еженедельная проверка тогда не смогла открыть главную страницу.',
  },
  'checker-blocked': {
    en: 'Our check was blocked at the time, so we could not read your pages.',
    uk: 'Нашу перевірку тоді було заблоковано, тож ми не змогли прочитати сторінки.',
    ru: 'Нашу проверку тогда заблокировали, поэтому мы не смогли прочитать страницы.',
  },
  'robots-blocks-ai': {
    en: 'Your robots.txt asked some assistant crawlers to stay away.',
    uk: 'Ваш robots.txt просив частину краулерів асистентів не заходити.',
    ru: 'Ваш robots.txt просил часть краулеров ассистентов не заходить.',
  },
  'certificate-expiring': {
    en: 'The certificate was close to its expiry date when it was checked.',
    uk: 'Під час перевірки сертифікат був близько до завершення терміну.',
    ru: 'Во время проверки сертификат был близок к окончанию срока.',
  },
  'certificate-invalid': {
    en: 'A check found this certificate invalid.',
    uk: 'Перевірка виявила, що цей сертифікат недійсний.',
    ru: 'Проверка обнаружила, что этот сертификат недействителен.',
  },
  'ttfb-regressed': {
    en: 'The first byte of your home page took noticeably longer than before.',
    uk: 'Перший байт головної сторінки приходив помітно довше, ніж раніше.',
    ru: 'Первый байт главной страницы приходил заметно дольше, чем раньше.',
  },
  'structured-data-missing': {
    en: 'A page that had structured data in earlier checks had none.',
    uk: 'Сторінка, яка мала структуровані дані в попередніх перевірках, їх не мала.',
    ru: 'Страница, у которой были структурированные данные в прошлых проверках, их не имела.',
  },
};

const GENERIC_HEALTH_TITLE: Localized = {
  en: 'Fix a problem found by the weekly check',
  uk: 'Виправте проблему, знайдену щотижневою перевіркою',
  ru: 'Исправьте проблему, найденную еженедельной проверкой',
};
const GENERIC_HEALTH_DESCRIPTION: Localized = {
  en: 'The weekly check found a problem here. Look at it and fix it if it applies.',
  uk: 'Щотижнева перевірка знайшла тут проблему. Погляньте на неї та виправте, якщо вона стосується вас.',
  ru: 'Еженедельная проверка нашла здесь проблему. Посмотрите на неё и исправьте, если она вас касается.',
};
const GENERIC_CLOSED_HEALTH_DESCRIPTION: Localized = {
  en: 'The weekly check found a problem here.',
  uk: 'Щотижнева перевірка знайшла тут проблему.',
  ru: 'Еженедельная проверка нашла здесь проблему.',
};

const LLMS_TITLE: Localized = {
  en: 'Consider adding an llms.txt file',
  uk: 'Розгляньте додавання файлу llms.txt',
  ru: 'Рассмотрите добавление файла llms.txt',
};
const LLMS_DESCRIPTION: Localized = {
  en: 'llms.txt is a proposed convention that no answer engine has confirmed using. Adding it is optional.',
  uk: 'llms.txt — запропонована конвенція, використання якої жоден рушій відповідей не підтвердив. Додавати його необов’язково.',
  ru: 'llms.txt — предложенная конвенция, использование которой ни один движок ответов не подтвердил. Добавлять его необязательно.',
};

const SCAN_ISSUE_DESCRIPTION: Localized = {
  en: 'Found by your monthly scan. Open the scan’s issues in your account for where it is and how to fix it.',
  uk: 'Знайдено місячним скануванням. Відкрийте проблеми сканування у вашому кабінеті, щоб побачити, де це і як виправити.',
  ru: 'Найдено месячным сканированием. Откройте проблемы сканирования в вашем кабинете, чтобы увидеть, где это и как исправить.',
};

/** A directory found in the answers has no name but its host. */
function answerFoundDirectoryTitle(language: Language, host: string): string {
  switch (language) {
    case 'en':
      return `Appear on ${host}, which the answers often cite`;
    case 'uk':
      return `З’явіться на ${host}, який відповіді часто цитують`;
    case 'ru':
      return `Появитесь на ${host}, который ответы часто цитируют`;
  }
}

const QUESTION_DESCRIPTION: Localized = {
  en: 'Your business was not mentioned for this question in the last 4 weeks, and no page of your site seems to address it.',
  uk: 'Вашого бізнесу не згадали за цим запитанням за останні 4 тижні, і жодна сторінка сайту, схоже, не відповідає на нього.',
  ru: 'Вашего бизнеса не упомянули по этому вопросу за последние 4 недели, и ни одна страница сайта, похоже, не отвечает на него.',
};
const CLOSED_QUESTION_DESCRIPTION: Localized = {
  en: 'This item was opened because your business was not mentioned for this question in the answers.',
  uk: 'Цей пункт створено, бо вашого бізнесу не згадали за цим запитанням у відповідях.',
  ru: 'Этот пункт создан, потому что вашего бизнеса не упомянули по этому вопросу в ответах.',
};

function directoryName(params: Params): string {
  return shorten(params.directoryName, shorten(params.domain, '?'));
}

function directoryTitle(language: Language, name: string): string {
  switch (language) {
    case 'en':
      return `Appear on ${name}`;
    case 'uk':
      return `З’явіться на ${name}`;
    case 'ru':
      return `Появитесь на ${name}`;
  }
}

function questionTitle(language: Language, question: string): string {
  switch (language) {
    case 'en':
      return `Add a page that answers: ${question}`;
    case 'uk':
      return `Додайте сторінку, що відповідає на запитання: ${question}`;
    case 'ru':
      return `Добавьте страницу, отвечающую на вопрос: ${question}`;
  }
}

function directoryDescription(language: Language, name: string, isClosed: boolean): string {
  // A closed item must not say the business "was not seen there": that may no longer hold.
  if (isClosed) {
    switch (language) {
      case 'en':
        return `${name} is a directory for your market.`;
      case 'uk':
        return `${name} — каталог вашого ринку.`;
      case 'ru':
        return `${name} — каталог вашего рынка.`;
    }
  }
  switch (language) {
    case 'en':
      return `${name} is a directory for your market; your business was not seen there in answers.`;
    case 'uk':
      return `${name} — каталог вашого ринку; у відповідях вашого бізнесу там не побачили.`;
    case 'ru':
      return `${name} — каталог вашего рынка; в ответах вашего бизнеса там не увидели.`;
  }
}

type TitledItem = Pick<ActionItemView, 'kind' | 'params'>;
type DescribedItem = TitledItem & Pick<ActionItemView, 'status'>;

/** The item's title. A health card shows its page on the detail line; see `actionName`. */
export function actionTitle(item: TitledItem, language: Language): string {
  const { params } = item;
  switch (item.kind) {
    case 'fix-health': {
      const findingKind = String(params.findingKind ?? '');
      if (findingKind === 'page-rule' && typeof params.ruleId === 'string') {
        return interfaceRuleTitle(params.ruleId, language);
      }
      return (HEALTH_TITLES[findingKind] ?? GENERIC_HEALTH_TITLE)[language];
    }
    case 'add-llms-txt':
      return LLMS_TITLE[language];
    case 'fix-scan-issue':
      return interfaceRuleTitle(String(params.ruleId ?? ''), language);
    case 'appear-in-directory':
      return params.origin === 'found-in-answers'
        ? answerFoundDirectoryTitle(language, shorten(params.domain, '?'))
        : directoryTitle(language, directoryName(params));
    case 'page-for-question':
      return questionTitle(language, shorten(params.question, '?'));
  }
}

/**
 * The title with the page a health finding is about: what tells two cards of one kind apart
 * where no detail line is beside it (button names, announcements, the draft dialog).
 */
export function actionName(item: TitledItem, language: Language): string {
  const title = actionTitle(item, language);
  const page = item.kind === 'fix-health' ? pagePathOf(item.params.url) : null;
  return page === null ? title : `${title} (${page})`;
}

/**
 * Done, dismissed and resolved items speak in the past tense: once an item is closed nothing
 * re-checks it, so it must not state a finding that may no longer hold. The API's action-copy.ts
 * draws the same line for the PDF.
 */
function isClosedStatus(status: ActionStatus): boolean {
  return status === 'done' || status === 'dismissed' || status === 'resolved';
}

/** Why it matters: one sentence. Closed items speak in the past tense. */
export function actionDescription(item: DescribedItem, language: Language): string {
  const { params } = item;
  const isClosed = isClosedStatus(item.status);
  switch (item.kind) {
    case 'fix-health': {
      const findingKind = String(params.findingKind ?? '');
      return isClosed
        ? (CLOSED_HEALTH_DESCRIPTIONS[findingKind] ?? GENERIC_CLOSED_HEALTH_DESCRIPTION)[language]
        : (HEALTH_DESCRIPTIONS[findingKind] ?? GENERIC_HEALTH_DESCRIPTION)[language];
    }
    case 'add-llms-txt':
      return LLMS_DESCRIPTION[language];
    case 'fix-scan-issue':
      return SCAN_ISSUE_DESCRIPTION[language];
    case 'appear-in-directory':
      return directoryDescription(language, directoryName(params), isClosed);
    case 'page-for-question':
      return (isClosed ? CLOSED_QUESTION_DESCRIPTION : QUESTION_DESCRIPTION)[language];
  }
}

/** "in 1 answer", "in 2 answers": the plural each language needs for a count. */
function citedPhrase(language: Language, count: number): string {
  const singular = count % 10 === 1 && count % 100 !== 11;
  switch (language) {
    case 'en':
      return `Cited in ${count === 1 ? '1 answer' : `${count} answers`} in the last 4 weeks`;
    case 'uk':
      return `Цитується у ${count} ${singular ? 'відповіді' : 'відповідях'} за останні 4 тижні`;
    case 'ru':
      return `Цитируется в ${count} ${singular ? 'ответе' : 'ответах'} за последние 4 недели`;
  }
}

function weeksPhrase(language: Language, weeks: number): string {
  const lastDigit = weeks % 10;
  const isTeen = weeks % 100 >= 11 && weeks % 100 <= 14;
  const isFew = lastDigit >= 2 && lastDigit <= 4 && !isTeen;
  switch (language) {
    case 'en':
      return `${weeks} weeks`;
    case 'uk':
      return `${weeks} ${isFew ? 'тижні' : 'тижнів'}`;
    case 'ru':
      return `${weeks} ${isFew ? 'недели' : 'недель'}`;
  }
}

const DAYS_LEFT: Readonly<Record<'uk' | 'ru', readonly [PluralForms, string]>> = {
  uk: [['день', 'дні', 'днів'], 'Залишилось'],
  ru: [['день', 'дня', 'дней'], 'Осталось'],
};
const DAYS_LEFT_ONE: Readonly<Record<'uk' | 'ru', string>> = { uk: 'Залишився', ru: 'Остался' };

/** "Залишилось 5 днів": the verb agrees with the number (1 день, 2 дні, 5 днів). */
function daysLeftPhrase(language: 'uk' | 'ru', days: number): string {
  const [forms, verb] = DAYS_LEFT[language];
  const isOne = days % 10 === 1 && days % 100 !== 11;
  return `${isOne ? DAYS_LEFT_ONE[language] : verb} ${counted(language, days, forms)}`;
}

export interface ActionsCopy {
  readonly windowTitle: string;
  readonly title: string;
  readonly intro: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly retry: string;
  readonly emptyTitle: string;
  readonly emptyBody: string;
  readonly noOpenItems: string;
  readonly severityHeading: (severity: ActionSeverity, count: number) => string;
  readonly closedSummary: (count: number) => string;
  readonly showMoreSummary: (count: number) => string;
  readonly readOnlyNote: string;
  readonly refreshFailed: string;
  readonly source: (type: ActionSourceType, date: string | null) => string;
  readonly status: (status: ActionStatus, date: string | null) => string;
  readonly notSeenSince: (date: string) => string;
  readonly evidence: (citations: number) => string;
  readonly detail: (item: ActionItemView) => string | null;
  readonly impactTitle: string;
  readonly impactBaseline: (impact: ImpactNumbers) => string;
  readonly impactAfter: (impact: ImpactNumbers & { readonly weeks: number }) => string;
  readonly impactPending: string;
  readonly impactNote: string;
  readonly done: string;
  readonly dismiss: string;
  readonly reopen: string;
  readonly commandFor: (command: 'done' | 'dismiss' | 'reopen', title: string) => string;
  readonly announce: (command: 'done' | 'dismiss' | 'reopen', title: string) => string;
  readonly scanPointer: (reportsLabel: string) => string;
  readonly openScan: string;
  readonly openScanFor: (title: string) => string;
  readonly draftButton: Readonly<Record<ActionDraftKind, string>>;
  readonly draftButtonFor: (kind: ActionDraftKind, title: string) => string;
  readonly errors: Readonly<Record<string, string>>;
  readonly genericError: string;
  readonly dismissError: string;
}

export interface ImpactNumbers {
  readonly share: number | null;
  readonly answered: number;
  readonly window: string | null;
  readonly scope: 'headline' | 'question';
}

export function impactNumbers(
  part: {
    readonly share: number | null;
    readonly answered: number;
    readonly window: WeekRange | null;
  },
  scope: 'headline' | 'question',
  language: Language,
): ImpactNumbers {
  return {
    share: part.share,
    answered: part.answered,
    window: part.window === null ? null : formatWindowRange(part.window, language),
    scope,
  };
}

function impactLine(label: string, numbers: ImpactNumbers, words: ImpactWords): string {
  const share = numbers.share === null ? words.noShare : formatShare(numbers.share);
  const scope = numbers.scope === 'question' ? words.questionScope : words.headlineScope;
  const detail = [`n = ${numbers.answered}`, numbers.window].filter(
    (part): part is string => part !== null,
  );
  return `${label}: ${share} ${scope} (${detail.join(', ')})`;
}

interface ImpactWords {
  readonly noShare: string;
  readonly headlineScope: string;
  readonly questionScope: string;
}

const EN_IMPACT: ImpactWords = {
  noShare: 'no share yet',
  headlineScope: 'of answers named your site',
  questionScope: 'of answers to this question named your site',
};
const UK_IMPACT: ImpactWords = {
  noShare: 'частки ще немає',
  headlineScope: 'відповідей називали ваш сайт',
  questionScope: 'відповідей на це запитання називали ваш сайт',
};
const RU_IMPACT: ImpactWords = {
  noShare: 'доли пока нет',
  headlineScope: 'ответов называли ваш сайт',
  questionScope: 'ответов на этот вопрос называли ваш сайт',
};

const EN_SOURCES: Readonly<Record<ActionSourceType, string>> = {
  health: 'Weekly health check',
  'grant-scan': 'Monthly scan',
  answers: 'AI answers',
  questions: 'Your questions',
};
const UK_SOURCES: Readonly<Record<ActionSourceType, string>> = {
  health: 'Щотижнева перевірка стану',
  'grant-scan': 'Місячне сканування',
  answers: 'Відповіді ШІ',
  questions: 'Ваші запитання',
};
const RU_SOURCES: Readonly<Record<ActionSourceType, string>> = {
  health: 'Еженедельная проверка состояния',
  'grant-scan': 'Месячное сканирование',
  answers: 'Ответы ИИ',
  questions: 'Ваши вопросы',
};

/** The kind-specific facts the API puts in params, shown plainly under the description. */
function detailOf(
  item: ActionItemView,
  labels: {
    readonly crawlers: string;
    readonly daysLeft: (days: number) => string;
    readonly page: string;
  },
): string | null {
  const { params } = item;
  if (item.kind === 'fix-health' && params.findingKind === 'robots-blocks-ai') {
    return params.agents === undefined ? null : `${labels.crawlers}: ${shorten(params.agents, '')}`;
  }
  if (item.kind === 'fix-health' && params.findingKind === 'certificate-expiring') {
    return typeof params.daysLeft === 'number' ? labels.daysLeft(params.daysLeft) : null;
  }
  if (item.kind === 'fix-scan-issue' && typeof params.targetUrl === 'string') {
    return `${labels.page}: ${shorten(params.targetUrl, '')}`;
  }
  const page = item.kind === 'fix-health' ? pagePathOf(params.url) : null;
  return page === null ? null : `${labels.page}: ${page}`;
}

const EN: ActionsCopy = {
  windowTitle: 'Monitoring',
  title: 'What to fix',
  intro:
    'Suggestions from your weekly checks, your monthly scan and the AI answers. Each one is a suggestion to review, not a promise of a result.',
  loading: 'Loading what to fix…',
  loadFailed: 'Could not load the list of fixes.',
  retry: 'Try again',
  emptyTitle: 'Nothing to fix right now.',
  emptyBody:
    'We check your site every week and add an item here when something needs your attention.',
  noOpenItems: 'Nothing is open right now.',
  severityHeading: (severity, count) =>
    `${{ critical: 'Critical', warning: 'Worth fixing', info: 'Suggestions' }[severity]} (${count})`,
  closedSummary: (count) => `Done, dismissed and fixed (${count})`,
  showMoreSummary: (count) =>
    `Show ${counted('en', count, ['more open item', 'more open items', 'more open items'])}`,
  readOnlyNote:
    'You can read this list, but changing items needs an active subscription, so there are no buttons.',
  refreshFailed: 'The list could not be reloaded, so what you see may be out of date.',
  source: (type, date) =>
    `Source: ${date === null ? EN_SOURCES[type] : `${EN_SOURCES[type]}, ${date}`}`,
  status: (status, date) => {
    switch (status) {
      case 'open':
        return date === null ? 'Open' : `Open since ${date}`;
      case 'done':
        return date === null ? 'Marked done' : `Marked done on ${date}`;
      case 'dismissed':
        return date === null ? 'Dismissed' : `Dismissed on ${date}`;
      case 'resolved':
        return date === null ? 'Fixed' : `Fixed: the check on ${date} no longer found this`;
    }
  },
  notSeenSince: (date) => `Not yet seen in answers since ${date}`,
  evidence: (citations) => citedPhrase('en', citations),
  detail: (item) =>
    detailOf(item, {
      crawlers: 'Crawlers',
      daysLeft: (days) => `${days} ${days === 1 ? 'day' : 'days'} left`,
      page: 'Page',
    }),
  impactTitle: 'Visibility since you marked this done',
  impactBaseline: (numbers) => impactLine('Before', numbers, EN_IMPACT),
  impactAfter: (numbers) =>
    impactLine(`After ${weeksPhrase('en', numbers.weeks)}`, numbers, EN_IMPACT),
  impactPending: 'After: not enough weeks of checks yet (it needs 2).',
  impactNote: 'The numbers sit side by side. Other things may have changed too.',
  done: 'Done',
  dismiss: 'Dismiss',
  reopen: 'Reopen',
  commandFor: (command, title) =>
    `${{ done: 'Done', dismiss: 'Dismiss', reopen: 'Reopen' }[command]}: ${title}`,
  announce: (command, title) =>
    `${{ done: 'Marked done', dismiss: 'Dismissed', reopen: 'Reopened' }[command]}: ${title}`,
  scanPointer: (reportsLabel) =>
    `This issue is described in the scan report. Open “${reportsLabel}” at the top of this page.`,
  openScan: 'Open the scan’s issues',
  openScanFor: (title) => `Open the scan’s issues for: ${title}`,
  draftButton: { faq: 'Draft FAQ', schema: 'Draft schema markup', 'llms-txt': 'Draft llms.txt' },
  draftButtonFor: (kind, title) =>
    `${{ faq: 'Draft FAQ', schema: 'Draft schema markup', 'llms-txt': 'Draft llms.txt' }[kind]}: ${title}`,
  errors: {
    ACTION_STATUS_CONFLICT:
      'This item changed since the list was loaded. The list is reloaded, so check it and try again.',
    NOT_FOUND: 'This item is gone. The list is reloaded.',
    RATE_LIMITED: 'Too many changes in a short time. Wait a moment and try again.',
    MONITORING_NOT_AVAILABLE: 'Changing items needs an active subscription.',
  },
  genericError: 'The change could not be saved. Try again.',
  dismissError: 'Dismiss this message',
};

const UK: ActionsCopy = {
  windowTitle: 'Моніторинг',
  title: 'Що виправити',
  intro:
    'Пропозиції за щотижневими перевірками, місячним скануванням і відповідями ШІ. Кожна — це пропозиція для перегляду, а не обіцянка результату.',
  loading: 'Завантажуємо, що виправити…',
  loadFailed: 'Не вдалося завантажити список виправлень.',
  retry: 'Спробувати ще раз',
  emptyTitle: 'Зараз нічого виправляти.',
  emptyBody: 'Ми перевіряємо ваш сайт щотижня й додамо сюди пункт, коли щось потребуватиме уваги.',
  noOpenItems: 'Зараз відкритих пунктів немає.',
  severityHeading: (severity, count) =>
    `${{ critical: 'Критично', warning: 'Варто виправити', info: 'Пропозиції' }[severity]} (${count})`,
  closedSummary: (count) => `Виконані, відхилені й виправлені (${count})`,
  showMoreSummary: (count) =>
    `Показати ще ${counted('uk', count, ['відкритий пункт', 'відкриті пункти', 'відкритих пунктів'])}`,
  readOnlyNote:
    'Список можна читати, але щоб змінювати пункти, потрібна активна підписка, тому кнопок немає.',
  refreshFailed: 'Не вдалося оновити список, тож те, що ви бачите, може бути застарілим.',
  source: (type, date) =>
    `Джерело: ${date === null ? UK_SOURCES[type] : `${UK_SOURCES[type]}, ${date}`}`,
  status: (status, date) => {
    switch (status) {
      case 'open':
        return date === null ? 'Відкрито' : `Відкрито з ${date}`;
      case 'done':
        return date === null ? 'Позначено виконаним' : `Позначено виконаним ${date}`;
      case 'dismissed':
        return date === null ? 'Відхилено' : `Відхилено ${date}`;
      case 'resolved':
        return date === null ? 'Виправлено' : `Виправлено: перевірка ${date} цього вже не знайшла`;
    }
  },
  notSeenSince: (date) => `Поки не видно у відповідях з ${date}`,
  evidence: (citations) => citedPhrase('uk', citations),
  detail: (item) =>
    detailOf(item, {
      crawlers: 'Краулери',
      daysLeft: (days) => daysLeftPhrase('uk', days),
      page: 'Сторінка',
    }),
  impactTitle: 'Видимість відтоді, як ви позначили це виконаним',
  impactBaseline: (numbers) => impactLine('До', numbers, UK_IMPACT),
  impactAfter: (numbers) =>
    impactLine(`Через ${weeksPhrase('uk', numbers.weeks)}`, numbers, UK_IMPACT),
  impactPending: 'Після: ще замало тижнів перевірок (потрібно 2).',
  impactNote: 'Числа подано поруч. Могло змінитися й інше.',
  done: 'Готово',
  dismiss: 'Відхилити',
  reopen: 'Відкрити знову',
  commandFor: (command, title) =>
    `${{ done: 'Готово', dismiss: 'Відхилити', reopen: 'Відкрити знову' }[command]}: ${title}`,
  announce: (command, title) =>
    `${{ done: 'Позначено виконаним', dismiss: 'Відхилено', reopen: 'Відкрито знову' }[command]}: ${title}`,
  scanPointer: (reportsLabel) =>
    `Цю проблему описано у звіті сканування. Відкрийте «${reportsLabel}» угорі сторінки.`,
  openScan: 'Відкрити проблеми сканування',
  openScanFor: (title) => `Відкрити проблеми сканування: ${title}`,
  draftButton: {
    faq: 'Чернетка FAQ',
    schema: 'Чернетка розмітки schema',
    'llms-txt': 'Чернетка llms.txt',
  },
  draftButtonFor: (kind, title) =>
    `${
      {
        faq: 'Чернетка FAQ',
        schema: 'Чернетка розмітки schema',
        'llms-txt': 'Чернетка llms.txt',
      }[kind]
    }: ${title}`,
  errors: {
    ACTION_STATUS_CONFLICT:
      'Цей пункт змінився після завантаження списку. Список оновлено: перевірте його й спробуйте ще раз.',
    NOT_FOUND: 'Цього пункту вже немає. Список оновлено.',
    RATE_LIMITED: 'Забагато змін за короткий час. Зачекайте трохи й спробуйте ще раз.',
    MONITORING_NOT_AVAILABLE: 'Щоб змінювати пункти, потрібна активна підписка.',
  },
  genericError: 'Не вдалося зберегти зміну. Спробуйте ще раз.',
  dismissError: 'Закрити це повідомлення',
};

const RU: ActionsCopy = {
  windowTitle: 'Мониторинг',
  title: 'Что исправить',
  intro:
    'Предложения по еженедельным проверкам, месячному сканированию и ответам ИИ. Каждое — предложение для просмотра, а не обещание результата.',
  loading: 'Загружаем, что исправить…',
  loadFailed: 'Не удалось загрузить список исправлений.',
  retry: 'Попробовать ещё раз',
  emptyTitle: 'Сейчас нечего исправлять.',
  emptyBody:
    'Мы проверяем ваш сайт каждую неделю и добавим сюда пункт, когда что-то потребует внимания.',
  noOpenItems: 'Сейчас открытых пунктов нет.',
  severityHeading: (severity, count) =>
    `${{ critical: 'Критично', warning: 'Стоит исправить', info: 'Предложения' }[severity]} (${count})`,
  closedSummary: (count) => `Выполненные, отклонённые и исправленные (${count})`,
  showMoreSummary: (count) =>
    `Показать ещё ${counted('ru', count, ['открытый пункт', 'открытых пункта', 'открытых пунктов'])}`,
  readOnlyNote:
    'Список можно читать, но чтобы менять пункты, нужна активная подписка, поэтому кнопок нет.',
  refreshFailed: 'Не удалось обновить список, поэтому то, что вы видите, может быть устаревшим.',
  source: (type, date) =>
    `Источник: ${date === null ? RU_SOURCES[type] : `${RU_SOURCES[type]}, ${date}`}`,
  status: (status, date) => {
    switch (status) {
      case 'open':
        return date === null ? 'Открыто' : `Открыто с ${date}`;
      case 'done':
        return date === null ? 'Отмечено выполненным' : `Отмечено выполненным ${date}`;
      case 'dismissed':
        return date === null ? 'Отклонено' : `Отклонено ${date}`;
      case 'resolved':
        return date === null ? 'Исправлено' : `Исправлено: проверка ${date} этого уже не нашла`;
    }
  },
  notSeenSince: (date) => `Пока не видно в ответах с ${date}`,
  evidence: (citations) => citedPhrase('ru', citations),
  detail: (item) =>
    detailOf(item, {
      crawlers: 'Краулеры',
      daysLeft: (days) => daysLeftPhrase('ru', days),
      page: 'Страница',
    }),
  impactTitle: 'Видимость с тех пор, как вы отметили это выполненным',
  impactBaseline: (numbers) => impactLine('До', numbers, RU_IMPACT),
  impactAfter: (numbers) =>
    impactLine(`Через ${weeksPhrase('ru', numbers.weeks)}`, numbers, RU_IMPACT),
  impactPending: 'После: пока мало недель проверок (нужно 2).',
  impactNote: 'Числа приведены рядом. Могло измениться и другое.',
  done: 'Готово',
  dismiss: 'Отклонить',
  reopen: 'Открыть снова',
  commandFor: (command, title) =>
    `${{ done: 'Готово', dismiss: 'Отклонить', reopen: 'Открыть снова' }[command]}: ${title}`,
  announce: (command, title) =>
    `${{ done: 'Отмечено выполненным', dismiss: 'Отклонено', reopen: 'Открыто снова' }[command]}: ${title}`,
  scanPointer: (reportsLabel) =>
    `Эта проблема описана в отчёте сканирования. Откройте «${reportsLabel}» вверху страницы.`,
  openScan: 'Открыть проблемы сканирования',
  openScanFor: (title) => `Открыть проблемы сканирования: ${title}`,
  draftButton: {
    faq: 'Черновик FAQ',
    schema: 'Черновик разметки schema',
    'llms-txt': 'Черновик llms.txt',
  },
  draftButtonFor: (kind, title) =>
    `${
      {
        faq: 'Черновик FAQ',
        schema: 'Черновик разметки schema',
        'llms-txt': 'Черновик llms.txt',
      }[kind]
    }: ${title}`,
  errors: {
    ACTION_STATUS_CONFLICT:
      'Этот пункт изменился после загрузки списка. Список обновлён: проверьте его и попробуйте ещё раз.',
    NOT_FOUND: 'Этого пункта больше нет. Список обновлён.',
    RATE_LIMITED:
      'Слишком много изменений за короткое время. Подождите немного и попробуйте ещё раз.',
    MONITORING_NOT_AVAILABLE: 'Чтобы менять пункты, нужна активная подписка.',
  },
  genericError: 'Не удалось сохранить изменение. Попробуйте ещё раз.',
  dismissError: 'Закрыть это сообщение',
};

export const actionsCopy: Readonly<Record<Language, ActionsCopy>> = { en: EN, uk: UK, ru: RU };
