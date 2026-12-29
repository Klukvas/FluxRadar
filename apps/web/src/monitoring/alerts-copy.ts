// The words of the alerts panel, the notification settings and the unsubscribe page, in
// every interface language.
//
// Copy that must stay true (section 3 I of the plan): the health check uses public pages
// only and no assistant engines, and a blocked check says that our check was blocked and
// that visitors may be fine; it never says the site is down. An alert that is closed is
// not listed, so nothing here ever says "fixed" about one.

import type { Language } from '../i18n';
import { metricOf, type AlertSeverity, type AlertView } from './alerts-api';
import { EGRESS_LOCATION_NAMES } from './egress-location-names';
import { counted, type PluralForms } from './subscription-plural';

type Localized = Readonly<Record<Language, string>>;

// --- Alerts panel ------------------------------------------------------------------------

export interface AlertsCopy {
  readonly title: string;
  readonly intro: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly retry: string;
  readonly none: string;
  readonly showMoreSummary: (count: number) => string;
  readonly severity: Readonly<Record<AlertSeverity, string>>;
  readonly opened: (date: string) => string;
  readonly returned: string;
  readonly returnedNote: string;
}

const KIND_TITLES: Readonly<Record<string, Localized>> = {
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

const FALLBACK_TITLE: Localized = {
  en: 'Weekly check alert',
  uk: 'Попередження щотижневої перевірки',
  ru: 'Предупреждение еженедельной проверки',
};

const DAY_FORMS: Readonly<Record<Language, PluralForms>> = {
  en: ['day', 'days', 'days'],
  uk: ['день', 'дні', 'днів'],
  ru: ['день', 'дня', 'дней'],
};

function asNumber(value: number | string | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function textOf(value: number | string | null): string | null {
  return value === null ? null : String(value);
}

type DetailBuilder = (alert: AlertView, language: Language) => string;

const MEASURED_FROM: Readonly<Record<Language, (location: string) => string>> = {
  en: (location) => ` Measured weekly from ${location}.`,
  uk: (location) => ` Вимірюється щотижня, точка вимірювання: ${location}.`,
  ru: (location) => ` Измеряется еженедельно, точка измерения: ${location}.`,
};

/** Where a response time was measured from; empty when the alert names no known location. */
function measuredFrom(alert: AlertView, language: Language): string {
  const recorded = textOf(metricOf(alert, 'egressLocation'));
  const name = recorded === null ? undefined : EGRESS_LOCATION_NAMES[recorded]?.[language];
  return name === undefined ? '' : MEASURED_FROM[language](name);
}

/** The words after the title, from the alert's kind and its metrics. Metrics and links only. */
const DETAILS: Readonly<Record<string, DetailBuilder>> = {
  'site-unavailable': (alert, language) => {
    const status = asNumber(metricOf(alert, 'httpStatus'));
    const suffix = status === null ? '' : ` (HTTP ${status})`;
    return {
      en: `Our weekly check could not open your home page${suffix}. Open it yourself and check your hosting.`,
      uk: `Наша щотижнева перевірка не змогла відкрити головну сторінку${suffix}. Відкрийте її самі та перевірте хостинг.`,
      ru: `Наша еженедельная проверка не смогла открыть главную страницу${suffix}. Откройте её сами и проверьте хостинг.`,
    }[language];
  },
  // Never "down": a 403, 429 or 451 says our check was turned away, not that visitors were.
  'checker-blocked': (alert, language) => {
    const status = asNumber(metricOf(alert, 'httpStatus'));
    return {
      en: `Our weekly check was blocked${status === null ? '' : ` (HTTP ${status})`}. Visitors may be fine, but assistant crawlers may be blocked too.`,
      uk: `Нашу щотижневу перевірку заблоковано${status === null ? '' : ` (HTTP ${status})`}. Відвідувачі можуть бачити сайт без проблем, але краулери асистентів теж можуть бути заблоковані.`,
      ru: `Нашу еженедельную проверку заблокировали${status === null ? '' : ` (HTTP ${status})`}. Посетители могут видеть сайт без проблем, но краулеры ассистентов тоже могут быть заблокированы.`,
    }[language];
  },
  'robots-blocks-ai': (alert, language) => {
    const agents = textOf(metricOf(alert, 'agents'));
    return {
      en:
        agents === null
          ? 'Your robots.txt asks some assistant crawlers to stay away. Check that this is what you want.'
          : `Your robots.txt asks these assistant crawlers to stay away: ${agents}. Check that this is what you want.`,
      uk:
        agents === null
          ? 'Ваш robots.txt просить частину краулерів асистентів не заходити. Переконайтеся, що так і задумано.'
          : `Ваш robots.txt просить цих краулерів асистентів не заходити: ${agents}. Переконайтеся, що так і задумано.`,
      ru:
        agents === null
          ? 'Ваш robots.txt просит часть краулеров ассистентов не заходить. Убедитесь, что так и задумано.'
          : `Ваш robots.txt просит этих краулеров ассистентов не заходить: ${agents}. Убедитесь, что так и задумано.`,
    }[language];
  },
  'certificate-expiring': (alert, language) => {
    const days = asNumber(metricOf(alert, 'daysLeft'));
    const left = days === null ? null : counted(language, days, DAY_FORMS[language]);
    return {
      en: `${left === null ? 'Your TLS certificate expires soon' : `Your TLS certificate expires in ${left}`}. Renew it before then, or browsers will warn your visitors.`,
      uk: `${left === null ? 'Ваш TLS-сертифікат скоро спливає' : `Ваш TLS-сертифікат спливає через ${left}`}. Поновіть його до цього, інакше браузери попереджатимуть відвідувачів.`,
      ru: `${left === null ? 'Ваш TLS-сертификат скоро истекает' : `Ваш TLS-сертификат истекает через ${left}`}. Продлите его до этого, иначе браузеры будут предупреждать посетителей.`,
    }[language];
  },
  'certificate-invalid': (_alert, language) =>
    ({
      en: 'Browsers will warn visitors about this certificate. Ask your hosting provider to fix it.',
      uk: 'Браузери попереджатимуть відвідувачів про цей сертифікат. Попросіть хостинг-провайдера це виправити.',
      ru: 'Браузеры будут предупреждать посетителей об этом сертификате. Попросите хостинг-провайдера это исправить.',
    })[language],
  'ttfb-regressed': (alert, language) => {
    const now = asNumber(metricOf(alert, 'ttfbMs'));
    const usual = asNumber(metricOf(alert, 'medianMs'));
    const numbers = now !== null && usual !== null;
    const sentence = {
      en: numbers
        ? `The first byte of your home page took ${now} ms in the latest check; it usually takes about ${usual} ms.`
        : 'The first byte of your home page now takes noticeably longer than before.',
      uk: numbers
        ? `Перший байт головної сторінки прийшов за ${now} мс в останній перевірці; зазвичай це близько ${usual} мс.`
        : 'Перший байт головної сторінки тепер приходить помітно довше, ніж раніше.',
      ru: numbers
        ? `Первый байт главной страницы пришёл за ${now} мс в последней проверке; обычно это около ${usual} мс.`
        : 'Первый байт главной страницы теперь приходит заметно дольше, чем раньше.',
    }[language];
    return `${sentence}${measuredFrom(alert, language)}`;
  },
  'structured-data-missing': (_alert, language) =>
    ({
      en: 'A page that had structured data in earlier checks has none now.',
      uk: 'Сторінка, яка мала структуровані дані в попередніх перевірках, тепер їх не має.',
      ru: 'Страница, у которой были структурированные данные в прошлых проверках, теперь их не имеет.',
    })[language],
};

export function alertTitle(alert: AlertView, language: Language): string {
  return (KIND_TITLES[alert.kind] ?? FALLBACK_TITLE)[language];
}

/** The sentence under the title; an unknown kind has none rather than a guess. */
export function alertDetail(alert: AlertView, language: Language): string | null {
  return DETAILS[alert.kind]?.(alert, language) ?? null;
}

export const alertsCopy: Readonly<Record<Language, AlertsCopy>> = {
  en: {
    title: 'Open alerts',
    intro:
      'Problems the weekly health check found that are still open. The check reads public pages only and asks no AI assistant.',
    loading: 'Loading alerts…',
    loadFailed: 'Alerts could not be loaded just now.',
    retry: 'Try again',
    none: 'No open alerts.',
    showMoreSummary: (count) =>
      `Show ${counted('en', count, ['more open alert', 'more open alerts', 'more open alerts'])}`,
    severity: { critical: 'Critical', warning: 'Warning', info: 'Info' },
    opened: (date) => `Opened ${date}`,
    returned: 'Came back',
    returnedNote: 'It was gone in an earlier check and has come back.',
  },
  uk: {
    title: 'Відкриті попередження',
    intro:
      'Проблеми, які знайшла щотижнева перевірка стану і які ще відкриті. Перевірка читає лише публічні сторінки й не звертається до ШІ-асистентів.',
    loading: 'Завантажуємо попередження…',
    loadFailed: 'Зараз не вдалося завантажити попередження.',
    retry: 'Спробувати ще раз',
    none: 'Відкритих попереджень немає.',
    showMoreSummary: (count) =>
      `Показати ще ${counted('uk', count, ['відкрите попередження', 'відкриті попередження', 'відкритих попереджень'])}`,
    severity: { critical: 'Критично', warning: 'Увага', info: 'Інфо' },
    opened: (date) => `Відкрито ${date}`,
    returned: 'Знову з’явилося',
    returnedNote: 'Раніше цієї проблеми вже не було, але вона повернулася.',
  },
  ru: {
    title: 'Открытые предупреждения',
    intro:
      'Проблемы, которые нашла еженедельная проверка состояния и которые ещё открыты. Проверка читает только публичные страницы и не обращается к ИИ-ассистентам.',
    loading: 'Загружаем предупреждения…',
    loadFailed: 'Сейчас не удалось загрузить предупреждения.',
    retry: 'Попробовать ещё раз',
    none: 'Открытых предупреждений нет.',
    showMoreSummary: (count) =>
      `Показать ещё ${counted('ru', count, ['открытое предупреждение', 'открытых предупреждения', 'открытых предупреждений'])}`,
    severity: { critical: 'Критично', warning: 'Внимание', info: 'Инфо' },
    opened: (date) => `Открыто ${date}`,
    returned: 'Появилось снова',
    returnedNote: 'Раньше этой проблемы уже не было, но она вернулась.',
  },
};

// --- Notification settings ---------------------------------------------------------------

export interface SettingsCopy {
  readonly windowTitle: string;
  readonly pageTitle: string;
  readonly intro: string;
  readonly backToSites: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly loadRateLimited: string;
  readonly retry: string;
  readonly emailTitle: string;
  readonly digestLabel: string;
  readonly digestHint: string;
  readonly alertsLabel: string;
  readonly alertsHint: string;
  readonly telegramTitle: string;
  readonly telegramLabel: string;
  readonly telegramHint: string;
  readonly telegramNotLinked: string;
  readonly telegramUnlinked: string;
  readonly languageLabel: string;
  readonly languageHint: string;
  readonly timeZoneTitle: string;
  readonly timeZoneSearchLabel: string;
  readonly timeZoneSearchHint: string;
  readonly timeZoneLabel: string;
  readonly timeZoneHint: string;
  readonly useBrowserZone: (zone: string) => string;
  readonly useBrowserZoneHint: string;
  readonly timeZoneNoMatch: string;
  readonly timeZoneResults: (count: number) => string;
  readonly timeZoneUnknown: string;
  readonly save: string;
  readonly saving: string;
  readonly saved: string;
  readonly genericError: string;
  readonly signInAgain: string;
  readonly rateLimited: string;
}

export const settingsCopy: Readonly<Record<Language, SettingsCopy>> = {
  en: {
    windowTitle: 'Monitoring',
    pageTitle: 'Notifications',
    intro: 'Choose what FluxRadar sends you about your monitored sites, and the time zone it uses.',
    backToSites: 'Back to monitored sites',
    loading: 'Loading notification settings…',
    loadFailed: 'Notification settings could not be loaded just now.',
    loadRateLimited: 'Too many requests just now. Wait a minute and try again.',
    retry: 'Try again',
    emailTitle: 'Email',
    digestLabel: 'Weekly digest',
    digestHint: 'One email a week with how your sites are doing.',
    alertsLabel: 'Alert emails',
    alertsHint:
      'An email when the weekly health check finds a problem. One email per site per check.',
    telegramTitle: 'Telegram',
    telegramLabel: 'Telegram messages',
    telegramHint:
      'The same alerts as a Telegram message, and a short weekly digest while the weekly digest is on.',
    telegramNotLinked: 'Telegram is not connected yet, so nothing is sent there.',
    telegramUnlinked: 'Telegram is not connected, so nothing is sent there.',
    languageLabel: 'Language of emails and messages',
    languageHint: 'The language the digest and the alerts are written in.',
    timeZoneTitle: 'Time zone',
    timeZoneSearchLabel: 'Search time zones',
    timeZoneSearchHint: 'Type part of a city or region, for example "kyiv".',
    timeZoneLabel: 'Time zone',
    timeZoneHint: 'Dates in emails, alerts and results are shown in this time zone.',
    useBrowserZone: (zone) => `Use my browser's zone (${zone})`,
    useBrowserZoneHint: 'Nothing is saved until you press Save.',
    timeZoneNoMatch: 'No other time zone matches that search.',
    timeZoneResults: (count) =>
      `${counted('en', count, ['time zone found', 'time zones found', 'time zones found'])}`,
    timeZoneUnknown: 'This time zone is not known. Pick one from the list.',
    save: 'Save',
    saving: 'Saving…',
    saved: 'Saved.',
    genericError: 'The settings could not be saved. Try again in a moment.',
    signInAgain: 'Your session has ended. Sign in again, then save.',
    rateLimited: 'Too many changes just now. Wait a minute and try again.',
  },
  uk: {
    windowTitle: 'Моніторинг',
    pageTitle: 'Сповіщення',
    intro:
      'Оберіть, що FluxRadar надсилає вам про сайти під моніторингом, і часовий пояс, у якому показує дати.',
    backToSites: 'Назад до сайтів під моніторингом',
    loading: 'Завантажуємо налаштування сповіщень…',
    loadFailed: 'Зараз не вдалося завантажити налаштування сповіщень.',
    loadRateLimited: 'Забагато запитів. Зачекайте хвилину й спробуйте ще раз.',
    retry: 'Спробувати ще раз',
    emailTitle: 'Електронна пошта',
    digestLabel: 'Щотижневий дайджест',
    digestHint: 'Один лист на тиждень про те, як ідуть справи ваших сайтів.',
    alertsLabel: 'Листи-попередження',
    alertsHint:
      'Лист, коли щотижнева перевірка стану знаходить проблему. Один лист на сайт за перевірку.',
    telegramTitle: 'Telegram',
    telegramLabel: 'Повідомлення в Telegram',
    telegramHint:
      'Ті самі попередження повідомленням у Telegram, а також короткий щотижневий дайджест, якщо дайджест увімкнено.',
    telegramNotLinked: 'Telegram ще не підключено, тож туди нічого не надсилається.',
    telegramUnlinked: 'Telegram не підключено, тож туди нічого не надсилається.',
    languageLabel: 'Мова листів і повідомлень',
    languageHint: 'Мова, якою написано дайджест і попередження.',
    timeZoneTitle: 'Часовий пояс',
    timeZoneSearchLabel: 'Пошук часового поясу',
    timeZoneSearchHint: 'Введіть частину назви міста чи регіону, наприклад «kyiv».',
    timeZoneLabel: 'Часовий пояс',
    timeZoneHint: 'Дати в листах, попередженнях і результатах показано в цьому поясі.',
    useBrowserZone: (zone) => `Використати пояс мого браузера (${zone})`,
    useBrowserZoneHint: 'Нічого не збережеться, доки ви не натиснете «Зберегти».',
    timeZoneNoMatch: 'Інших часових поясів за цим запитом не знайдено.',
    timeZoneResults: (count) =>
      `${counted('uk', count, ['часовий пояс знайдено', 'часові пояси знайдено', 'часових поясів знайдено'])}`,
    timeZoneUnknown: 'Цей часовий пояс невідомий. Оберіть один зі списку.',
    save: 'Зберегти',
    saving: 'Зберігаємо…',
    saved: 'Збережено.',
    genericError: 'Не вдалося зберегти налаштування. Спробуйте за мить.',
    signInAgain: 'Сеанс завершено. Увійдіть знову й збережіть налаштування.',
    rateLimited: 'Забагато змін. Зачекайте хвилину й спробуйте ще раз.',
  },
  ru: {
    windowTitle: 'Мониторинг',
    pageTitle: 'Уведомления',
    intro:
      'Выберите, что FluxRadar отправляет вам о сайтах под мониторингом, и часовой пояс, в котором он показывает даты.',
    backToSites: 'Назад к сайтам под мониторингом',
    loading: 'Загружаем настройки уведомлений…',
    loadFailed: 'Сейчас не удалось загрузить настройки уведомлений.',
    loadRateLimited: 'Слишком много запросов. Подождите минуту и попробуйте снова.',
    retry: 'Попробовать ещё раз',
    emailTitle: 'Электронная почта',
    digestLabel: 'Еженедельный дайджест',
    digestHint: 'Одно письмо в неделю о том, как идут дела ваших сайтов.',
    alertsLabel: 'Письма-предупреждения',
    alertsHint:
      'Письмо, когда еженедельная проверка состояния находит проблему. Одно письмо на сайт за проверку.',
    telegramTitle: 'Telegram',
    telegramLabel: 'Сообщения в Telegram',
    telegramHint:
      'Те же предупреждения сообщением в Telegram, а также короткий еженедельный дайджест, если дайджест включён.',
    telegramNotLinked: 'Telegram ещё не подключён, поэтому туда ничего не отправляется.',
    telegramUnlinked: 'Telegram не подключён, поэтому туда ничего не отправляется.',
    languageLabel: 'Язык писем и сообщений',
    languageHint: 'Язык, на котором написаны дайджест и предупреждения.',
    timeZoneTitle: 'Часовой пояс',
    timeZoneSearchLabel: 'Поиск часового пояса',
    timeZoneSearchHint: 'Введите часть названия города или региона, например «kyiv».',
    timeZoneLabel: 'Часовой пояс',
    timeZoneHint: 'Даты в письмах, предупреждениях и результатах показаны в этом поясе.',
    useBrowserZone: (zone) => `Использовать пояс моего браузера (${zone})`,
    useBrowserZoneHint: 'Ничего не сохранится, пока вы не нажмёте «Сохранить».',
    timeZoneNoMatch: 'Других часовых поясов по этому запросу не найдено.',
    timeZoneResults: (count) =>
      `${counted('ru', count, ['часовой пояс найден', 'часовых пояса найдено', 'часовых поясов найдено'])}`,
    timeZoneUnknown: 'Этот часовой пояс неизвестен. Выберите один из списка.',
    save: 'Сохранить',
    saving: 'Сохраняем…',
    saved: 'Сохранено.',
    genericError: 'Не удалось сохранить настройки. Попробуйте через минуту.',
    signInAgain: 'Сеанс завершён. Войдите снова и сохраните настройки.',
    rateLimited: 'Слишком много изменений. Подождите минуту и попробуйте снова.',
  },
};

// --- Unsubscribe page --------------------------------------------------------------------

export interface UnsubscribeCopy {
  readonly windowTitle: string;
  /** The browser tab's title. */
  readonly documentTitle: string;
  readonly headings: Readonly<Record<'digest' | 'alerts' | 'all', string>>;
  readonly explanations: Readonly<Record<'digest' | 'alerts' | 'all', string>>;
  readonly button: string;
  readonly working: string;
  readonly doneTitle: string;
  readonly done: Readonly<Record<'digest' | 'alerts' | 'all', string>>;
  readonly settingsLink: string;
  readonly invalidTitle: string;
  readonly invalidBody: string;
  /** The page opened with no token at all: a reload after unsubscribing, or a typed address. */
  readonly bareTitle: string;
  /** A link that lost its token on the way: it goes with `incompleteBody`. */
  readonly incompleteTitle: string;
  readonly bareBody: string;
  /** A bare address that still carries `kind`: its token was lost, so nothing is "done". */
  readonly incompleteBody: string;
  readonly failed: string;
  readonly rateLimited: string;
  readonly languageLabel: string;
}

export const unsubscribeCopy: Readonly<Record<Language, UnsubscribeCopy>> = {
  en: {
    windowTitle: 'Unsubscribe',
    documentTitle: 'Unsubscribe | FluxRadar',
    headings: {
      digest: 'Unsubscribe from the weekly digest',
      alerts: 'Unsubscribe from alert emails',
      all: 'Unsubscribe from all FluxRadar monitoring emails',
    },
    explanations: {
      digest:
        'You will stop getting the weekly digest, by email and in Telegram. Alerts are not affected.',
      alerts: 'You will stop getting alert emails. The weekly digest is not affected.',
      all: 'You will stop getting the weekly digest (by email and in Telegram) and the alert emails. Telegram alerts are separate: you can change them with the “Telegram messages” switch in your notification settings.',
    },
    button: 'Unsubscribe',
    working: 'Unsubscribing…',
    doneTitle: 'You are unsubscribed.',
    done: {
      digest: 'The weekly digest is turned off, by email and in Telegram.',
      alerts: 'Alert emails are turned off.',
      all: 'The weekly digest (email and Telegram) and alert emails are turned off. Telegram messages for alerts are not changed.',
    },
    settingsLink: 'Open notification settings',
    invalidTitle: 'This unsubscribe link is not valid.',
    invalidBody:
      'Open the link from the email again. Or sign in to change your notification settings.',
    bareTitle: 'There is nothing to unsubscribe here.',
    incompleteTitle: 'This link is incomplete.',
    bareBody:
      'This page opens from the link in one of our emails. If you have just unsubscribed, you are done. To change what we send you, sign in and open the notification settings.',
    incompleteBody:
      'This page opens from the link in one of our emails, and the address you opened is missing part of it. Open the link from the email again. Or sign in and open the notification settings.',
    failed: 'We could not unsubscribe you just now. Press the button again in a moment.',
    rateLimited: 'Too many attempts just now. Wait a minute and press the button again.',
    languageLabel: 'Language',
  },
  uk: {
    windowTitle: 'Відписка',
    documentTitle: 'Відписка | FluxRadar',
    headings: {
      digest: 'Відписатися від щотижневого дайджесту',
      alerts: 'Відписатися від листів-попереджень',
      all: 'Відписатися від усіх листів моніторингу FluxRadar',
    },
    explanations: {
      digest:
        'Ви перестанете отримувати щотижневий дайджест листом і в Telegram. Попередження не зміняться.',
      alerts: 'Ви перестанете отримувати листи-попередження. Щотижневий дайджест не зміниться.',
      all: 'Ви перестанете отримувати щотижневий дайджест (листом і в Telegram) і листи-попередження. Попередження в Telegram окремі: їх можна змінити перемикачем «Повідомлення в Telegram» у налаштуваннях сповіщень.',
    },
    button: 'Відписатися',
    working: 'Відписуємо…',
    doneTitle: 'Ви відписалися.',
    done: {
      digest: 'Щотижневий дайджест вимкнено: і листом, і в Telegram.',
      alerts: 'Листи-попередження вимкнено.',
      all: 'Щотижневий дайджест (листом і в Telegram) і листи-попередження вимкнено. Повідомлення в Telegram про попередження не змінено.',
    },
    settingsLink: 'Відкрити налаштування сповіщень',
    invalidTitle: 'Це посилання для відписки недійсне.',
    invalidBody:
      'Відкрийте посилання з листа ще раз. Або увійдіть, щоб змінити налаштування сповіщень.',
    bareTitle: 'Тут нема від чого відписуватися.',
    incompleteTitle: 'Це посилання неповне.',
    bareBody:
      'Ця сторінка відкривається за посиланням з нашого листа. Якщо ви щойно відписалися, усе готово. Щоб змінити, що ми вам надсилаємо, увійдіть і відкрийте налаштування сповіщень.',
    incompleteBody:
      'Ця сторінка відкривається за посиланням з нашого листа, а в адресі, яку ви відкрили, бракує його частини. Відкрийте посилання з листа ще раз. Або увійдіть і відкрийте налаштування сповіщень.',
    failed: 'Зараз не вдалося вас відписати. Натисніть кнопку ще раз за мить.',
    rateLimited: 'Забагато спроб. Зачекайте хвилину й натисніть кнопку ще раз.',
    languageLabel: 'Мова',
  },
  ru: {
    windowTitle: 'Отписка',
    documentTitle: 'Отписка | FluxRadar',
    headings: {
      digest: 'Отписаться от еженедельного дайджеста',
      alerts: 'Отписаться от писем-предупреждений',
      all: 'Отписаться от всех писем мониторинга FluxRadar',
    },
    explanations: {
      digest:
        'Вы перестанете получать еженедельный дайджест письмом и в Telegram. Предупреждения не изменятся.',
      alerts: 'Вы перестанете получать письма-предупреждения. Еженедельный дайджест не изменится.',
      all: 'Вы перестанете получать еженедельный дайджест (письмом и в Telegram) и письма-предупреждения. Предупреждения в Telegram отдельные: их можно изменить переключателем «Сообщения в Telegram» в настройках уведомлений.',
    },
    button: 'Отписаться',
    working: 'Отписываем…',
    doneTitle: 'Вы отписались.',
    done: {
      digest: 'Еженедельный дайджест выключен: и письмом, и в Telegram.',
      alerts: 'Письма-предупреждения выключены.',
      all: 'Еженедельный дайджест (письмом и в Telegram) и письма-предупреждения выключены. Сообщения в Telegram о предупреждениях не изменены.',
    },
    settingsLink: 'Открыть настройки уведомлений',
    invalidTitle: 'Эта ссылка для отписки недействительна.',
    invalidBody:
      'Откройте ссылку из письма ещё раз. Или войдите, чтобы изменить настройки уведомлений.',
    bareTitle: 'Здесь не от чего отписываться.',
    incompleteTitle: 'Эта ссылка неполная.',
    bareBody:
      'Эта страница открывается по ссылке из нашего письма. Если вы только что отписались, всё готово. Чтобы изменить, что мы вам отправляем, войдите и откройте настройки уведомлений.',
    incompleteBody:
      'Эта страница открывается по ссылке из нашего письма, а в адресе, который вы открыли, не хватает её части. Откройте ссылку из письма ещё раз. Или войдите и откройте настройки уведомлений.',
    failed: 'Сейчас не удалось вас отписать. Нажмите кнопку ещё раз через минуту.',
    rateLimited: 'Слишком много попыток. Подождите минуту и нажмите кнопку снова.',
    languageLabel: 'Язык',
  },
};
