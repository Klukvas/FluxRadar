// The words of the site dashboard and the question detail, in every interface
// language. Most counts are written as "label: number"; a sentence that counts a
// noun uses the shared plural helper, so Ukrainian and Russian get their forms.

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
  type RunSummaryView,
  type SearchMode,
  type TrendDirection,
  type WeekRange,
} from './dashboard-api';
import { TREND_CHANGE_POINTS, ru, uk, withoutFinalStop } from './dashboard-copy-translations';
import { counted, endSentence } from './subscription-plural';

export { TREND_CHANGE_POINTS };

type PausedReason = 'user' | 'downgrade' | 'unpaid' | 'ended' | 'refunded';

export interface DashboardCopy {
  readonly windowTitle: string;
  readonly pageTitle: string;
  readonly lead: (host: string) => string;
  readonly backToSites: string;
  readonly questionsLink: string;
  readonly reportsLink: string;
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
  readonly resumeLink: string;
  readonly noPooledEngines: string;
  readonly budgetStopped: (asked: number, planned: number, period: string) => string;
  readonly boundViolationStopped: (asked: number, planned: number, period: string) => string;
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
  readonly noModelChange: string;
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
  readonly directoryLinked: string;
  readonly directoryLinkedNote: string;
  readonly directorySiteLink: (name: string) => string;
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
  readonly latestRun: (period: string, status: string, progress: string) => string;
  readonly questionsAsked: (asked: number, planned: number) => string;
  readonly questionsSoFar: (asked: number, planned: number) => string;
  /** A check that is open and has no plan yet: nothing to count. */
  readonly notStarted: string;
  readonly runsTitle: string;
  readonly runColumns: {
    readonly period: string;
    readonly status: string;
    readonly asked: string;
    readonly finished: string;
  };
  readonly runStatuses: Readonly<Record<RunStatus, string>>;
  readonly runStoppedByCost: string;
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

/** "5 questions were asked", but "1 question was asked". */
function wereAskedEn(planned: number): string {
  return planned === 1 ? '1 question was asked' : `${planned} questions were asked`;
}

const en: DashboardCopy = {
  windowTitle: 'Monitoring',
  pageTitle: 'AI visibility',
  lead: (host) =>
    `Do AI assistants recommend ${host}? Who do they recommend instead, and where are you missing?`,
  backToSites: 'Back to sites',
  questionsLink: 'Manage questions',
  reportsLink: 'Monthly reports',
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
  resumeLink: 'Resume it from the list of sites.',
  noPooledEngines: 'No assistant measured yet',
  budgetStopped: (asked, planned, period) =>
    `The latest check (${period}) stopped early: ${asked} of ${wereAskedEn(planned)}. The rest were skipped to stay within your plan's checking allowance, so this period covers fewer questions.`,
  boundViolationStopped: (asked, planned, period) =>
    `The latest check (${period}) was paused early: a provider's answer cost more than expected, so checks were paused to protect the budget. ${asked} of ${wereAskedEn(planned)}, so this period covers fewer questions.`,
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
  zeroNextStep: 'Next step: see what to fix.',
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
    `Line chart over ${counted('en', weeks, ['week', 'weeks', 'weeks'])}. ${counted('en', gaps, ['week has', 'weeks have', 'weeks have'])} no data. A table with the same figures follows.`,
  yAxis: 'Share',
  gapLegend: 'Hatched band: no finished check that week. That is missing data, not 0%.',
  gapCell: 'No data that week',
  noModelChange: 'No model change',
  showTable: 'Show the chart as a table',
  tableWeek: 'Week',
  tableChange: 'Model change',
  modelChangesTitle: 'Model changes',
  modelChangeLine: (engine, from, to, week) =>
    `${engine} switched from ${from} to ${to} in ${withoutFinalStop(week)}. Figures before and after may not be comparable.`,
  competitorsTitle: 'Who AI recommends instead',
  ownShareLabel: 'Your share of mentions',
  shareOfVoice: (brand, total) =>
    `Your brand was named ${counted('en', brand, ['time', 'times', 'times'])} out of ${counted('en', total, ['mention', 'mentions', 'mentions'])} of businesses.`,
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
    '"Found in answers" means an assistant cited a page there with your business name or domain in its address or title (for Google Business Profile and Bing Places, only a business profile or place page counts).',
  noDirectories: 'No directories to show yet.',
  directoryFound: 'Found in answers',
  directoryMissing: 'Not found in answers',
  directoryLinked: 'Linked from your site',
  directoryLinkedNote: 'Not seen in answers yet.',
  directorySiteLink: (name) => `See the page your site links to on ${name}`,
  directoryHowTo:
    'Open the link of a place below that does not name you yet, and add or complete your business profile there.',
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
  latestRun: (period, status, progress) => `Latest check, ${period}: ${status}. ${progress}`,
  questionsAsked: (asked, planned) => `${asked} of ${wereAskedEn(planned)}.`,
  questionsSoFar: (asked, planned) =>
    `In progress: ${asked} of ${planned} ${planned === 1 ? 'question' : 'questions'} so far.`,
  notStarted: 'Not started yet',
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
  runStoppedByCost: 'Paused early (cost protection)',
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

function isOpen(run: RunSummaryView): boolean {
  return run.status === 'pending' || run.status === 'running' || run.status === 'deferred';
}

/** An open check whose plan is not written yet has no count to show: "0 of 0" would say nothing true. */
function isNotStarted(run: RunSummaryView): boolean {
  return isOpen(run) && run.plannedQuestions === 0;
}

/** "N of M" for the table of checks, or that the check has not started. */
export function runAskedText(copy: DashboardCopy, run: RunSummaryView): string {
  return isNotStarted(run)
    ? copy.notStarted
    : copy.usedOf(run.askedQuestions, run.plannedQuestions);
}

/** "N of M questions were asked", or, while the check is still going or postponed, how far it got. */
export function runProgressText(copy: DashboardCopy, run: RunSummaryView): string {
  if (isNotStarted(run)) return endSentence(copy.notStarted);
  return isOpen(run)
    ? copy.questionsSoFar(run.askedQuestions, run.plannedQuestions)
    : copy.questionsAsked(run.askedQuestions, run.plannedQuestions);
}

/** The status word of a run; a check paused by the cost bound is not blamed on the plan. */
export function runStatusText(copy: DashboardCopy, run: RunSummaryView): string {
  return run.status === 'budget-stopped' && run.stopReason === 'bound-violation'
    ? copy.runStoppedByCost
    : copy.runStatuses[run.status];
}

/** Why a stopped check stopped: the plan's allowance (also when the server names no reason) or the cost bound. */
export function budgetStopText(
  copy: DashboardCopy,
  language: Language,
  run: RunSummaryView,
): string {
  const period = periodText(copy, language, run.periodKey);
  return run.stopReason === 'bound-violation'
    ? copy.boundViolationStopped(run.askedQuestions, run.plannedQuestions, period)
    : copy.budgetStopped(run.askedQuestions, run.plannedQuestions, period);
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
