// The free snapshot screen, in each interface language. Server messages are never shown:
// every state and refusal has its own sentence here.

import type { Language } from '../i18n';
import { endSentence } from './subscription-plural';

export interface VisibilitySnapshotCopy {
  readonly windowTitle: string;
  readonly pageTitle: string;
  readonly intro: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly retry: string;
  readonly unavailable: string;
  readonly pricingLink: string;
  readonly verifyTitle: string;
  readonly verifyBody: string;
  readonly resend: string;
  readonly siteLabel: string;
  readonly languageLabel: string;
  readonly languageHint: string;
  readonly consent: string;
  readonly noticeLink: string;
  readonly noticeFailed: string;
  readonly submit: string;
  readonly submitting: string;
  readonly addSite: string;
  readonly noSites: string;
  readonly sitesFailed: string;
  readonly editSite: string;
  readonly subscribe: string;
  readonly used: string;
  readonly domainUsed: (date: string) => string;
  readonly refusals: Readonly<Record<string, string>>;
  readonly dailyLimit: (time: string) => string;
  readonly genericRefusal: string;
  readonly queued: string;
  readonly running: string;
  readonly paused: string;
  readonly stillWorking: string;
  readonly checkAgain: string;
  readonly ready: string;
  readonly partialBudget: (asked: number, total: number) => string;
  readonly partialProviders: string;
  /** Names no cause: some questions have no answer and may never have been asked. */
  readonly partialAnswered: (asked: number, total: number) => string;
  readonly partialPaused: (asked: number, total: number) => string;
  readonly pausedReleased: string;
  readonly pausedKept: string;
  readonly generationFailed: string;
  readonly failedReleased: string;
  readonly failedBudgetReleased: string;
  readonly failedKept: string;
  readonly resultTitle: (brand: string, domain: string) => string;
  readonly perEngine: (engine: string, mentioned: number, answered: number) => string;
  readonly questionsTitle: string;
  readonly questionColumn: string;
  readonly mentioned: (position: number | null) => string;
  readonly notMentioned: string;
  readonly noAnswer: string;
  readonly pending: string;
  readonly namedTitle: string;
  readonly namedNone: string;
  readonly citedTitle: string;
  readonly citedNone: string;
  readonly answersCount: (count: number) => string;
  readonly observation: (date: string) => string;
  readonly models: (list: string) => string;
  readonly keptUntil: (date: string) => string;
}

export const visibilitySnapshotCopy: Readonly<Record<Language, VisibilitySnapshotCopy>> = {
  en: {
    windowTitle: 'Monitoring',
    pageTitle: 'Free visibility snapshot',
    intro:
      'We ask ChatGPT and Perplexity 10 questions about your kind of business, with web search, and show whether they name you. One snapshot per account and per domain.',
    loading: 'Loading…',
    loadFailed: 'The snapshot could not be loaded.',
    retry: 'Try again',
    unavailable: 'The free snapshot is not available right now.',
    pricingLink: 'See pricing',
    verifyTitle: 'Confirm your email first',
    verifyBody: 'Open the confirmation link we sent you, then come back to this page.',
    resend: 'Send the link again',
    siteLabel: 'Your site',
    languageLabel: 'Language of the questions',
    languageHint: 'The language your customers ask in.',
    consent:
      'I agree that my site’s business details and the questions built from them are sent to OpenAI and Perplexity to prepare this snapshot.',
    noticeLink: 'How this data is processed (opens in a new tab)',
    noticeFailed: 'The processing notice could not be loaded, so the consent cannot be sent yet.',
    submit: 'Get the snapshot',
    submitting: 'Sending…',
    addSite: 'Add a site',
    noSites: 'Add your site first, then come back to take the snapshot.',
    sitesFailed: 'Your sites could not be loaded.',
    editSite: 'Edit the site details',
    subscribe: 'Subscribe to monitoring',
    used: 'Your account has already had its free snapshot. Results are kept for 30 days.',
    domainUsed: (date) => endSentence(`This domain already had a free snapshot on ${date}`),
    refusals: {
      PROFILE_INCOMPLETE:
        'Add the industry, services or a description to this site first, so the questions fit your business.',
      SNAPSHOT_PAUSED: 'Free snapshots are paused for maintenance. Try again later.',
      SNAPSHOT_IP_LIMIT:
        'This network has used up its free snapshots for now. Try again in a few weeks. Attempts that got no answers count too.',
      SNAPSHOT_DOMAIN_LIMIT:
        'This domain and its subdomains have used up their free snapshots for now. Try again in a few weeks. Attempts that got no answers count too.',
      RATE_LIMITED: 'Too many attempts. Try again later.',
      NOT_FOUND: 'This site was not found. Choose another one.',
      VALIDATION: 'The request was not accepted. Reload the page and try again.',
    },
    dailyLimit: (time) => `Today’s free snapshots are all taken. Try again after ${time}.`,
    genericRefusal: 'The snapshot could not be started. Try again.',
    queued: 'Your snapshot is in the queue. This page updates by itself.',
    running: 'The assistants are being asked. This page updates by itself.',
    paused: 'Paused for maintenance. It will continue.',
    stillWorking: 'Still working. Come back later: the result will be here.',
    checkAgain: 'Check again',
    ready: 'Your snapshot is ready.',
    partialBudget: (asked, total) =>
      `Our daily limit for free snapshots was reached; answers came back for ${asked} of ${total} questions.`,
    partialProviders: 'Some assistants did not answer.',
    partialAnswered: (asked, total) => `Answers came back for ${asked} of ${total} questions.`,
    partialPaused: (asked, total) =>
      `Free snapshots were paused while yours was running; answers came back for ${asked} of ${total} questions.`,
    pausedReleased:
      'Free snapshots were paused before any answer came back, so this snapshot was not used. You can ask for a new one.',
    pausedKept:
      'Free snapshots were paused while yours was running, and no answer came back. This snapshot is used.',
    generationFailed: 'We could not prepare the questions for this site.',
    failedReleased:
      'No answers came back, so this snapshot was not used. You can ask for a new one.',
    failedKept:
      'No answers came back. This snapshot is used: the assistants had already been asked.',
    failedBudgetReleased:
      'Our daily limit for free snapshots was reached before any answer came back, so this snapshot was not used. You can ask for a new one after 00:00 UTC.',
    resultTitle: (brand, domain) => `${brand} (${domain})`,
    perEngine: (engine, mentioned, answered) =>
      `Mentioned in ${mentioned} of ${answered} ${engine} answers.`,
    questionsTitle: 'Question by question',
    questionColumn: 'Question',
    mentioned: (position) => (position === null ? 'Mentioned' : `Mentioned, position ${position}`),
    notMentioned: 'Not mentioned',
    noAnswer: 'No answer',
    pending: 'Waiting',
    namedTitle: 'Named instead of you',
    namedNone: 'No other business was named.',
    citedTitle: 'Cited sites',
    citedNone: 'No sites were cited.',
    answersCount: (count) => `answers: ${count}`,
    observation: (date) =>
      `${endSentence(`One answer per question and assistant on ${date}`)} Answers vary; a subscription asks every week and shows the trend.`,
    models: (list) => `Models: ${list}. With web search.`,
    keptUntil: (date) => endSentence(`This result is kept until ${date}`),
  },
  uk: {
    windowTitle: 'Моніторинг',
    pageTitle: 'Безкоштовний зріз видимості',
    intro:
      'Ставимо ChatGPT і Perplexity 10 запитань про бізнес вашого типу з пошуком в інтернеті та показуємо, чи називають вас. Один зріз на обліковий запис і на домен.',
    loading: 'Завантаження…',
    loadFailed: 'Не вдалося завантажити зріз.',
    retry: 'Спробувати ще раз',
    unavailable: 'Безкоштовний зріз зараз недоступний.',
    pricingLink: 'Переглянути ціни',
    verifyTitle: 'Спершу підтвердьте пошту',
    verifyBody: 'Відкрийте посилання для підтвердження з листа й поверніться на цю сторінку.',
    resend: 'Надіслати посилання ще раз',
    siteLabel: 'Ваш сайт',
    languageLabel: 'Мова запитань',
    languageHint: 'Мова, якою запитують ваші клієнти.',
    consent:
      'Я погоджуюся, що дані мого сайту про бізнес і побудовані з них запитання буде надіслано OpenAI та Perplexity для підготовки цього зрізу.',
    noticeLink: 'Як обробляються ці дані (відкриється в новій вкладці)',
    noticeFailed:
      'Не вдалося завантажити повідомлення про обробку даних, тому згоду поки не можна надіслати.',
    submit: 'Отримати зріз',
    submitting: 'Надсилаємо…',
    addSite: 'Додати сайт',
    noSites: 'Спершу додайте свій сайт, а потім поверніться, щоб отримати зріз.',
    sitesFailed: 'Не вдалося завантажити ваші сайти.',
    editSite: 'Редагувати дані сайту',
    subscribe: 'Підписатися на моніторинг',
    used: 'Ваш обліковий запис уже отримав безкоштовний зріз. Результати зберігаються 30 днів.',
    domainUsed: (date) => endSentence(`Для цього домену безкоштовний зріз уже був ${date}`),
    refusals: {
      PROFILE_INCOMPLETE:
        'Спершу додайте для цього сайту галузь, послуги або опис, щоб запитання відповідали вашому бізнесу.',
      SNAPSHOT_PAUSED: 'Безкоштовні зрізи призупинено на обслуговування. Спробуйте пізніше.',
      SNAPSHOT_IP_LIMIT:
        'З цієї мережі безкоштовні зрізи поки що вичерпано. Спробуйте через кілька тижнів. Спроби без відповідей теж враховуються.',
      SNAPSHOT_DOMAIN_LIMIT:
        'Для цього домену та його піддоменів безкоштовні зрізи поки що вичерпано. Спробуйте через кілька тижнів. Спроби без відповідей теж враховуються.',
      RATE_LIMITED: 'Забагато спроб. Спробуйте пізніше.',
      NOT_FOUND: 'Цей сайт не знайдено. Виберіть інший.',
      VALIDATION: 'Запит не прийнято. Оновіть сторінку та спробуйте ще раз.',
    },
    dailyLimit: (time) => `Сьогоднішні безкоштовні зрізи вичерпано. Спробуйте після ${time}.`,
    genericRefusal: 'Не вдалося запустити зріз. Спробуйте ще раз.',
    queued: 'Ваш зріз у черзі. Сторінка оновиться сама.',
    running: 'Запитуємо асистентів. Сторінка оновиться сама.',
    paused: 'Призупинено на обслуговування. Роботу буде продовжено.',
    stillWorking: 'Ще працюємо. Поверніться пізніше: результат буде тут.',
    checkAgain: 'Перевірити ще раз',
    ready: 'Ваш зріз готовий.',
    partialBudget: (asked, total) =>
      `Досягнуто нашого денного ліміту безкоштовних зрізів; відповіді отримано на ${asked} із ${total} запитань.`,
    partialProviders: 'Деякі асистенти не відповіли.',
    partialAnswered: (asked, total) => `Відповіді отримано на ${asked} із ${total} запитань.`,
    partialPaused: (asked, total) =>
      `Безкоштовні зрізи призупинили, поки ваш зріз виконувався; відповіді отримано на ${asked} із ${total} запитань.`,
    pausedReleased:
      'Безкоштовні зрізи призупинили до того, як надійшла хоч одна відповідь, тож цей зріз не використано. Можна замовити новий.',
    pausedKept:
      'Безкоштовні зрізи призупинили, поки ваш зріз виконувався, і відповідей не надійшло. Цей зріз використано.',
    generationFailed: 'Не вдалося підготувати запитання для цього сайту.',
    failedReleased: 'Відповідей не отримано, тож зріз не використано. Можна замовити новий.',
    failedKept: 'Відповідей не отримано. Цей зріз використано: асистентам уже надіслали запитання.',
    failedBudgetReleased:
      'Наш денний ліміт безкоштовних зрізів вичерпався до того, як надійшла хоч одна відповідь, тож цей зріз не використано. Новий можна замовити після 00:00 UTC.',
    resultTitle: (brand, domain) => `${brand} (${domain})`,
    perEngine: (engine, mentioned, answered) =>
      `Згадано у ${mentioned} із ${answered} відповідей ${engine}.`,
    questionsTitle: 'За запитаннями',
    questionColumn: 'Запитання',
    mentioned: (position) => (position === null ? 'Згадано' : `Згадано, позиція ${position}`),
    notMentioned: 'Не згадано',
    noAnswer: 'Немає відповіді',
    pending: 'Очікує',
    namedTitle: 'Кого називають замість вас',
    namedNone: 'Інших компаній не названо.',
    citedTitle: 'Сайти, на які посилаються',
    citedNone: 'Посилань на сайти не було.',
    answersCount: (count) => `відповідей: ${count}`,
    observation: (date) =>
      `${endSentence(`По одній відповіді на запитання від кожного асистента, ${date}`)} Відповіді змінюються; за підпискою ми запитуємо щотижня й показуємо тренд.`,
    models: (list) => `Моделі: ${list}. З пошуком в інтернеті.`,
    keptUntil: (date) => endSentence(`Результат зберігається до ${date}`),
  },
  ru: {
    windowTitle: 'Мониторинг',
    pageTitle: 'Бесплатный срез видимости',
    intro:
      'Задаём ChatGPT и Perplexity 10 вопросов о бизнесе вашего типа с поиском в интернете и показываем, называют ли вас. Один срез на аккаунт и на домен.',
    loading: 'Загрузка…',
    loadFailed: 'Не удалось загрузить срез.',
    retry: 'Повторить',
    unavailable: 'Бесплатный срез сейчас недоступен.',
    pricingLink: 'Посмотреть цены',
    verifyTitle: 'Сначала подтвердите почту',
    verifyBody: 'Откройте ссылку для подтверждения из письма и вернитесь на эту страницу.',
    resend: 'Отправить ссылку ещё раз',
    siteLabel: 'Ваш сайт',
    languageLabel: 'Язык вопросов',
    languageHint: 'Язык, на котором спрашивают ваши клиенты.',
    consent:
      'Я соглашаюсь, что данные моего сайта о бизнесе и построенные из них вопросы будут отправлены OpenAI и Perplexity для подготовки этого среза.',
    noticeLink: 'Как обрабатываются эти данные (откроется в новой вкладке)',
    noticeFailed:
      'Не удалось загрузить уведомление об обработке данных, поэтому согласие пока нельзя отправить.',
    submit: 'Получить срез',
    submitting: 'Отправляем…',
    addSite: 'Добавить сайт',
    noSites: 'Сначала добавьте свой сайт, а потом вернитесь за срезом.',
    sitesFailed: 'Не удалось загрузить ваши сайты.',
    editSite: 'Изменить данные сайта',
    subscribe: 'Подписаться на мониторинг',
    used: 'Ваш аккаунт уже получил бесплатный срез. Результаты хранятся 30 дней.',
    domainUsed: (date) => endSentence(`Для этого домена бесплатный срез уже был ${date}`),
    refusals: {
      PROFILE_INCOMPLETE:
        'Сначала добавьте для этого сайта отрасль, услуги или описание, чтобы вопросы подходили вашему бизнесу.',
      SNAPSHOT_PAUSED: 'Бесплатные срезы приостановлены на обслуживание. Попробуйте позже.',
      SNAPSHOT_IP_LIMIT:
        'Из этой сети бесплатные срезы пока исчерпаны. Попробуйте через несколько недель. Попытки без ответов тоже учитываются.',
      SNAPSHOT_DOMAIN_LIMIT:
        'Для этого домена и его поддоменов бесплатные срезы пока исчерпаны. Попробуйте через несколько недель. Попытки без ответов тоже учитываются.',
      RATE_LIMITED: 'Слишком много попыток. Попробуйте позже.',
      NOT_FOUND: 'Этот сайт не найден. Выберите другой.',
      VALIDATION: 'Запрос не принят. Обновите страницу и попробуйте ещё раз.',
    },
    dailyLimit: (time) => `Сегодняшние бесплатные срезы закончились. Попробуйте после ${time}.`,
    genericRefusal: 'Не удалось запустить срез. Попробуйте ещё раз.',
    queued: 'Ваш срез в очереди. Страница обновится сама.',
    running: 'Спрашиваем ассистентов. Страница обновится сама.',
    paused: 'Приостановлено на обслуживание. Работа будет продолжена.',
    stillWorking: 'Ещё работаем. Вернитесь позже: результат будет здесь.',
    checkAgain: 'Проверить снова',
    ready: 'Ваш срез готов.',
    partialBudget: (asked, total) =>
      `Достигнут наш дневной лимит бесплатных срезов; ответы получены на ${asked} из ${total} вопросов.`,
    partialProviders: 'Некоторые ассистенты не ответили.',
    partialAnswered: (asked, total) => `Ответы получены на ${asked} из ${total} вопросов.`,
    partialPaused: (asked, total) =>
      `Бесплатные срезы приостановили, пока ваш срез выполнялся; ответы получены на ${asked} из ${total} вопросов.`,
    pausedReleased:
      'Бесплатные срезы приостановили до того, как пришёл хоть один ответ, поэтому этот срез не использован. Можно заказать новый.',
    pausedKept:
      'Бесплатные срезы приостановили, пока ваш срез выполнялся, и ответов не пришло. Этот срез использован.',
    generationFailed: 'Не удалось подготовить вопросы для этого сайта.',
    failedReleased: 'Ответов не получено, поэтому срез не использован. Можно заказать новый.',
    failedKept: 'Ответов не получено. Этот срез использован: ассистентам уже отправили вопросы.',
    failedBudgetReleased:
      'Наш дневной лимит бесплатных срезов был исчерпан до того, как пришёл хоть один ответ, поэтому этот срез не использован. Новый можно заказать после 00:00 UTC.',
    resultTitle: (brand, domain) => `${brand} (${domain})`,
    perEngine: (engine, mentioned, answered) =>
      `Вас упомянули в ${mentioned} из ${answered} ответов ${engine}.`,
    questionsTitle: 'По вопросам',
    questionColumn: 'Вопрос',
    mentioned: (position) => (position === null ? 'Упомянули' : `Упомянули, позиция ${position}`),
    notMentioned: 'Не упомянули',
    noAnswer: 'Нет ответа',
    pending: 'Ожидает',
    namedTitle: 'Кого называют вместо вас',
    namedNone: 'Другие компании не названы.',
    citedTitle: 'Сайты, на которые ссылаются',
    citedNone: 'Ссылок на сайты не было.',
    answersCount: (count) => `ответов: ${count}`,
    observation: (date) =>
      `${endSentence(`По одному ответу на вопрос от каждого ассистента, ${date}`)} Ответы меняются; по подписке мы спрашиваем каждую неделю и показываем тренд.`,
    models: (list) => `Модели: ${list}. С поиском в интернете.`,
    keptUntil: (date) => endSentence(`Результат хранится до ${date}`),
  },
};
