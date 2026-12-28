// The words of the monthly reports screen, in every interface language.
//
// What these sentences may claim (interface I of the package plan): the monthly scan carries the
// reduced-limit label; a partial scan never promises a retry, and only a stop on the customer's
// money reads "monthly cost limit reached"; nothing promises how many months are kept.

import type { Language } from '../i18n';
import type { ReportLanguage } from './reports-api';
import { endingSentence, keepYearMark } from './year-mark';

export interface ReportsCopy {
  readonly windowTitle: string;
  readonly pageTitle: string;
  readonly lead: (host: string) => string;
  readonly backToResults: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly loadNotFound: string;
  readonly loadRateLimited: string;
  readonly retry: string;
  readonly emptyTitle: string;
  readonly emptyBody: string;
  /** The empty list of a paused site. */
  readonly pausedTitle: string;
  readonly pausedBody: string;
  readonly firstReport: (date: string) => string;
  readonly upsellText: string;
  readonly upsellLink: string;
  readonly listTitle: string;
  readonly monthRange: (from: string, to: string) => string;
  readonly scanStatusLabels: Readonly<
    Record<'running' | 'finished' | 'partial' | 'failed', string>
  >;
  readonly scanNone: string;
  readonly scanRunning: string;
  readonly scanFinished: string;
  readonly scanPartialBudget: string;
  readonly scanPartial: string;
  readonly scanFailed: string;
  /** The month made a scan and its report is no longer kept. */
  readonly scanRemoved: string;
  readonly scanLinkReport: string;
  readonly scanLinkOpen: string;
  readonly scanLinkFor: (label: string, range: string) => string;
  readonly requestLimit: (limit: number) => string;
  /**
   * The same label on the web report and its printed cover. It adds that the limit is a lower
   * ceiling only where it is below the one-time scan's of the same plan.
   */
  readonly reportLimitNote: (limit: number, isBelowOneTime: boolean) => string;
  readonly languageNames: Readonly<Record<ReportLanguage, string>>;
  readonly downloadPdf: (language: string) => string;
  readonly downloadPdfFor: (language: string, range: string) => string;
  readonly preparing: string;
  readonly brandedNote: string;
  readonly notFinal: (date: string) => string;
  readonly notInPlan: string;
  readonly voided: string;
  readonly downloadStarted: string;
  readonly downloadErrors: {
    readonly notFound: string;
    readonly notInPlan: string;
    readonly voided: string;
    readonly notFinal: (date: string) => string;
    readonly signedOut: string;
    readonly tooLarge: string;
    readonly rateLimited: string;
    readonly generic: string;
    /** Added to a refusal that says the list was out of date, once the list has been read again. */
    readonly listRefreshed: string;
    /** Added instead when the list could not be read again: the refusal still stands. */
    readonly listNotRefreshed: string;
    /** The link under the signed-out refusal. */
    readonly signInLink: string;
  };
}

const EN: ReportsCopy = {
  windowTitle: 'Monthly reports',
  pageTitle: 'Monthly reports',
  lead: (host) => `Recent finished months of ${host}, newest first.`,
  backToResults: 'Back to results',
  loading: 'Loading the monthly reports…',
  loadFailed: 'The monthly reports could not be loaded.',
  loadNotFound: 'This site was not found among your monitored sites.',
  loadRateLimited: 'Too many requests in a short time. Try again in a few minutes.',
  retry: 'Try again',
  emptyTitle: 'No finished month yet',
  emptyBody: 'A month appears here once it has ended.',
  pausedTitle: 'Monitoring is paused',
  pausedBody:
    'This site is not scanned while monitoring is paused, so there is no monthly report to show.',
  firstReport: (date) => `Your first report will be ready on ${endingSentence(date)}.`,
  upsellText: 'Monthly PDF reports are part of Pro and Agency.',
  upsellLink: 'See your subscription',
  listTitle: 'Finished months',
  monthRange: (from, to) => `${keepYearMark(from)} – ${keepYearMark(to)}`,
  scanStatusLabels: {
    running: 'Running',
    finished: 'Finished',
    partial: 'Partial',
    failed: 'Not finished',
  },
  scanNone: 'No monthly scan was run for this month.',
  scanRunning: 'The monthly scan is still running. Its report is ready when it finishes.',
  scanFinished: 'The monthly scan finished.',
  scanPartialBudget:
    'The monthly scan stopped early: the monthly cost limit was reached. Its report shows what it read.',
  scanPartial: 'The monthly scan did not cover everything. Its report shows what it read.',
  scanFailed: 'The scan did not finish this month.',
  scanRemoved: 'This month’s scan report is no longer kept.',
  scanLinkReport: 'Open the scan report',
  scanLinkOpen: 'Open the scan',
  scanLinkFor: (label, range) => `${label}: ${range}`,
  requestLimit: (limit) =>
    `Subscription monthly scan: up to ${limit} assistant requests (we ask for a single search in each)`,
  reportLimitNote: (limit, isBelowOneTime) =>
    `${EN.requestLimit(limit)}${isBelowOneTime ? ', a lower ceiling than a one-time scan' : ''}`,
  languageNames: { en: 'English', uk: 'Ukrainian', ru: 'Russian' },
  downloadPdf: (language) => `Download PDF (${language})`,
  downloadPdfFor: (language, range) => `Download PDF (${language}) for ${range}`,
  preparing: 'Preparing the PDF…',
  brandedNote: 'This PDF carries your brand.',
  notFinal: (date) =>
    `This month's report is final on ${endingSentence(date)}. The PDF can be downloaded then.`,
  notInPlan: 'No PDF for this month: it was on a plan without PDF reports.',
  voided: 'This month was refunded or disputed, so it has no report.',
  downloadStarted: 'The PDF download has started.',
  downloadErrors: {
    notFound: 'This month is no longer listed.',
    notInPlan: 'Monthly PDF reports are part of Pro and Agency.',
    voided: 'This month was refunded or disputed, so it has no report.',
    notFinal: (date) =>
      `This month's report is not final yet. It is final on ${endingSentence(date)}.`,
    signedOut: 'Your session has expired. Sign in again to download the PDF.',
    tooLarge: "This month's report is too large to make as a PDF.",
    rateLimited: 'Too many downloads in a short time. Try again in a few minutes.',
    generic: 'The PDF could not be downloaded. Try again.',
    listRefreshed: 'The list has been refreshed.',
    listNotRefreshed: 'The list could not be refreshed. Reload the page.',
    signInLink: 'Sign in',
  },
};

const UK: ReportsCopy = {
  windowTitle: 'Місячні звіти',
  pageTitle: 'Місячні звіти',
  lead: (host) => `Останні завершені місяці сайту ${host}, найновіші першими.`,
  backToResults: 'Назад до результатів',
  loading: 'Завантажуємо місячні звіти…',
  loadFailed: 'Не вдалося завантажити місячні звіти.',
  loadNotFound: 'Цього сайту немає серед ваших сайтів під моніторингом.',
  loadRateLimited: 'Забагато запитів за короткий час. Спробуйте за кілька хвилин.',
  retry: 'Спробувати знову',
  emptyTitle: 'Завершених місяців ще немає',
  pausedTitle: 'Моніторинг призупинено',
  pausedBody: 'Поки моніторинг призупинено, цей сайт не сканується, тому місячного звіту немає.',
  emptyBody: 'Місяць з’являється тут, щойно закінчується.',
  firstReport: (date) => `Ваш перший звіт буде готовий ${endingSentence(date)}.`,
  upsellText: 'Місячні PDF-звіти входять у тарифи Pro та Agency.',
  upsellLink: 'Відкрити підписку',
  listTitle: 'Завершені місяці',
  monthRange: (from, to) => `${keepYearMark(from)} – ${keepYearMark(to)}`,
  scanStatusLabels: {
    running: 'Триває',
    finished: 'Завершено',
    partial: 'Частково',
    failed: 'Не завершено',
  },
  scanNone: 'За цей місяць місячного сканування не було.',
  scanRunning: 'Місячне сканування ще триває. Його звіт буде готовий, коли воно завершиться.',
  scanFinished: 'Місячне сканування завершено.',
  scanPartialBudget:
    'Місячне сканування зупинилося раніше: досягнуто місячного ліміту витрат. Його звіт показує те, що вдалося прочитати.',
  scanPartial: 'Місячне сканування охопило не все. Його звіт показує те, що вдалося прочитати.',
  scanFailed: 'Сканування цього місяця не завершилося.',
  scanRemoved: 'Звіт сканування за цей місяць більше не зберігається.',
  scanLinkReport: 'Відкрити звіт сканування',
  scanLinkOpen: 'Відкрити сканування',
  scanLinkFor: (label, range) => `${label}: ${range}`,
  requestLimit: (limit) =>
    `Місячне сканування за підпискою: до ${limit} запитів до асистентів (у кожному ми просимо один пошук)`,
  reportLimitNote: (limit, isBelowOneTime) =>
    `${UK.requestLimit(limit)}${isBelowOneTime ? ' — це нижча межа, ніж у разового сканування' : ''}`,
  languageNames: { en: 'англійською', uk: 'українською', ru: 'російською' },
  downloadPdf: (language) => `Завантажити PDF (${language})`,
  downloadPdfFor: (language, range) => `Завантажити PDF (${language}) за ${range}`,
  preparing: 'Готуємо PDF…',
  brandedNote: 'Цей PDF містить ваш бренд.',
  notFinal: (date) =>
    `Звіт за цей місяць стане остаточним ${endingSentence(date)}. Тоді PDF можна буде завантажити.`,
  notInPlan: 'PDF за цей місяць немає: він був на тарифі без PDF-звітів.',
  voided: 'За цей місяць кошти повернено або оскаржено, тому звіту немає.',
  downloadStarted: 'Завантаження PDF почалося.',
  downloadErrors: {
    notFound: 'Цього місяця вже немає в списку.',
    notInPlan: 'Місячні PDF-звіти входять у тарифи Pro та Agency.',
    voided: 'За цей місяць кошти повернено або оскаржено, тому звіту немає.',
    notFinal: (date) =>
      `Звіт за цей місяць ще не остаточний. Він стане остаточним ${endingSentence(date)}.`,
    signedOut: 'Сесія завершилася. Увійдіть знову, щоб завантажити PDF.',
    tooLarge: 'Звіт за цей місяць завеликий для PDF.',
    rateLimited: 'Забагато завантажень за короткий час. Спробуйте за кілька хвилин.',
    generic: 'Не вдалося завантажити PDF. Спробуйте знову.',
    listRefreshed: 'Список оновлено.',
    listNotRefreshed: 'Не вдалося оновити список. Перезавантажте сторінку.',
    signInLink: 'Увійти',
  },
};

const RU: ReportsCopy = {
  windowTitle: 'Месячные отчёты',
  pageTitle: 'Месячные отчёты',
  lead: (host) => `Последние завершённые месяцы сайта ${host}, самые новые первыми.`,
  backToResults: 'Назад к результатам',
  loading: 'Загружаем месячные отчёты…',
  loadFailed: 'Не удалось загрузить месячные отчёты.',
  loadNotFound: 'Этого сайта нет среди ваших сайтов на мониторинге.',
  loadRateLimited: 'Слишком много запросов за короткое время. Попробуйте через несколько минут.',
  retry: 'Попробовать снова',
  emptyTitle: 'Завершённых месяцев пока нет',
  pausedTitle: 'Мониторинг приостановлен',
  pausedBody:
    'Пока мониторинг приостановлен, этот сайт не сканируется, поэтому месячного отчёта нет.',
  emptyBody: 'Месяц появляется здесь, как только заканчивается.',
  firstReport: (date) => `Ваш первый отчёт будет готов ${endingSentence(date)}.`,
  upsellText: 'Месячные PDF-отчёты входят в тарифы Pro и Agency.',
  upsellLink: 'Открыть подписку',
  listTitle: 'Завершённые месяцы',
  monthRange: (from, to) => `${keepYearMark(from)} – ${keepYearMark(to)}`,
  scanStatusLabels: {
    running: 'Идёт',
    finished: 'Завершено',
    partial: 'Частично',
    failed: 'Не завершено',
  },
  scanNone: 'За этот месяц месячного сканирования не было.',
  scanRunning: 'Месячное сканирование ещё идёт. Его отчёт будет готов, когда оно завершится.',
  scanFinished: 'Месячное сканирование завершено.',
  scanPartialBudget:
    'Месячное сканирование остановилось раньше: достигнут месячный лимит расходов. Его отчёт показывает то, что удалось прочитать.',
  scanPartial:
    'Месячное сканирование охватило не всё. Его отчёт показывает то, что удалось прочитать.',
  scanFailed: 'Сканирование этого месяца не завершилось.',
  scanRemoved: 'Отчёт сканирования за этот месяц больше не хранится.',
  scanLinkReport: 'Открыть отчёт сканирования',
  scanLinkOpen: 'Открыть сканирование',
  scanLinkFor: (label, range) => `${label}: ${range}`,
  requestLimit: (limit) =>
    `Месячное сканирование по подписке: до ${limit} запросов к ассистентам (в каждом мы запрашиваем один поиск)`,
  reportLimitNote: (limit, isBelowOneTime) =>
    `${RU.requestLimit(limit)}${isBelowOneTime ? ' — это меньший предел, чем у разового сканирования' : ''}`,
  languageNames: { en: 'на английском', uk: 'на украинском', ru: 'на русском' },
  downloadPdf: (language) => `Скачать PDF (${language})`,
  downloadPdfFor: (language, range) => `Скачать PDF (${language}) за ${range}`,
  preparing: 'Готовим PDF…',
  brandedNote: 'Этот PDF содержит ваш бренд.',
  notFinal: (date) =>
    `Отчёт за этот месяц станет окончательным ${endingSentence(date)}. Тогда PDF можно будет скачать.`,
  notInPlan: 'PDF за этот месяц нет: он был на тарифе без PDF-отчётов.',
  voided: 'За этот месяц деньги возвращены или оспорены, поэтому отчёта нет.',
  downloadStarted: 'Скачивание PDF началось.',
  downloadErrors: {
    notFound: 'Этого месяца уже нет в списке.',
    notInPlan: 'Месячные PDF-отчёты входят в тарифы Pro и Agency.',
    voided: 'За этот месяц деньги возвращены или оспорены, поэтому отчёта нет.',
    notFinal: (date) =>
      `Отчёт за этот месяц ещё не окончательный. Он станет окончательным ${endingSentence(date)}.`,
    signedOut: 'Сессия истекла. Войдите снова, чтобы скачать PDF.',
    tooLarge: 'Отчёт за этот месяц слишком большой для PDF.',
    rateLimited: 'Слишком много скачиваний за короткое время. Попробуйте через несколько минут.',
    generic: 'Не удалось скачать PDF. Попробуйте снова.',
    listRefreshed: 'Список обновлён.',
    listNotRefreshed: 'Не удалось обновить список. Перезагрузите страницу.',
    signInLink: 'Войти',
  },
};

export const reportsCopy: Readonly<Record<Language, ReportsCopy>> = { en: EN, uk: UK, ru: RU };
