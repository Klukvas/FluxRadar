// The monitoring landing page, in each interface language. Prices and plan counts are not
// written here; they come from the offer.

import type { Language } from './i18n';

export interface LandingItem {
  readonly title: string;
  readonly body: string;
}

export interface MonitoringLandingCopy {
  readonly documentTitle: string;
  readonly seePlans: string;
  readonly title: string;
  readonly lede: string;
  readonly chainTitle: string;
  readonly chain: readonly LandingItem[];
  readonly featuresTitle: string;
  readonly features: readonly LandingItem[];
  readonly reportTitle: string;
  readonly reportBody: (tiers: string) => string;
  readonly audienceTitle: string;
  readonly audience: readonly LandingItem[];
  readonly snapshotTitle: string;
  readonly snapshotBody: string;
  readonly snapshotLink: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly retry: string;
}

export const monitoringLandingCopy: Readonly<Record<Language, MonitoringLandingCopy>> = {
  en: {
    documentTitle: 'AI visibility monitoring | FluxRadar',
    seePlans: 'See plans',
    title: 'Why ChatGPT does not recommend your business, and what to fix',
    lede: 'Monitoring asks AI assistants the questions your customers ask, shows whether they name you and whom they name instead, and turns what it finds into a list of things to fix.',
    chainTitle: 'From a question to a visible change',
    chain: [
      {
        title: 'Monitoring',
        body: 'Your questions are asked every week; on larger plans, some of them once a month.',
      },
      { title: 'Diagnosis', body: 'See what on your site and around it gets in the way.' },
      { title: 'Actions', body: 'A concrete list of what to fix, tied to what was found.' },
      {
        title: 'Visible change',
        body: 'Mark an action done and watch the dated numbers that follow.',
      },
    ],
    featuresTitle: 'What you get',
    features: [
      {
        title: 'Dashboard',
        body: 'How often each assistant names you, your position and the trend.',
      },
      { title: 'Competitors', body: 'Which businesses are named instead of you.' },
      {
        title: 'Sources and local directories',
        body: 'Which pages the assistants cite, and which local directories appear in their answers.',
      },
      {
        title: 'Weekly site health check',
        body: 'Public pages are checked every week for problems that block visitors or AI crawlers.',
      },
      { title: 'What to fix', body: 'Actions with drafts you check before publishing.' },
      {
        title: 'Digest and alerts',
        body: 'A weekly digest and problem alerts by email, and in Telegram once you link a chat.',
      },
    ],
    reportTitle: 'Monthly report',
    reportBody: (tiers) => `A monthly PDF report on these plans: ${tiers}.`,
    audienceTitle: 'Who it is for',
    audience: [
      {
        title: 'Agencies and SEO freelancers',
        body: 'Several client sites in one account, with a report to hand over.',
      },
      {
        title: 'Small business owners',
        body: 'A plain answer on whether AI assistants recommend you, and what to do next.',
      },
    ],
    snapshotTitle: 'Try it once for free',
    snapshotBody:
      'One visibility snapshot: 10 questions to ChatGPT and Perplexity. It is a single observation and is not saved into monitoring.',
    snapshotLink: 'Get a free snapshot',
    loading: 'Loading…',
    loadFailed: 'This page could not be loaded.',
    retry: 'Try again',
  },
  uk: {
    documentTitle: 'Моніторинг видимості в ШІ | FluxRadar',
    seePlans: 'Переглянути тарифи',
    title: 'Чому ChatGPT не рекомендує ваш бізнес і що виправити',
    lede: 'Моніторинг ставить асистентам ШІ запитання ваших клієнтів, показує, чи називають вас і кого називають замість вас, і перетворює знайдене на список того, що виправити.',
    chainTitle: 'Від запитання до помітних змін',
    chain: [
      {
        title: 'Моніторинг',
        body: 'Ваші запитання ставимо щотижня; на більших тарифах частину з них — раз на місяць.',
      },
      { title: 'Діагностика', body: 'Видно, що на сайті й навколо нього заважає.' },
      { title: 'Дії', body: 'Конкретний список виправлень, прив’язаний до знайденого.' },
      {
        title: 'Помітні зміни',
        body: 'Позначте дію виконаною і стежте за датованими цифрами далі.',
      },
    ],
    featuresTitle: 'Що ви отримуєте',
    features: [
      {
        title: 'Панель',
        body: 'Як часто кожен асистент називає вас, ваша позиція і тренд.',
      },
      { title: 'Конкуренти', body: 'Які компанії називають замість вас.' },
      {
        title: 'Джерела й місцеві каталоги',
        body: 'На які сторінки посилаються асистенти і які місцеві каталоги трапляються в їхніх відповідях.',
      },
      {
        title: 'Щотижнева перевірка стану сайту',
        body: 'Щотижня перевіряємо публічні сторінки на проблеми, що заважають відвідувачам або ШІ-краулерам.',
      },
      { title: 'Що виправити', body: 'Дії з чернетками, які ви перевіряєте перед публікацією.' },
      {
        title: 'Дайджест і попередження',
        body: 'Щотижневий дайджест і попередження про проблеми поштою, а в Telegram — після підключення чату.',
      },
    ],
    reportTitle: 'Щомісячний звіт',
    reportBody: (tiers) => `Щомісячний PDF-звіт на тарифах: ${tiers}.`,
    audienceTitle: 'Для кого це',
    audience: [
      {
        title: 'Агенції та SEO-фрилансери',
        body: 'Кілька сайтів клієнтів в одному акаунті та звіт, який можна передати.',
      },
      {
        title: 'Власники малого бізнесу',
        body: 'Проста відповідь, чи рекомендують вас асистенти ШІ, і що робити далі.',
      },
    ],
    snapshotTitle: 'Спробуйте один раз безкоштовно',
    snapshotBody:
      'Один зріз видимості: 10 запитань до ChatGPT і Perplexity. Це одноразове спостереження, воно не зберігається в моніторинг.',
    snapshotLink: 'Отримати безкоштовний зріз',
    loading: 'Завантаження…',
    loadFailed: 'Не вдалося завантажити сторінку.',
    retry: 'Спробувати ще раз',
  },
  ru: {
    documentTitle: 'Мониторинг видимости в ИИ | FluxRadar',
    seePlans: 'Посмотреть тарифы',
    title: 'Почему ChatGPT не рекомендует ваш бизнес и что исправить',
    lede: 'Мониторинг задаёт ИИ-ассистентам вопросы ваших клиентов, показывает, называют ли вас и кого называют вместо вас, и превращает найденное в список того, что исправить.',
    chainTitle: 'От вопроса к заметным изменениям',
    chain: [
      {
        title: 'Мониторинг',
        body: 'Ваши вопросы задаём каждую неделю; на больших тарифах часть из них — раз в месяц.',
      },
      { title: 'Диагностика', body: 'Видно, что на сайте и вокруг него мешает.' },
      { title: 'Действия', body: 'Конкретный список исправлений, привязанный к найденному.' },
      {
        title: 'Заметные изменения',
        body: 'Отметьте действие выполненным и следите за датированными цифрами дальше.',
      },
    ],
    featuresTitle: 'Что вы получаете',
    features: [
      {
        title: 'Панель',
        body: 'Как часто каждый ассистент называет вас, ваша позиция и тренд.',
      },
      { title: 'Конкуренты', body: 'Какие компании называют вместо вас.' },
      {
        title: 'Источники и местные каталоги',
        body: 'На какие страницы ссылаются ассистенты и какие местные каталоги встречаются в их ответах.',
      },
      {
        title: 'Еженедельная проверка состояния сайта',
        body: 'Каждую неделю проверяем публичные страницы на проблемы, мешающие посетителям или ИИ-краулерам.',
      },
      {
        title: 'Что исправить',
        body: 'Действия с черновиками, которые вы проверяете перед публикацией.',
      },
      {
        title: 'Дайджест и предупреждения',
        body: 'Еженедельный дайджест и предупреждения о проблемах по почте, а в Telegram — после подключения чата.',
      },
    ],
    reportTitle: 'Ежемесячный отчёт',
    reportBody: (tiers) => `Ежемесячный PDF-отчёт на тарифах: ${tiers}.`,
    audienceTitle: 'Для кого это',
    audience: [
      {
        title: 'Агентства и SEO-фрилансеры',
        body: 'Несколько сайтов клиентов в одном аккаунте и отчёт, который можно передать.',
      },
      {
        title: 'Владельцы малого бизнеса',
        body: 'Простой ответ, рекомендуют ли вас ИИ-ассистенты, и что делать дальше.',
      },
    ],
    snapshotTitle: 'Попробуйте один раз бесплатно',
    snapshotBody:
      'Один срез видимости: 10 вопросов к ChatGPT и Perplexity. Это однократное наблюдение, оно не сохраняется в мониторинг.',
    snapshotLink: 'Получить бесплатный срез',
    loading: 'Загрузка…',
    loadFailed: 'Не удалось загрузить страницу.',
    retry: 'Повторить',
  },
};
