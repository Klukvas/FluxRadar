// The words of the monitored sites screen, in every interface language.

import type { Language } from '../i18n';
import type { MonitoringAccessDenialReason } from './monitoring-api';

export interface SitesCopy {
  readonly navLabel: string;
  /** The title bar: the area ("Monitoring"), so it does not repeat the page heading. */
  readonly windowTitle: string;
  readonly pageTitle: string;
  readonly intro: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly retry: string;
  readonly limits: (limits: {
    tier: string;
    active: number;
    siteLimit: number;
    used: number;
    allowed: number;
  }) => string;
  readonly statusActive: string;
  readonly statusPaused: string;
  readonly pausedBy: Readonly<Record<string, string>>;
  /** Why a site that is switched on is not being checked: the subscription gives no access. */
  readonly pausedNoAccess: Readonly<Record<MonitoringAccessDenialReason, string>>;
  readonly activeSince: (date: string) => string;
  readonly pause: string;
  readonly resume: string;
  /** The row buttons' accessible names: the visible word plus the site they act on. */
  readonly pauseFor: (host: string) => string;
  readonly resumeFor: (host: string) => string;
  readonly removeFor: (host: string) => string;
  readonly keepFor: (host: string) => string;
  readonly graceSwitchingHint: string;
  readonly remove: string;
  readonly removeConfirm: (domain: string) => string;
  readonly keepIt: string;
  readonly addTitle: string;
  readonly addSite: string;
  readonly siteLabel: string;
  readonly languageLabel: string;
  readonly languageHint: string;
  readonly languageNames: Readonly<Record<string, string>>;
  readonly activate: string;
  readonly noProfiles: string;
  readonly allMonitored: string;
  readonly emptyTitle: string;
  readonly emptyBody: string;
  readonly noAccess: Readonly<Record<MonitoringAccessDenialReason, string>>;
  readonly graceNotice: (date: string) => string;
  readonly errors: Readonly<Record<string, string>>;
  readonly genericError: string;
  readonly tooManyChanges: string;
  readonly openSubscription: string;
  /** The link that is on the screen in every state, whatever the subscription is doing. */
  readonly subscriptionLink: string;
  readonly notificationsLink: string;
  /** Agency with every place in use: more places are the subscription screen's extra-sites panel. */
  readonly siteLimitReached: string;
  readonly extraSitesLink: string;
  readonly listTitle: string;
  readonly questionsLink: string;
  readonly questionsLinkFor: (host: string) => string;
  readonly dashboardLink: string;
  readonly dashboardLinkFor: (host: string) => string;
}

const EN: SitesCopy = {
  navLabel: 'Monitoring',
  windowTitle: 'Monitoring',
  pageTitle: 'Monitored sites',
  intro:
    'Sites FluxRadar re-checks on a schedule and asks the AI assistants about every week. Each site takes one place on your plan.',
  loading: 'Loading your monitored sites…',
  loadFailed: 'The monitored sites could not be loaded.',
  retry: 'Try again',
  limits: ({ tier, active, siteLimit, used, allowed }) =>
    `${tier} plan: ${active} of ${siteLimit} sites in use. Switches this period: ${used} of ${allowed}.`,
  statusActive: 'Monitored',
  statusPaused: 'Paused',
  pausedBy: {
    user: 'Paused by you',
    downgrade: 'Paused after a plan change',
    unpaid: 'Paused: payment problem',
    ended: 'Paused: subscription ended',
    refunded: 'Paused: refunded',
  },
  pausedNoAccess: {
    'no-subscription': 'Paused: no subscription',
    'not-started': 'Paused: subscription not started yet',
    'period-ended': 'Paused: paid period ended',
    unpaid: 'Paused: payment problem',
    canceled: 'Paused: subscription cancelled',
    paused: 'Paused: subscription paused',
  },
  activeSince: (date) => `Monitored since ${date}`,
  pause: 'Pause',
  resume: 'Resume',
  pauseFor: (host) => `Pause ${host}`,
  resumeFor: (host) => `Resume ${host}`,
  removeFor: (host) => `Stop monitoring ${host}`,
  keepFor: (host) => `Keep monitoring ${host}`,
  graceSwitchingHint: 'Sites cannot be switched on or resumed until the payment goes through.',
  remove: 'Stop monitoring',
  removeConfirm: (domain) =>
    `Stop monitoring ${domain}? Its history is kept for a while, but its place on your plan is freed.`,
  keepIt: 'Keep monitoring',
  addTitle: 'Add a site',
  addSite: 'Site',
  siteLabel: 'Site',
  languageLabel: 'Language of the questions',
  languageHint: 'The assistants are asked in this language. Pick the one your customers use.',
  languageNames: { uk: 'Ukrainian', en: 'English', ru: 'Russian', pl: 'Polish' },
  activate: 'Start monitoring',
  noProfiles: 'Add a site on the Sites tab first, then come back to monitor it.',
  allMonitored: 'Every site you have is already monitored.',
  emptyTitle: 'No site is monitored yet',
  emptyBody: 'Choose one of your sites below to start.',
  noAccess: {
    'no-subscription': 'Monitoring needs a subscription, and you do not have one yet.',
    'not-started':
      'Your subscription has not started yet. It begins once the first payment arrives.',
    'period-ended': 'Your paid period has ended, so monitoring is paused.',
    unpaid: 'The last payment did not go through, so monitoring is paused.',
    canceled: 'Your subscription was cancelled, so monitoring is stopped.',
    paused: 'Your subscription is paused, so monitoring is paused too.',
  },
  graceNotice: (date) =>
    `The last payment did not go through. Weekly checks continue until ${date}; update your payment details to keep everything running.`,
  errors: {
    SITE_LIMIT_REACHED: 'Your plan has no free place. Pause or stop another site first.',
    SITE_SWAP_LIMIT_REACHED:
      'You have switched sites too often this period. Try again next period, or pick a site you already monitor.',
    SITE_ALREADY_MONITORED: 'This site is already monitored.',
    MONITORING_NOT_AVAILABLE: 'Monitoring needs an active subscription.',
    MONITORING_IN_GRACE:
      'The last payment did not go through. Sites can be switched on again once it is paid.',
  },
  genericError: 'That did not work. Try again in a moment.',
  tooManyChanges: 'Too many changes in a short time. Try again in a few minutes.',
  openSubscription: 'Open subscription',
  subscriptionLink: 'Subscription and billing',
  notificationsLink: 'Notifications',
  siteLimitReached: 'All sites your plan includes are in use.',
  extraSitesLink: 'Add extra sites',
  listTitle: 'Your sites',
  questionsLink: 'Questions',
  questionsLinkFor: (host) => `Questions of ${host}`,
  dashboardLink: 'Results',
  dashboardLinkFor: (host) => `Results of ${host}`,
};

const UK: SitesCopy = {
  navLabel: 'Моніторинг',
  windowTitle: 'Моніторинг',
  pageTitle: 'Сайти під моніторингом',
  intro:
    'Сайти, які FluxRadar регулярно перевіряє й щотижня питає про них AI-асистентів. Кожен сайт займає одне місце у вашому тарифі.',
  loading: 'Завантажуємо сайти під моніторингом…',
  loadFailed: 'Не вдалося завантажити сайти під моніторингом.',
  retry: 'Спробувати знову',
  limits: ({ tier, active, siteLimit, used, allowed }) =>
    `Тариф ${tier}: використано ${active} із ${siteLimit} сайтів. Перемикань за період: ${used} із ${allowed}.`,
  statusActive: 'Під моніторингом',
  statusPaused: 'Призупинено',
  pausedBy: {
    user: 'Призупинено вами',
    downgrade: 'Призупинено після зміни тарифу',
    unpaid: 'Призупинено: проблема з оплатою',
    ended: 'Призупинено: підписка закінчилась',
    refunded: 'Призупинено: повернення коштів',
  },
  pausedNoAccess: {
    'no-subscription': 'Призупинено: немає підписки',
    'not-started': 'Призупинено: підписка ще не почалась',
    'period-ended': 'Призупинено: оплачений період закінчився',
    unpaid: 'Призупинено: проблема з оплатою',
    canceled: 'Призупинено: підписку скасовано',
    paused: 'Призупинено: підписку призупинено',
  },
  activeSince: (date) => `Під моніторингом з ${date}`,
  pause: 'Призупинити',
  resume: 'Відновити',
  pauseFor: (host) => `Призупинити ${host}`,
  resumeFor: (host) => `Відновити ${host}`,
  removeFor: (host) => `Зупинити моніторинг ${host}`,
  keepFor: (host) => `Залишити моніторинг ${host}`,
  graceSwitchingHint: 'Поки платіж не пройде, сайти не можна вмикати чи відновлювати.',
  remove: 'Зупинити моніторинг',
  removeConfirm: (domain) =>
    `Зупинити моніторинг ${domain}? Історія ще якийсь час зберігається, але місце у тарифі звільниться.`,
  keepIt: 'Залишити моніторинг',
  addTitle: 'Додати сайт',
  addSite: 'Сайт',
  siteLabel: 'Сайт',
  languageLabel: 'Мова запитань',
  languageHint: 'Асистентів питають цією мовою. Оберіть ту, якою говорять ваші клієнти.',
  languageNames: { uk: 'Українська', en: 'Англійська', ru: 'Російська', pl: 'Польська' },
  activate: 'Почати моніторинг',
  noProfiles: 'Спершу додайте сайт на вкладці «Сайти», а потім поверніться сюди.',
  allMonitored: 'Усі ваші сайти вже під моніторингом.',
  emptyTitle: 'Жоден сайт ще не під моніторингом',
  emptyBody: 'Оберіть один зі своїх сайтів нижче, щоб почати.',
  noAccess: {
    'no-subscription': 'Для моніторингу потрібна підписка, а у вас її ще немає.',
    'not-started': 'Підписка ще не почалась. Вона розпочнеться після першого платежу.',
    'period-ended': 'Оплачений період закінчився, тому моніторинг призупинено.',
    unpaid: 'Останній платіж не пройшов, тому моніторинг призупинено.',
    canceled: 'Підписку скасовано, тому моніторинг зупинено.',
    paused: 'Підписку призупинено, тож моніторинг теж призупинено.',
  },
  graceNotice: (date) =>
    `Останній платіж не пройшов. Щотижневі перевірки тривають до ${date}; оновіть платіжні дані, щоб усе працювало далі.`,
  errors: {
    SITE_LIMIT_REACHED:
      'У вашому тарифі немає вільного місця. Спершу призупиніть або зупиніть інший сайт.',
    SITE_SWAP_LIMIT_REACHED:
      'Ви надто часто міняли сайти за цей період. Спробуйте в наступному періоді або оберіть сайт, який уже під моніторингом.',
    SITE_ALREADY_MONITORED: 'Цей сайт уже під моніторингом.',
    MONITORING_NOT_AVAILABLE: 'Для моніторингу потрібна активна підписка.',
    MONITORING_IN_GRACE:
      'Останній платіж не пройшов. Сайти можна буде вмикати знову, щойно його буде сплачено.',
  },
  genericError: 'Не вийшло. Спробуйте за хвилину.',
  tooManyChanges: 'Забагато змін за короткий час. Спробуйте за кілька хвилин.',
  openSubscription: 'Відкрити підписку',
  subscriptionLink: 'Підписка та оплата',
  notificationsLink: 'Сповіщення',
  siteLimitReached: 'Усі сайти, які входять у ваш тариф, використано.',
  extraSitesLink: 'Докупити сайти',
  listTitle: 'Ваші сайти',
  questionsLink: 'Запитання',
  questionsLinkFor: (host) => `Запитання сайту ${host}`,
  dashboardLink: 'Результати',
  dashboardLinkFor: (host) => `Результати сайту ${host}`,
};

const RU: SitesCopy = {
  navLabel: 'Мониторинг',
  windowTitle: 'Мониторинг',
  pageTitle: 'Сайты на мониторинге',
  intro:
    'Сайты, которые FluxRadar регулярно проверяет и каждую неделю спрашивает о них AI-ассистентов. Каждый сайт занимает одно место в вашем тарифе.',
  loading: 'Загружаем сайты на мониторинге…',
  loadFailed: 'Не удалось загрузить сайты на мониторинге.',
  retry: 'Попробовать снова',
  limits: ({ tier, active, siteLimit, used, allowed }) =>
    `Тариф ${tier}: использовано ${active} из ${siteLimit} сайтов. Переключений за период: ${used} из ${allowed}.`,
  statusActive: 'На мониторинге',
  statusPaused: 'Приостановлен',
  pausedBy: {
    user: 'Приостановлен вами',
    downgrade: 'Приостановлен после смены тарифа',
    unpaid: 'Приостановлен: проблема с оплатой',
    ended: 'Приостановлен: подписка закончилась',
    refunded: 'Приостановлен: возврат средств',
  },
  pausedNoAccess: {
    'no-subscription': 'Приостановлен: нет подписки',
    'not-started': 'Приостановлен: подписка ещё не началась',
    'period-ended': 'Приостановлен: оплаченный период закончился',
    unpaid: 'Приостановлен: проблема с оплатой',
    canceled: 'Приостановлен: подписка отменена',
    paused: 'Приостановлен: подписка приостановлена',
  },
  activeSince: (date) => `На мониторинге с ${date}`,
  pause: 'Приостановить',
  resume: 'Возобновить',
  pauseFor: (host) => `Приостановить ${host}`,
  resumeFor: (host) => `Возобновить ${host}`,
  removeFor: (host) => `Остановить мониторинг ${host}`,
  keepFor: (host) => `Оставить мониторинг ${host}`,
  graceSwitchingHint: 'Пока платёж не пройдёт, сайты нельзя включать или возобновлять.',
  remove: 'Остановить мониторинг',
  removeConfirm: (domain) =>
    `Остановить мониторинг ${domain}? История ещё некоторое время хранится, но место в тарифе освободится.`,
  keepIt: 'Оставить мониторинг',
  addTitle: 'Добавить сайт',
  addSite: 'Сайт',
  siteLabel: 'Сайт',
  languageLabel: 'Язык вопросов',
  languageHint:
    'Ассистентов спрашивают на этом языке. Выберите тот, на котором говорят ваши клиенты.',
  languageNames: { uk: 'Украинский', en: 'Английский', ru: 'Русский', pl: 'Польский' },
  activate: 'Начать мониторинг',
  noProfiles: 'Сначала добавьте сайт на вкладке «Сайты», затем вернитесь сюда.',
  allMonitored: 'Все ваши сайты уже на мониторинге.',
  emptyTitle: 'Ни один сайт пока не на мониторинге',
  emptyBody: 'Выберите один из своих сайтов ниже, чтобы начать.',
  noAccess: {
    'no-subscription': 'Для мониторинга нужна подписка, а у вас её пока нет.',
    'not-started': 'Подписка ещё не началась. Она начнётся после первого платежа.',
    'period-ended': 'Оплаченный период закончился, поэтому мониторинг приостановлен.',
    unpaid: 'Последний платёж не прошёл, поэтому мониторинг приостановлен.',
    canceled: 'Подписка отменена, поэтому мониторинг остановлен.',
    paused: 'Подписка приостановлена, поэтому мониторинг тоже приостановлен.',
  },
  graceNotice: (date) =>
    `Последний платёж не прошёл. Еженедельные проверки продолжаются до ${date}; обновите платёжные данные, чтобы всё работало дальше.`,
  errors: {
    SITE_LIMIT_REACHED:
      'В вашем тарифе нет свободного места. Сначала приостановите или остановите другой сайт.',
    SITE_SWAP_LIMIT_REACHED:
      'Вы слишком часто меняли сайты в этом периоде. Попробуйте в следующем или выберите сайт, который уже на мониторинге.',
    SITE_ALREADY_MONITORED: 'Этот сайт уже на мониторинге.',
    MONITORING_NOT_AVAILABLE: 'Для мониторинга нужна активная подписка.',
    MONITORING_IN_GRACE:
      'Последний платёж не прошёл. Сайты можно будет включать снова, как только он будет оплачен.',
  },
  genericError: 'Не получилось. Попробуйте через минуту.',
  tooManyChanges: 'Слишком много изменений за короткое время. Попробуйте через несколько минут.',
  openSubscription: 'Открыть подписку',
  subscriptionLink: 'Подписка и оплата',
  notificationsLink: 'Уведомления',
  siteLimitReached: 'Все сайты, которые входят в ваш тариф, используются.',
  extraSitesLink: 'Докупить сайты',
  listTitle: 'Ваши сайты',
  questionsLink: 'Вопросы',
  questionsLinkFor: (host) => `Вопросы сайта ${host}`,
  dashboardLink: 'Результаты',
  dashboardLinkFor: (host) => `Результаты сайта ${host}`,
};

export const sitesCopy: Readonly<Record<Language, SitesCopy>> = { en: EN, uk: UK, ru: RU };
