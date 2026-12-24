// The Ukrainian and Russian words of the dashboard, split out of dashboard-copy.ts
// to keep each file small. Both are typed as DashboardCopy, so a missing key still
// fails the type check.

import type { DashboardCopy } from './dashboard-copy';
import { counted } from './subscription-plural';

/** The change in percentage points the server needs before it calls a trend up or down. */
export const TREND_CHANGE_POINTS = 10;

/** A sentence's last word may already carry its full stop ("2027 р."); never write two. */
export function withoutFinalStop(text: string): string {
  return text.endsWith('.') ? text.slice(0, -1) : text;
}

export const uk: DashboardCopy = {
  windowTitle: 'Моніторинг',
  pageTitle: 'Видимість у ШІ',
  lead: (host) =>
    `Чи рекомендують ${host} асистенти ШІ? Кого рекомендують замість вас і де вас бракує?`,
  backToSites: 'Назад до сайтів',
  questionsLink: 'Керувати запитаннями',
  loading: 'Завантажуємо результати',
  loadFailed: 'Зараз не вдалося завантажити результати.',
  loadRateLimited: 'Забагато запитів. Зачекайте трохи й спробуйте ще раз.',
  loadNotFound: 'Цього сайту немає серед ваших сайтів під моніторингом.',
  questionNotFound: 'Це запитання не знайдено. Можливо, його вилучили з цього сайту.',
  retry: 'Спробувати ще раз',
  generatedAt: (moment, timeZone) => `Оновлено ${moment} (${timeZone})`,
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
  weekLabel: (week, from) => `Тиждень ${week}, з ${from}`,
  monthLabel: (from) => `Місяць з ${from}`,
  rollingWindow: (range) => `${range}, ковзні 4 тижні`,
  singleObservation: (month) => `одне спостереження, місяць з ${month}`,
  allEngines: 'Усі асистенти',
  noPeriod: 'періоду ще немає',
  emptyTitle: 'Результатів ще немає',
  emptyBody:
    'Першу перевірку ще не завершено. Перші результати з’являться після першої щотижневої перевірки: тут буде видно, чи рекомендують ваш сайт ChatGPT, Perplexity і Gemini. Для стійкої картини потрібно близько чотирьох щотижневих перевірок.',
  collecting:
    'Дані ще збираються: чотиритижневе вікно не заповнене, тому ці цифри можуть сильно змінюватися від тижня до тижня.',
  pausedTitle: 'Для цього сайту перевірки не виконуються.',
  pausedReasons: {
    user: 'Ви призупинили його.',
    downgrade: 'Після зміни тарифу для нього не лишилося місця.',
    unpaid: 'Останній платіж не пройшов.',
    ended: 'Підписка завершилась.',
    refunded: 'Підписку повернули.',
  },
  noAccess: 'Ваша підписка зараз не дає доступу.',
  pausedKeep: 'Нижче останні зібрані результати.',
  subscriptionLink: 'Відкрити сторінку підписки',
  resumeLink: 'Відновіть його у списку сайтів.',
  noPooledEngines: 'Жодного асистента ще не виміряно',
  boundViolationStopped: (asked, planned, period) =>
    `Останню перевірку (${period}) призупинено раніше: відповідь одного з постачальників коштувала дорожче, ніж очікувалося, тому перевірки зупинено, щоб захистити бюджет. Поставлено ${asked} із ${counted('uk', planned, ['запитання', 'запитань', 'запитань'])}, тому цей період охоплює менше запитань.`,
  budgetStopped: (asked, planned, period) =>
    `Останню перевірку (${period}) зупинено раніше: поставлено ${asked} із ${counted('uk', planned, ['запитання', 'запитань', 'запитань'])}. Решту пропущено, щоб вкластися в ліміт перевірок вашого тарифу, тому цей період охоплює менше запитань.`,
  deferred:
    'Останню перевірку відкладено, вона виконається пізніше. У результатах нижче її ще немає.',
  headlineTitle: 'Чи рекомендують вас асистенти ШІ?',
  shareLabel: 'Відповіді, у яких названо ваш сайт',
  answersLine: (mentioned, answered) =>
    `Ваш сайт названо у ${mentioned} із ${answered} відповідей.`,
  noAnswersYet: 'У цьому вікні ще немає відповідей.',
  reliabilityTitle: 'Наскільки це надійно?',
  unconfirmed: (count) =>
    `Відповідей, що відрізняються від минулого тижня й не мали повторного запитання для підтвердження: ${count}. Кожну враховано один раз, як її дали спершу.`,
  excludedIntro: 'Ці спроби не входять у відсоток:',
  excludedFailed: (count) => `Помилок, тож відповіді для підрахунку немає: ${count}.`,
  excludedRefused: (count) => `Асистент відмовився відповідати: ${count}.`,
  excludedSkipped: (count) => `Пропущено, щоб вкластися в ліміт перевірок вашого тарифу: ${count}.`,
  zeroNextStep: 'Наступний крок: подивіться, де з’явитися.',
  jumpToDirectories: 'Де з’явитися',
  jumpMissing: (count) => `Місць, де вас ще не названо: ${count}.`,
  enginesTitle: 'За асистентами',
  availability: {
    'no-data-yet': 'Даних ще немає: цей асистент не відповідав у цьому вікні.',
    'not-in-plan': 'Не входить до вашого тарифу.',
    'not-consented': 'Не перевіряється: потрібна ваша згода на обробку ШІ.',
  },
  trendDirections: {
    up: 'Зростання',
    down: 'Спад',
    stable: 'Приблизно так само',
    'not-enough-data': 'Даних ще замало, щоб судити про тренд',
  },
  trendLine: (direction, deltaPp) =>
    deltaPp === null
      ? direction
      : `${direction}: ${deltaPp} відсоткового пункту порівняно з 4 тижнями раніше`,
  trendStable: (deltaPp) =>
    `Приблизно так само (${deltaPp} пункту; зміною вважаємо від ${TREND_CHANGE_POINTS} пунктів)`,
  position: (rank, topThree, answers) =>
    `Позиція в переліках: медіана ${rank}; у першій трійці в ${topThree} із ${answers} відповідей, де вас названо.`,
  positionUnknown: 'Позиція в переліках: відповідей, де вас названо, ще замало.',
  monthlyTitle: 'Щомісячна перевірка',
  monthlyLine: (share, mentioned, answered) =>
    `${share}: названо у ${mentioned} із ${answered} відповідей.`,
  monthlyNote: 'Одне спостереження, а не середнє. У головну цифру воно не входить.',
  trendTitle: 'Динаміка по тижнях',
  trendIntro:
    'Частка відповідей, у яких названо вас, усереднена за чотири тижні до кожного тижня. Шкала від 0% до 100%.',
  chartLabel: 'Частка відповідей, у яких названо вас, по тижнях',
  chartSummary: (weeks, gaps) =>
    `Лінійний графік за ${counted('uk', weeks, ['тиждень', 'тижні', 'тижнів'])}. Тижнів без даних: ${gaps}. Нижче таблиця з тими самими цифрами.`,
  yAxis: 'Частка',
  gapLegend:
    'Штрихована смуга: за цей тиждень немає завершеної перевірки. Це відсутність даних, а не 0%.',
  gapCell: 'За цей тиждень даних немає',
  noModelChange: 'Без зміни моделі',
  showTable: 'Показати графік таблицею',
  tableWeek: 'Тиждень',
  tableChange: 'Зміна моделі',
  modelChangesTitle: 'Зміни моделей',
  modelChangeLine: (engine, from, to, week) =>
    `${engine} перейшов з ${from} на ${to}: ${withoutFinalStop(week)}. Цифри до і після зміни можуть бути непорівнянними.`,
  competitorsTitle: 'Кого ШІ рекомендує замість вас',
  ownShareLabel: 'Ваша частка згадок',
  // "із" asks for the genitive: 1 and 21 take the singular, every other count the plural.
  shareOfVoice: (brand, total) =>
    `Ваш бренд названо ${counted('uk', brand, ['раз', 'рази', 'разів'])} із ${counted('uk', total, ['згадки', 'згадок', 'згадок'])} компаній.`,
  instead: 'Названі в тих самих відповідях',
  noCompetitors: 'У цих відповідях не названо інших компаній.',
  answersNaming: (count) => `Відповідей, де її названо: ${count}`,
  trackedChip: 'Ви її відстежуєте',
  foundChip: 'Знайдено у відповідях',
  sourcesTitle: 'Сторінки, на які посилаються асистенти',
  sourcesIntro: 'Сайти, на які найчастіше посилалися у відповідях на ваші запитання.',
  noSources: 'Посилань на джерела ще не було.',
  citedLine: (citations, answers) => `Посилань: ${citations}. Відповідей: ${answers}.`,
  ownSiteChip: 'Ваш сайт',
  competitorChip: 'Конкурент',
  directoriesTitle: 'Де з’явитися',
  directoriesIntro:
    '«Знайдено у відповідях» означає, що асистент послався на сторінку там, де названо вас.',
  noDirectories: 'Каталогів для показу ще немає.',
  directoryFound: 'Знайдено у відповідях',
  directoryMissing: 'Не знайдено у відповідях',
  directoryHowTo:
    'Відкрийте посилання місця нижче, де вас ще не названо, і додайте або доповніть там профіль вашого бізнесу.',
  directoryEvidence: (name) => `Дивитися сторінку, на яку послалися: ${name}`,
  usageTitle: 'Використання та ліміти',
  usageRows: {
    sites: 'Сайти',
    questions: 'Запитання',
    weekly: 'Запитань щотижня',
    rotation: 'Запитань у щомісячній ротації',
    claude: 'Запитань для Claude',
    competitors: 'Відстежувані конкуренти',
  },
  usedOf: (used, limit) => `${used} із ${limit}`,
  latestRun: (period, status, progress) => `Остання перевірка, ${period}: ${status}. ${progress}`,
  questionsAsked: (asked, planned) =>
    `Поставлено ${asked} із ${counted('uk', planned, ['запитання', 'запитань', 'запитань'])}.`,
  questionsSoFar: (asked, planned) =>
    `У процесі: поки що ${asked} із ${counted('uk', planned, ['запитання', 'запитань', 'запитань'])}.`,
  notStarted: 'Ще не розпочато',
  runsTitle: 'Останні перевірки',
  runColumns: {
    period: 'Період',
    status: 'Стан',
    asked: 'Поставлено запитань',
    finished: 'Завершено',
  },
  runStatuses: {
    pending: 'Очікує',
    running: 'Виконується',
    completed: 'Завершено',
    partial: 'Частини відповідей немає',
    'budget-stopped': 'Зупинено раніше (ліміт)',
    deferred: 'Відкладено',
    failed: 'Невдало',
    skipped: 'Пропущено',
  },
  runStoppedByCost: 'Призупинено раніше (захист бюджету)',
  notFinished: 'Не завершено',
  questionsTitle: 'Запитання й останні відповіді',
  noQuestions: 'Запитань ще немає. Додайте їх на екрані запитань.',
  priorityChip: 'Пріоритетне',
  questionStatuses: { paused: 'Призупинено', disabled: 'Вимкнено' },
  notAskedYet: 'Ще не ставили.',
  named: (position) => (position === null ? 'Назвав вас' : `Назвав вас, позиція ${position}`),
  notNamed: 'Не назвав вас',
  noAnswer: 'Немає відповіді',
  confirmations: {
    single: '',
    confirmed: 'підтверджено повторною перевіркою',
    reverted: 'змінилося назад після повторної перевірки',
    unconfirmed: 'без повторної перевірки',
    'no-answer': '',
  },
  detailsLink: 'Відповіді та джерела',
  detailsFor: (question) => `Відповіді та джерела: ${question}`,
  questionPageTitle: 'Запитання',
  backToResults: 'Назад до результатів',
  questionLine: (language) => `Мова запитання: ${language}.`,
  noPeriods: 'Це запитання ще не ставили.',
  modelLabel: (model) => `Модель: ${model}`,
  resultLine: (summary) => `Результат: ${summary}`,
  attempt: (number) => `Спроба ${number}`,
  attemptsNote: 'Спроби після першої — це повтори або повторні перевірки.',
  askedAt: (moment, timeZone) => `Поставлено ${moment} (${timeZone})`,
  answerStatuses: {
    ok: 'Є відповідь',
    failed: 'Помилка, відповіді немає',
    refused: 'Відмова',
    'budget-skipped': 'Пропущено через ліміт',
  },
  textPurged: 'Текст цієї відповіді видалено через 12 місяців. Результат збережено.',
  noText: 'Тексту для цієї спроби немає.',
  answerText: 'Відповідь',
  citationsTitle: 'Джерела, на які послалися',
  noCitations: 'Джерел не наведено.',
  newTab: 'відкриється в новій вкладці',
  namedBusinesses: 'Інші названі компанії',
};

export const ru: DashboardCopy = {
  windowTitle: 'Мониторинг',
  pageTitle: 'Видимость в ИИ',
  lead: (host) =>
    `Рекомендуют ли ${host} ИИ-ассистенты? Кого рекомендуют вместо вас и где вас не хватает?`,
  backToSites: 'Назад к сайтам',
  questionsLink: 'Управлять вопросами',
  loading: 'Загружаем результаты',
  loadFailed: 'Сейчас не удалось загрузить результаты.',
  loadRateLimited: 'Слишком много запросов. Подождите немного и попробуйте снова.',
  loadNotFound: 'Этого сайта нет среди ваших сайтов под мониторингом.',
  questionNotFound: 'Этот вопрос не найден. Возможно, его убрали с этого сайта.',
  retry: 'Попробовать ещё раз',
  generatedAt: (moment, timeZone) => `Обновлено ${moment} (${timeZone})`,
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
  weekLabel: (week, from) => `Неделя ${week}, с ${from}`,
  monthLabel: (from) => `Месяц с ${from}`,
  rollingWindow: (range) => `${range}, скользящие 4 недели`,
  singleObservation: (month) => `одно наблюдение, месяц с ${month}`,
  allEngines: 'Все ассистенты',
  noPeriod: 'периода пока нет',
  emptyTitle: 'Результатов пока нет',
  emptyBody:
    'Первая проверка ещё не завершена. Первые результаты появятся после первой еженедельной проверки: здесь будет видно, рекомендуют ли ваш сайт ChatGPT, Perplexity и Gemini. Для устойчивой картины нужно около четырёх еженедельных проверок.',
  collecting:
    'Данные ещё собираются: четырёхнедельное окно не заполнено, поэтому эти цифры могут сильно меняться от недели к неделе.',
  pausedTitle: 'Для этого сайта проверки не выполняются.',
  pausedReasons: {
    user: 'Вы приостановили его.',
    downgrade: 'После смены тарифа для него не осталось места.',
    unpaid: 'Последний платёж не прошёл.',
    ended: 'Подписка закончилась.',
    refunded: 'Подписку вернули.',
  },
  noAccess: 'Ваша подписка сейчас не даёт доступа.',
  pausedKeep: 'Ниже последние собранные результаты.',
  subscriptionLink: 'Открыть страницу подписки',
  resumeLink: 'Возобновите его в списке сайтов.',
  noPooledEngines: 'Ни один ассистент пока не измерен',
  boundViolationStopped: (asked, planned, period) =>
    `Последняя проверка (${period}) приостановлена раньше: ответ одного из поставщиков обошёлся дороже ожидаемого, поэтому проверки остановлены, чтобы защитить бюджет. Задано ${asked} из ${counted('ru', planned, ['вопроса', 'вопросов', 'вопросов'])}, поэтому этот период охватывает меньше вопросов.`,
  budgetStopped: (asked, planned, period) =>
    `Последняя проверка (${period}) остановлена раньше: задано ${asked} из ${counted('ru', planned, ['вопроса', 'вопросов', 'вопросов'])}. Остальные пропущены, чтобы уложиться в лимит проверок вашего тарифа, поэтому этот период охватывает меньше вопросов.`,
  deferred: 'Последняя проверка отложена и выполнится позже. В результатах ниже её пока нет.',
  headlineTitle: 'Рекомендуют ли вас ИИ-ассистенты?',
  shareLabel: 'Ответы, в которых назван ваш сайт',
  answersLine: (mentioned, answered) => `Ваш сайт назван в ${mentioned} из ${answered} ответов.`,
  noAnswersYet: 'В этом окне пока нет ответов.',
  reliabilityTitle: 'Насколько это надёжно?',
  unconfirmed: (count) =>
    `Ответов, которые отличаются от прошлой недели и не получили повторного вопроса для подтверждения: ${count}. Каждый учтён один раз, как его дали сначала.`,
  excludedIntro: 'Эти попытки не входят в процент:',
  excludedFailed: (count) => `Ошибок, поэтому ответа для подсчёта нет: ${count}.`,
  excludedRefused: (count) => `Ассистент отказался отвечать: ${count}.`,
  excludedSkipped: (count) =>
    `Пропущено, чтобы уложиться в лимит проверок вашего тарифа: ${count}.`,
  zeroNextStep: 'Следующий шаг: посмотрите, где появиться.',
  jumpToDirectories: 'Где появиться',
  jumpMissing: (count) => `Мест, где вас ещё не назвали: ${count}.`,
  enginesTitle: 'По ассистентам',
  availability: {
    'no-data-yet': 'Данных пока нет: этот ассистент не отвечал в этом окне.',
    'not-in-plan': 'Не входит в ваш тариф.',
    'not-consented': 'Не проверяется: нужно ваше согласие на обработку ИИ.',
  },
  trendDirections: {
    up: 'Рост',
    down: 'Спад',
    stable: 'Примерно так же',
    'not-enough-data': 'Данных пока мало, чтобы судить о тренде',
  },
  trendLine: (direction, deltaPp) =>
    deltaPp === null
      ? direction
      : `${direction}: ${deltaPp} процентного пункта по сравнению с 4 неделями раньше`,
  trendStable: (deltaPp) =>
    `Примерно так же (${deltaPp} пункта; изменением считаем от ${TREND_CHANGE_POINTS} пунктов)`,
  position: (rank, topThree, answers) =>
    `Позиция в списках: медиана ${rank}; в первой тройке в ${topThree} из ${answers} ответов, где вас назвали.`,
  positionUnknown: 'Позиция в списках: ответов, где вас назвали, пока мало.',
  monthlyTitle: 'Ежемесячная проверка',
  monthlyLine: (share, mentioned, answered) =>
    `${share}: назван в ${mentioned} из ${answered} ответов.`,
  monthlyNote: 'Одно наблюдение, а не среднее. В главную цифру оно не входит.',
  trendTitle: 'Динамика по неделям',
  trendIntro:
    'Доля ответов, в которых назвали вас, усреднённая за четыре недели до каждой недели. Шкала от 0% до 100%.',
  chartLabel: 'Доля ответов, в которых назвали вас, по неделям',
  chartSummary: (weeks, gaps) =>
    `Линейный график за ${counted('ru', weeks, ['неделю', 'недели', 'недель'])}. Недель без данных: ${gaps}. Ниже таблица с теми же цифрами.`,
  yAxis: 'Доля',
  gapLegend:
    'Штрихованная полоса: за эту неделю нет завершённой проверки. Это отсутствие данных, а не 0%.',
  gapCell: 'За эту неделю данных нет',
  noModelChange: 'Без смены модели',
  showTable: 'Показать график таблицей',
  tableWeek: 'Неделя',
  tableChange: 'Смена модели',
  modelChangesTitle: 'Смены моделей',
  modelChangeLine: (engine, from, to, week) =>
    `${engine} перешёл с ${from} на ${to}: ${withoutFinalStop(week)}. Цифры до и после смены могут быть несопоставимы.`,
  competitorsTitle: 'Кого ИИ рекомендует вместо вас',
  ownShareLabel: 'Ваша доля упоминаний',
  // "из" asks for the genitive: 1 and 21 take the singular, every other count the plural.
  shareOfVoice: (brand, total) =>
    `Ваш бренд назван ${counted('ru', brand, ['раз', 'раза', 'раз'])} из ${counted('ru', total, ['упоминания', 'упоминаний', 'упоминаний'])} компаний.`,
  instead: 'Названы в тех же ответах',
  noCompetitors: 'В этих ответах не названо других компаний.',
  answersNaming: (count) => `Ответов, где её назвали: ${count}`,
  trackedChip: 'Вы её отслеживаете',
  foundChip: 'Найдена в ответах',
  sourcesTitle: 'Страницы, на которые ссылаются ассистенты',
  sourcesIntro: 'Сайты, на которые чаще всего ссылались в ответах на ваши вопросы.',
  noSources: 'Ссылок на источники пока не было.',
  citedLine: (citations, answers) => `Ссылок: ${citations}. Ответов: ${answers}.`,
  ownSiteChip: 'Ваш сайт',
  competitorChip: 'Конкурент',
  directoriesTitle: 'Где появиться',
  directoriesIntro:
    '«Найдено в ответах» значит, что ассистент сослался на страницу там, где названы вы.',
  noDirectories: 'Каталогов для показа пока нет.',
  directoryFound: 'Найдено в ответах',
  directoryMissing: 'Не найдено в ответах',
  directoryHowTo:
    'Откройте ссылку места ниже, где вас ещё не назвали, и добавьте или дополните там профиль вашего бизнеса.',
  directoryEvidence: (name) => `Смотреть страницу, на которую сослались: ${name}`,
  usageTitle: 'Использование и лимиты',
  usageRows: {
    sites: 'Сайты',
    questions: 'Вопросы',
    weekly: 'Вопросов каждую неделю',
    rotation: 'Вопросов в ежемесячной ротации',
    claude: 'Вопросов для Claude',
    competitors: 'Отслеживаемые конкуренты',
  },
  usedOf: (used, limit) => `${used} из ${limit}`,
  latestRun: (period, status, progress) => `Последняя проверка, ${period}: ${status}. ${progress}`,
  questionsAsked: (asked, planned) =>
    `Задано ${asked} из ${counted('ru', planned, ['вопроса', 'вопросов', 'вопросов'])}.`,
  questionsSoFar: (asked, planned) =>
    `В процессе: пока ${asked} из ${counted('ru', planned, ['вопроса', 'вопросов', 'вопросов'])}.`,
  notStarted: 'Ещё не начато',
  runsTitle: 'Последние проверки',
  runColumns: {
    period: 'Период',
    status: 'Состояние',
    asked: 'Задано вопросов',
    finished: 'Завершено',
  },
  runStatuses: {
    pending: 'Ожидает',
    running: 'Выполняется',
    completed: 'Завершено',
    partial: 'Части ответов нет',
    'budget-stopped': 'Остановлено раньше (лимит)',
    deferred: 'Отложено',
    failed: 'Неудачно',
    skipped: 'Пропущено',
  },
  runStoppedByCost: 'Приостановлено раньше (защита бюджета)',
  notFinished: 'Не завершено',
  questionsTitle: 'Вопросы и последние ответы',
  noQuestions: 'Вопросов пока нет. Добавьте их на экране вопросов.',
  priorityChip: 'Приоритетный',
  questionStatuses: { paused: 'Приостановлен', disabled: 'Выключен' },
  notAskedYet: 'Ещё не задавали.',
  named: (position) => (position === null ? 'Назвал вас' : `Назвал вас, позиция ${position}`),
  notNamed: 'Не назвал вас',
  noAnswer: 'Нет ответа',
  confirmations: {
    single: '',
    confirmed: 'подтверждено повторной проверкой',
    reverted: 'изменилось обратно после повторной проверки',
    unconfirmed: 'без повторной проверки',
    'no-answer': '',
  },
  detailsLink: 'Ответы и источники',
  detailsFor: (question) => `Ответы и источники: ${question}`,
  questionPageTitle: 'Вопрос',
  backToResults: 'Назад к результатам',
  questionLine: (language) => `Язык вопроса: ${language}.`,
  noPeriods: 'Этот вопрос ещё не задавали.',
  modelLabel: (model) => `Модель: ${model}`,
  resultLine: (summary) => `Результат: ${summary}`,
  attempt: (number) => `Попытка ${number}`,
  attemptsNote: 'Попытки после первой — это повторы или повторные проверки.',
  askedAt: (moment, timeZone) => `Задано ${moment} (${timeZone})`,
  answerStatuses: {
    ok: 'Есть ответ',
    failed: 'Ошибка, ответа нет',
    refused: 'Отказ',
    'budget-skipped': 'Пропущено из-за лимита',
  },
  textPurged: 'Текст этого ответа удалён через 12 месяцев. Результат сохранён.',
  noText: 'Текста для этой попытки нет.',
  answerText: 'Ответ',
  citationsTitle: 'Источники, на которые сослались',
  noCitations: 'Источники не указаны.',
  newTab: 'откроется в новой вкладке',
  namedBusinesses: 'Другие названные компании',
};
