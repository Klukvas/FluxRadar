// API-side titles and short descriptions of an action, for the digest and the PDF. The web
// renders the panel from its own copy by kind and params; this file serves the surfaces the
// API writes itself.
//
// Copy that must stay true (§3 I): llms.txt is a proposed convention that no answer engine has
// confirmed using, so nothing here promises an effect; a directory is "not seen in answers",
// never "you are not listed"; a blocked check says OUR check was blocked and that visitors may
// be fine. Titles of scan issues come from the rule catalogue, never from engine-written text.

import { ruleTitle, type FindingLanguage } from '@fluxradar/rules';
import type { ActionKind } from '@fluxradar/contracts';

export type ActionCopyLanguage = 'en' | 'uk' | 'ru';
export type ActionCopyParams = Readonly<Record<string, string | number>>;

type Localized = Readonly<Record<ActionCopyLanguage, string>>;

const MAX_PARAM_TEXT = 120;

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

/** The scan report has no Russian rule titles; it reads the Ukrainian ones. */
function reportLanguage(language: ActionCopyLanguage): FindingLanguage {
  return language === 'en' ? 'en' : 'uk';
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

/**
 * What a closed (done, dismissed or resolved) health item may say: past tense, and nothing that is a present
 * warning, because the finding may no longer hold.
 */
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

const GENERIC_CLOSED_HEALTH_DESCRIPTION: Localized = {
  en: 'The weekly check found a problem here.',
  uk: 'Щотижнева перевірка знайшла тут проблему.',
  ru: 'Еженедельная проверка нашла здесь проблему.',
};

const GENERIC_HEALTH_TITLE: Localized = {
  en: 'Fix a problem found by the weekly check',
  uk: 'Виправте проблему, знайдену щотижневою перевіркою',
  ru: 'Исправьте проблему, найденную еженедельной проверкой',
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

function directoryTitle(language: ActionCopyLanguage, name: string): string {
  switch (language) {
    case 'en':
      return `Appear on ${name}`;
    case 'uk':
      return `З’явіться на ${name}`;
    case 'ru':
      return `Появитесь на ${name}`;
  }
}

/**
 * A directory found in the answers has no name but its host. For the list and the PDF only:
 * email and messages never carry that host and use `citedSitesTitle` (D-C63, D-C84).
 */
function answerFoundDirectoryTitle(language: ActionCopyLanguage, host: string): string {
  switch (language) {
    case 'en':
      return `Appear on ${host}, which the answers often cite`;
    case 'uk':
      return `З’явіться на ${host}, який відповіді часто цитують`;
    case 'ru':
      return `Появитесь на ${host}, который ответы часто цитируют`;
  }
}

/** One title, naming no host, for all the directories found in the answers. */
export function citedSitesTitle(language: ActionCopyLanguage, count: number): string {
  const singular = count % 10 === 1 && count % 100 !== 11;
  switch (language) {
    case 'en':
      return count === 1
        ? 'Appear on a site the answers often cite'
        : `Appear on ${count} sites the answers often cite`;
    case 'uk':
      if (count === 1) return 'З’явіться на сайті, який відповіді часто цитують';
      return singular
        ? `З’явіться на ${count} сайті, який відповіді часто цитують`
        : `З’явіться на ${count} сайтах, які відповіді часто цитують`;
    case 'ru':
      if (count === 1) return 'Появитесь на сайте, который ответы часто цитируют';
      return singular
        ? `Появитесь на ${count} сайте, который ответы часто цитируют`
        : `Появитесь на ${count} сайтах, которые ответы часто цитируют`;
  }
}

/** "in 1 answer", "in 2 answers": the plural each language needs for a count. */
function answersPhrase(language: ActionCopyLanguage, count: number): string {
  const singular = count % 10 === 1 && count % 100 !== 11;
  switch (language) {
    case 'en':
      return count === 1 ? '1 answer' : `${count} answers`;
    case 'uk':
      return singular ? `${count} відповіді` : `${count} відповідях`;
    case 'ru':
      return singular ? `${count} ответе` : `${count} ответах`;
  }
}

function directoryDescription(
  language: ActionCopyLanguage,
  name: string,
  answers: number,
  status: ActionCopyStatus,
): string {
  // A closed item must not say the business "was not seen there": that may no longer hold.
  if (isClosed(status)) {
    switch (language) {
      case 'en':
        return `${name} is a directory for your market.`;
      case 'uk':
        return `${name} — каталог вашого ринку.`;
      case 'ru':
        return `${name} — каталог вашего рынка.`;
    }
  }
  const counted = answers > 0;
  switch (language) {
    case 'en':
      return counted
        ? `${name} was cited in ${answersPhrase(language, answers)} in the last 4 weeks, and your business was not seen there.`
        : `${name} is a directory for your market; your business was not seen there in answers.`;
    case 'uk':
      return counted
        ? `${name} цитується у ${answersPhrase(language, answers)} за останні 4 тижні, а вашого бізнесу там не побачили.`
        : `${name} — каталог вашого ринку; у відповідях вашого бізнесу там не побачили.`;
    case 'ru':
      return counted
        ? `${name} цитируется в ${answersPhrase(language, answers)} за последние 4 недели, а вашего бизнеса там не увидели.`
        : `${name} — каталог вашего рынка; в ответах вашего бизнеса там не увидели.`;
  }
}

function questionTitle(language: ActionCopyLanguage, question: string): string {
  switch (language) {
    case 'en':
      return `Add a page that answers: ${question}`;
    case 'uk':
      return `Додайте сторінку, що відповідає на запитання: ${question}`;
    case 'ru':
      return `Добавьте страницу, отвечающую на вопрос: ${question}`;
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

export type ActionCopyStatus = 'open' | 'done' | 'dismissed' | 'resolved';
type TitledAction = {
  readonly kind: ActionKind;
  readonly params: ActionCopyParams;
};
/** The description reads the status: what a closed item may say differs from an open one. */
type DescribedAction = TitledAction & { readonly status: ActionCopyStatus };

/**
 * Done, dismissed and resolved items must not state a finding that may no longer hold. The web's
 * actions-copy.ts draws the same line (action-copy.parity.test.ts keeps them together).
 */
function isClosed(status: ActionCopyStatus): boolean {
  return status === 'done' || status === 'dismissed' || status === 'resolved';
}

function healthTitle(params: ActionCopyParams, language: ActionCopyLanguage): string {
  const findingKind = String(params.findingKind ?? '');
  if (findingKind === 'page-rule' && typeof params.ruleId === 'string') {
    return ruleTitle(params.ruleId, reportLanguage(language));
  }
  return (HEALTH_TITLES[findingKind] ?? GENERIC_HEALTH_TITLE)[language];
}

/**
 * Title in the account's language. Scan issues use the rule catalogue. A health finding about
 * one page ends with its path: the digest and the PDF have no detail line to tell pages apart.
 */
export function actionTitle(action: TitledAction, language: ActionCopyLanguage): string {
  const { params } = action;
  switch (action.kind) {
    case 'fix-health': {
      const page = pagePathOf(params.url);
      const title = healthTitle(params, language);
      return page === null ? title : `${title} (${page})`;
    }
    case 'add-llms-txt':
      return LLMS_TITLE[language];
    case 'fix-scan-issue':
      return ruleTitle(String(params.ruleId ?? ''), reportLanguage(language));
    case 'appear-in-directory': {
      const host = shorten(params.domain, '?');
      return params.origin === 'found-in-answers'
        ? answerFoundDirectoryTitle(language, host)
        : directoryTitle(language, shorten(params.directoryName, host));
    }
    case 'page-for-question':
      return questionTitle(language, shorten(params.question, '?'));
  }
}

/** One sentence for the PDF. The digest shows titles only. */
export function actionDescription(action: DescribedAction, language: ActionCopyLanguage): string {
  const { params } = action;
  const closed = isClosed(action.status);
  switch (action.kind) {
    case 'fix-health': {
      const findingKind = String(params.findingKind ?? '');
      return closed
        ? (CLOSED_HEALTH_DESCRIPTIONS[findingKind] ?? GENERIC_CLOSED_HEALTH_DESCRIPTION)[language]
        : (HEALTH_DESCRIPTIONS[findingKind] ?? GENERIC_HEALTH_TITLE)[language];
    }
    case 'add-llms-txt':
      return LLMS_DESCRIPTION[language];
    case 'fix-scan-issue':
      return SCAN_ISSUE_DESCRIPTION[language];
    case 'appear-in-directory': {
      const name = shorten(params.directoryName, shorten(params.domain, '?'));
      return directoryDescription(language, name, Number(params.citations ?? 0), action.status);
    }
    case 'page-for-question':
      return (closed ? CLOSED_QUESTION_DESCRIPTION : QUESTION_DESCRIPTION)[language];
  }
}
