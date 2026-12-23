// The words of the site dashboard and the question detail, in every interface
// language. Counts are written as "label: number" rather than as sentences with a
// plural noun, so no language needs its plural rules here.

import type { Language } from '../i18n';
import {
  formatPeriodDay,
  formatWindowRange,
  isoWeekStart,
  serviceMonthStart,
  weekNumber,
  type AnswerStatus,
  type Confirmation,
  type EngineAvailability,
  type EngineOrHeadline,
  type RunStatus,
  type SearchMode,
  type TrendDirection,
  type WeekRange,
} from './dashboard-api';

type PausedReason = 'user' | 'downgrade' | 'unpaid' | 'ended' | 'refunded';

export interface DashboardCopy {
  readonly windowTitle: string;
  readonly pageTitle: string;
  readonly lead: (host: string) => string;
  readonly backToSites: string;
  readonly questionsLink: string;
  readonly loading: string;
  readonly loadFailed: string;
  readonly loadRateLimited: string;
  readonly loadNotFound: string;
  readonly questionNotFound: string;
  readonly retry: string;
  readonly generatedAt: (moment: string, timeZone: string) => string;
  readonly engineNames: Readonly<Record<EngineOrHeadline, string>>;
  readonly searchModes: Readonly<Record<SearchMode, string>>;
  readonly weekLabel: (week: number, from: string) => string;
  readonly monthLabel: (from: string) => string;
  readonly rollingWindow: (range: string) => string;
  readonly singleObservation: (month: string) => string;
  readonly allEngines: string;
  readonly noPeriod: string;
  readonly emptyTitle: string;
  readonly emptyBody: string;
  readonly collecting: string;
  readonly pausedTitle: string;
  readonly pausedReasons: Readonly<Record<PausedReason, string>>;
  readonly noAccess: string;
  readonly pausedKeep: string;
  readonly subscriptionLink: string;
  readonly noPooledEngines: string;
  readonly budgetStopped: (asked: number, planned: number, period: string) => string;
  readonly deferred: string;
  readonly headlineTitle: string;
  readonly shareLabel: string;
  readonly answersLine: (mentioned: number, answered: number) => string;
  readonly noAnswersYet: string;
  readonly reliabilityTitle: string;
  readonly unconfirmed: (count: number) => string;
  readonly excludedIntro: string;
  readonly excludedFailed: (count: number) => string;
  readonly excludedRefused: (count: number) => string;
  readonly excludedSkipped: (count: number) => string;
  readonly zeroNextStep: string;
  readonly jumpToDirectories: string;
  readonly jumpMissing: (count: number) => string;
  readonly enginesTitle: string;
  readonly availability: Readonly<Record<Exclude<EngineAvailability, 'measured'>, string>>;
  readonly trendDirections: Readonly<Record<TrendDirection, string>>;
  readonly trendLine: (direction: string, deltaPp: string | null) => string;
  readonly trendStable: (deltaPp: string) => string;
  readonly position: (rank: string, topThree: string, answers: number) => string;
  readonly positionUnknown: string;
  readonly monthlyTitle: string;
  readonly monthlyLine: (share: string, mentioned: number, answered: number) => string;
  readonly monthlyNote: string;
  readonly trendTitle: string;
  readonly trendIntro: string;
  readonly chartLabel: string;
  readonly chartSummary: (weeks: number, gaps: number) => string;
  readonly yAxis: string;
  readonly gapLegend: string;
  readonly gapCell: string;
  readonly showTable: string;
  readonly tableWeek: string;
  readonly tableChange: string;
  readonly modelChangesTitle: string;
  readonly modelChangeLine: (engine: string, from: string, to: string, week: string) => string;
  readonly competitorsTitle: string;
  readonly ownShareLabel: string;
  readonly shareOfVoice: (brand: number, total: number) => string;
  readonly instead: string;
  readonly noCompetitors: string;
  readonly answersNaming: (count: number) => string;
  readonly trackedChip: string;
  readonly foundChip: string;
  readonly sourcesTitle: string;
  readonly sourcesIntro: string;
  readonly noSources: string;
  readonly citedLine: (citations: number, answers: number) => string;
  readonly ownSiteChip: string;
  readonly competitorChip: string;
  readonly directoriesTitle: string;
  readonly directoriesIntro: string;
  readonly noDirectories: string;
  readonly directoryFound: string;
  readonly directoryMissing: string;
  readonly directoryHowTo: string;
  readonly directoryEvidence: (name: string) => string;
  readonly usageTitle: string;
  readonly usageRows: {
    readonly sites: string;
    readonly questions: string;
    readonly weekly: string;
    readonly rotation: string;
    readonly claude: string;
    readonly competitors: string;
  };
  readonly usedOf: (used: number, limit: number) => string;
  readonly latestRun: (period: string, status: string, asked: number, planned: number) => string;
  readonly runsTitle: string;
  readonly runColumns: {
    readonly period: string;
    readonly status: string;
    readonly asked: string;
    readonly finished: string;
  };
  readonly runStatuses: Readonly<Record<RunStatus, string>>;
  readonly notFinished: string;
  readonly questionsTitle: string;
  readonly noQuestions: string;
  readonly priorityChip: string;
  readonly questionStatuses: { readonly paused: string; readonly disabled: string };
  readonly notAskedYet: string;
  readonly named: (position: number | null) => string;
  readonly notNamed: string;
  readonly noAnswer: string;
  readonly confirmations: Readonly<Record<Confirmation, string>>;
  readonly detailsLink: string;
  readonly detailsFor: (question: string) => string;
  readonly questionPageTitle: string;
  readonly backToResults: string;
  readonly questionLine: (language: string) => string;
  readonly noPeriods: string;
  readonly modelLabel: (model: string) => string;
  readonly resultLine: (summary: string) => string;
  readonly attempt: (number: number) => string;
  readonly attemptsNote: string;
  readonly askedAt: (moment: string, timeZone: string) => string;
  readonly answerStatuses: Readonly<Record<AnswerStatus, string>>;
  readonly textPurged: string;
  readonly noText: string;
  readonly answerText: string;
  readonly citationsTitle: string;
  readonly noCitations: string;
  readonly newTab: string;
  readonly namedBusinesses: string;
}

/** The change in percentage points the server needs before it calls a trend up or down. */
export const TREND_CHANGE_POINTS = 10;

/** A sentence's last word may already carry its full stop ("2027 р."); never write two. */
function withoutFinalStop(text: string): string {
  return text.endsWith('.') ? text.slice(0, -1) : text;
}

const en: DashboardCopy = {
  windowTitle: 'Monitoring',
  pageTitle: 'AI visibility',
  lead: (host) =>
    `Do AI assistants recommend ${host}? Who do they recommend instead, and where are you missing?`,
  backToSites: 'Back to sites',
  questionsLink: 'Manage questions',
  loading: 'Loading results',
  loadFailed: 'The results could not be loaded just now.',
  loadRateLimited: 'Too many requests. Wait a moment and try again.',
  loadNotFound: 'This site is not among your monitored sites.',
  questionNotFound: 'This question was not found. It may have been removed from this site.',
  retry: 'Try again',
  generatedAt: (moment, timeZone) => `Updated ${moment} (${timeZone})`,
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
  weekLabel: (week, from) => `Week ${week}, from ${from}`,
  monthLabel: (from) => `Month from ${from}`,
  rollingWindow: (range) => `${range}, rolling 4 weeks`,
  singleObservation: (month) => `single observation, month from ${month}`,
  allEngines: 'All assistants',
  noPeriod: 'no period yet',
  emptyTitle: 'No results yet',
  emptyBody:
    'The first check has not finished. First results appear after the first weekly check: this page then shows whether ChatGPT, Perplexity and Gemini recommend your site. A steady picture needs about four weekly checks.',
  collecting:
    'Still collecting: the four-week window is not full yet, so these figures can move a lot from week to week.',
  pausedTitle: 'Checks are not running for this site.',
  pausedReasons: {
    user: 'You paused it.',
    downgrade: 'Your plan change left no room for it.',
    unpaid: 'The last payment did not go through.',
    ended: 'The subscription has ended.',
    refunded: 'The subscription was refunded.',
  },
  noAccess: 'Your subscription gives no access right now.',
  pausedKeep: 'The results below are the last ones collected.',
  subscriptionLink: 'Open the subscription page',
  noPooledEngines: 'No assistant measured yet',
  budgetStopped: (asked, planned, period) =>
    `The latest check (${period}) stopped early: ${asked} of ${planned} questions were asked. The rest were skipped to stay within your plan's checking allowance, so this period covers fewer questions.`,
  deferred:
    'The latest check was postponed and will run later. The results below do not include it yet.',
  headlineTitle: 'Do AI assistants recommend you?',
  shareLabel: 'Answers that name your site',
  answersLine: (mentioned, answered) =>
    `Your site was named in ${mentioned} of ${answered} answers.`,
  noAnswersYet: 'No answers in this window yet.',
  reliabilityTitle: 'How reliable is this?',
  unconfirmed: (count) =>
    `${count} answers differ from last week and could not be asked a second time to confirm them. Each counts once, as first given.`,
  excludedIntro: 'These attempts are left out of the percentage:',
  excludedFailed: (count) => `${count} failed, so there is no answer to count.`,
  excludedRefused: (count) => `${count} were refused by the assistant.`,
  excludedSkipped: (count) =>
    `${count} were skipped to stay within your plan's checking allowance.`,
  zeroNextStep: 'Next step: see where to appear.',
  jumpToDirectories: 'Where to appear',
  jumpMissing: (count) => `Places that do not name you yet: ${count}.`,
  enginesTitle: 'By assistant',
  availability: {
    'no-data-yet': 'No data yet: this assistant has not answered in this window.',
    'not-in-plan': 'Not part of your plan.',
    'not-consented': 'Not checked: it needs your consent to AI processing.',
  },
  trendDirections: {
    up: 'Up',
    down: 'Down',
    stable: 'About the same',
    'not-enough-data': 'Not enough data yet to call a trend',
  },
  trendLine: (direction, deltaPp) =>
    deltaPp === null
      ? direction
      : `${direction}: ${deltaPp} percentage points against 4 weeks earlier`,
  trendStable: (deltaPp) =>
    `About the same (${deltaPp} points; we call a change at ${TREND_CHANGE_POINTS} points)`,
  position: (rank, topThree, answers) =>
    `Position in lists: median ${rank}; in the top 3 in ${topThree} of the ${answers} answers that name you.`,
  positionUnknown: 'Position in lists: not enough answers that name you yet.',
  monthlyTitle: 'Monthly check',
  monthlyLine: (share, mentioned, answered) =>
    `${share}: named in ${mentioned} of ${answered} answers.`,
  monthlyNote: 'One observation, not an average. It is not part of the headline figure.',
  trendTitle: 'Trend by week',
  trendIntro:
    'The share of answers that name you, averaged over the four weeks up to each week. The scale runs from 0% to 100%.',
  chartLabel: 'Share of answers that name you, by week',
  chartSummary: (weeks, gaps) =>
    `Line chart over ${weeks} weeks. ${gaps} weeks have no data. A table with the same figures follows.`,
  yAxis: 'Share',
  gapLegend: 'Hatched band: no finished check that week. That is missing data, not 0%.',
  gapCell: 'No data that week',
  showTable: 'Show the chart as a table',
  tableWeek: 'Week',
  tableChange: 'Model change',
  modelChangesTitle: 'Model changes',
  modelChangeLine: (engine, from, to, week) =>
    `${engine} switched from ${from} to ${to} in ${withoutFinalStop(week)}. Figures before and after may not be comparable.`,
  competitorsTitle: 'Who AI recommends instead',
  ownShareLabel: 'Your share of mentions',
  shareOfVoice: (brand, total) =>
    `Your brand was named ${brand} times out of ${total} mentions of businesses.`,
  instead: 'Named in the same answers',
  noCompetitors: 'No other business was named in these answers.',
  answersNaming: (count) => `Answers naming it: ${count}`,
  trackedChip: 'You track it',
  foundChip: 'Found in answers',
  sourcesTitle: 'Pages the assistants cite',
  sourcesIntro: 'The sites cited most often in answers to your questions.',
  noSources: 'No sources were cited yet.',
  citedLine: (citations, answers) => `Citations: ${citations}. Answers: ${answers}.`,
  ownSiteChip: 'Your site',
  competitorChip: 'Competitor',
  directoriesTitle: 'Where to appear',
  directoriesIntro:
    '"Found in answers" means an assistant cited a page there that names you. For the others, adding or completing your profile is the next step.',
  noDirectories: 'No directories to show yet.',
  directoryFound: 'Found in answers',
  directoryMissing: 'Not found in answers',
  directoryHowTo: 'Add or complete your business profile here.',
  directoryEvidence: (name) => `See the page cited on ${name}`,
  usageTitle: 'Usage and limits',
  usageRows: {
    sites: 'Sites',
    questions: 'Questions',
    weekly: 'Questions asked every week',
    rotation: 'Questions in the monthly rotation',
    claude: 'Questions on Claude',
    competitors: 'Tracked competitors',
  },
  usedOf: (used, limit) => `${used} of ${limit}`,
  latestRun: (period, status, asked, planned) =>
    `Latest check, ${period}: ${status}. ${asked} of ${planned} questions were asked.`,
  runsTitle: 'Recent checks',
  runColumns: {
    period: 'Period',
    status: 'Status',
    asked: 'Questions asked',
    finished: 'Finished',
  },
  runStatuses: {
    pending: 'Waiting',
    running: 'Running',
    completed: 'Completed',
    partial: 'Some answers missing',
    'budget-stopped': 'Stopped early (allowance)',
    deferred: 'Postponed',
    failed: 'Failed',
    skipped: 'Skipped',
  },
  notFinished: 'Not finished',
  questionsTitle: 'Questions and latest answers',
  noQuestions: 'No questions yet. Add some on the questions screen.',
  priorityChip: 'Priority',
  questionStatuses: { paused: 'Paused', disabled: 'Turned off' },
  notAskedYet: 'Not asked yet.',
  named: (position) => (position === null ? 'Named you' : `Named you, position ${position}`),
  notNamed: 'Did not name you',
  noAnswer: 'No answer',
  confirmations: {
    single: '',
    confirmed: 'confirmed by a re-check',
    reverted: 'changed back after a re-check',
    unconfirmed: 'not re-checked',
    'no-answer': '',
  },
  detailsLink: 'Answers and sources',
  detailsFor: (question) => `Answers and sources: ${question}`,
  questionPageTitle: 'Question',
  backToResults: 'Back to results',
  questionLine: (language) => `Asked in ${language}.`,
  noPeriods: 'This question has not been asked yet.',
  modelLabel: (model) => `Model: ${model}`,
  resultLine: (summary) => `Result: ${summary}`,
  attempt: (number) => `Attempt ${number}`,
  attemptsNote: 'Attempts after the first are retries or re-checks.',
  askedAt: (moment, timeZone) => `Asked ${moment} (${timeZone})`,
  answerStatuses: {
    ok: 'Answered',
    failed: 'Failed, no answer',
    refused: 'Refused',
    'budget-skipped': 'Skipped for budget',
  },
  textPurged: 'The text of this answer was deleted after 12 months. The result is kept.',
  noText: 'There is no text for this attempt.',
  answerText: 'Answer',
  citationsTitle: 'Sources cited',
  noCitations: 'No sources cited.',
  newTab: 'opens in a new tab',
  namedBusinesses: 'Other businesses named',
};

const uk: DashboardCopy = {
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
  noPooledEngines: 'Жодного асистента ще не виміряно',
  budgetStopped: (asked, planned, period) =>
    `Останню перевірку (${period}) зупинено раніше: поставлено ${asked} із ${planned} запитань. Решту пропущено, щоб вкластися в ліміт перевірок вашого тарифу, тому цей період охоплює менше запитань.`,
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
    `Лінійний графік за ${weeks} тижнів. Тижнів без даних: ${gaps}. Нижче таблиця з тими самими цифрами.`,
  yAxis: 'Частка',
  gapLegend:
    'Штрихована смуга: за цей тиждень немає завершеної перевірки. Це відсутність даних, а не 0%.',
  gapCell: 'За цей тиждень даних немає',
  showTable: 'Показати графік таблицею',
  tableWeek: 'Тиждень',
  tableChange: 'Зміна моделі',
  modelChangesTitle: 'Зміни моделей',
  modelChangeLine: (engine, from, to, week) =>
    `${engine} перейшов з ${from} на ${to}: ${withoutFinalStop(week)}. Цифри до і після зміни можуть бути непорівнянними.`,
  competitorsTitle: 'Кого ШІ рекомендує замість вас',
  ownShareLabel: 'Ваша частка згадок',
  shareOfVoice: (brand, total) => `Ваш бренд названо ${brand} разів із ${total} згадок компаній.`,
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
    '«Знайдено у відповідях» означає, що асистент послався на сторінку там, де названо вас. Для решти наступний крок: додати або доповнити свій профіль.',
  noDirectories: 'Каталогів для показу ще немає.',
  directoryFound: 'Знайдено у відповідях',
  directoryMissing: 'Не знайдено у відповідях',
  directoryHowTo: 'Додайте або доповніть тут профіль вашого бізнесу.',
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
  latestRun: (period, status, asked, planned) =>
    `Остання перевірка, ${period}: ${status}. Поставлено ${asked} із ${planned} запитань.`,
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

const ru: DashboardCopy = {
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
  noPooledEngines: 'Ни один ассистент пока не измерен',
  budgetStopped: (asked, planned, period) =>
    `Последняя проверка (${period}) остановлена раньше: задано ${asked} из ${planned} вопросов. Остальные пропущены, чтобы уложиться в лимит проверок вашего тарифа, поэтому этот период охватывает меньше вопросов.`,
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
    `Линейный график за ${weeks} недель. Недель без данных: ${gaps}. Ниже таблица с теми же цифрами.`,
  yAxis: 'Доля',
  gapLegend:
    'Штрихованная полоса: за эту неделю нет завершённой проверки. Это отсутствие данных, а не 0%.',
  gapCell: 'За эту неделю данных нет',
  showTable: 'Показать график таблицей',
  tableWeek: 'Неделя',
  tableChange: 'Смена модели',
  modelChangesTitle: 'Смены моделей',
  modelChangeLine: (engine, from, to, week) =>
    `${engine} перешёл с ${from} на ${to}: ${withoutFinalStop(week)}. Цифры до и после смены могут быть несопоставимы.`,
  competitorsTitle: 'Кого ИИ рекомендует вместо вас',
  ownShareLabel: 'Ваша доля упоминаний',
  shareOfVoice: (brand, total) => `Ваш бренд назван ${brand} раз из ${total} упоминаний компаний.`,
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
    '«Найдено в ответах» значит, что ассистент сослался на страницу там, где названы вы. Для остальных следующий шаг: добавить или дополнить свой профиль.',
  noDirectories: 'Каталогов для показа пока нет.',
  directoryFound: 'Найдено в ответах',
  directoryMissing: 'Не найдено в ответах',
  directoryHowTo: 'Добавьте или дополните здесь профиль вашего бизнеса.',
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
  latestRun: (period, status, asked, planned) =>
    `Последняя проверка, ${period}: ${status}. Задано ${asked} из ${planned} вопросов.`,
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

export const dashboardCopy: Readonly<Record<Language, DashboardCopy>> = { en, uk, ru };

/** The period a rolling window covers, as words: "28 Dec 2026 – 24 Jan 2027, rolling 4 weeks". */
export function windowText(
  copy: DashboardCopy,
  language: Language,
  range: WeekRange | null,
): string {
  const text = range === null ? null : formatWindowRange(range, language);
  return text === null ? copy.noPeriod : copy.rollingWindow(text);
}

/** One run's or answer's period: a week ("Week 3, from 18 Jan 2027") or a service month. */
export function periodText(copy: DashboardCopy, language: Language, periodKey: string): string {
  const weekStart = isoWeekStart(periodKey);
  const number = weekNumber(periodKey);
  if (weekStart !== null && number !== null) {
    return copy.weekLabel(number, formatPeriodDay(weekStart, language));
  }
  const monthStart = serviceMonthStart(periodKey);
  return monthStart === null ? periodKey : copy.monthLabel(formatPeriodDay(monthStart, language));
}

/** What one engine answered to one question: named (with its list position), not named, or no answer. */
export function resultText(
  copy: DashboardCopy,
  result: { readonly mentioned: boolean | null; readonly position: number | null },
): string {
  if (result.mentioned === null) return copy.noAnswer;
  return result.mentioned ? copy.named(result.position) : copy.notNamed;
}

/** The engines the headline pools. The server pools these two when they were checked for the account. */
const POOLED_ENGINES = ['chatgpt', 'perplexity'] as const;

/**
 * The copy with the headline's name taken from the engines the headline really
 * pools: an engine that is not in the plan or lacks consent is not named.
 */
export function withPooledHeadline(
  copy: DashboardCopy,
  engines: readonly {
    readonly engine: EngineOrHeadline;
    readonly availability: EngineAvailability;
  }[],
): DashboardCopy {
  const names = POOLED_ENGINES.filter((pooled) =>
    engines.some(
      (share) =>
        share.engine === pooled &&
        share.availability !== 'not-consented' &&
        share.availability !== 'not-in-plan',
    ),
  ).map((pooled) => copy.engineNames[pooled]);
  const headline = names.length === 0 ? copy.noPooledEngines : names.join(' + ');
  return { ...copy, engineNames: { ...copy.engineNames, headline } };
}
