// What the weekly digest says, as data. Pure: it reads a dashboard answer, the rolling tallies of
// the questions and the open alerts, and returns the sections the email prints. No clock, no
// database, no text in a language (the email file owns the words).
//
// The digest carries metrics, the customer's own question texts and links into the app. It never
// carries answer text, entity names or cited URLs (D-C13, D-C63); nothing in a dashboard answer
// that holds those (shareOfVoice, sources, positions) is read here. A directory the answers cited
// is such a host too, so those actions make one line with a count (D-C84).

import type { MonitoringEngine, SiteDashboardResponse } from '@fluxradar/contracts';

import { plainText, type AlertEmailItem } from '../../email/monitoring-alert-email.ts';
import { actionTitle, citedSitesTitle, type ActionSummary } from '../actions/top-actions.ts';
import { shiftWeek } from '../metrics/visibility-metrics.ts';
import { appUrl, SITES_PATH, sitePageUrl } from './notification-links.ts';

export type DigestLanguage = 'en' | 'uk' | 'ru';
export type TrendDirection = 'up' | 'down' | 'stable' | 'not-enough-data';

export const DIGEST_BEST_QUESTIONS = 3;
export const DIGEST_ACTIONS = 3;
/**
 * How many open items the digest reads: more than it prints, because the repeated directory
 * lines are counted before the first `DIGEST_ACTIONS` lines are taken.
 */
export const DIGEST_ACTIONS_READ = 500;
/** Question texts listed under "what changed", per direction and site. */
export const DIGEST_CHANGED_TEXTS = 5;
const QUESTION_TEXT_LIMIT = 160;
/** Above the longest rule title plus its page path, so a path is never cut off at the end. */
const ACTION_TITLE_LIMIT = 200;
/** Open alerts listed per site; the rest are counted. */
const DIGEST_ALERTS_PER_SITE = 6;
const HEADLINE_ENGINES: readonly MonitoringEngine[] = ['chatgpt', 'perplexity'];

export const ENGINE_NAMES: Readonly<Record<MonitoringEngine, string>> = {
  chatgpt: 'ChatGPT',
  perplexity: 'Perplexity',
  gemini: 'Gemini',
  claude: 'Claude',
};

/** How often each active question was mentioned in the 4 weeks that end at the digest week. */
export interface RollingQuestionTally {
  readonly questionId: string;
  readonly mentioned: number;
  readonly answered: number;
}

export interface DigestAlertSource extends AlertEmailItem {
  readonly openedAt: Date;
  /** The daily cap kept it out of email and Telegram; only the digest lists it. */
  readonly heldBack: boolean;
}

export interface DigestSiteSource {
  readonly dashboard: SiteDashboardResponse;
  readonly tallies: readonly RollingQuestionTally[];
  readonly alerts: readonly DigestAlertSource[];
}

export interface DigestSource {
  readonly language: DigestLanguage;
  readonly timeZone: string;
  /** The ISO week the digest reports, `2027-W01`. */
  readonly week: string;
  /** Monday 00:00 UTC of the week. */
  readonly weekStart: Date;
  /** Monday 00:00 UTC of the next week. */
  readonly weekEnd: Date;
  readonly frontendOrigin: string;
  readonly sites: readonly DigestSiteSource[];
  readonly actions: readonly ActionSummary[];
}

export interface DigestQuestionLine {
  /** The customer's own question text. */
  readonly text: string;
  readonly sharePercent: number;
  readonly mentioned: number;
  readonly answered: number;
}

export type DigestHeadline =
  | { readonly kind: 'not-enough-data' }
  | {
      readonly kind: 'measured';
      readonly sharePercent: number;
      /** Against the previous week's trend point; null when either is missing. */
      readonly deltaPp: number | null;
      readonly direction: TrendDirection;
      readonly answered: number;
      readonly engines: readonly string[];
      readonly fromWeek: string;
      readonly toWeek: string;
    };

export interface DigestSiteContent {
  readonly siteId: string;
  readonly domain: string;
  readonly siteUrl: string;
  readonly headline: DigestHeadline;
  readonly best: readonly DigestQuestionLine[];
  readonly gained: { readonly count: number; readonly texts: readonly string[] };
  readonly lost: { readonly count: number; readonly texts: readonly string[] };
  readonly noMentionCount: number;
  readonly alerts: readonly DigestAlertSource[];
  readonly alertsNotListed: number;
}

export interface DigestActionContent {
  readonly title: string;
  readonly url: string | null;
  readonly severity: 'critical' | 'warning' | 'info';
  readonly isNewOrChanged: boolean;
  /** For a repeat: the day it has been open since. */
  readonly openSince: Date | null;
}

export interface DigestContent {
  readonly week: string;
  readonly weekStart: Date;
  /** The last day of the week (Sunday), not the Monday after it. */
  readonly weekLastDay: Date;
  readonly sites: readonly DigestSiteContent[];
  readonly actions: readonly DigestActionContent[];
}

function toPercent(share: number): number {
  return Math.round(share * 100);
}

function measuredHeadlineEngines(dashboard: SiteDashboardResponse): readonly MonitoringEngine[] {
  return HEADLINE_ENGINES.filter((engine) =>
    dashboard.engines.some((view) => view.engine === engine && view.availability === 'measured'),
  );
}

function headlineOf(source: DigestSiteSource, week: string): DigestHeadline {
  const { dashboard } = source;
  const view = dashboard.headline;
  if (view.availability !== 'measured' || view.share === null || view.window === null) {
    return { kind: 'not-enough-data' };
  }
  const trend = dashboard.trend.find((entry) => entry.engine === 'headline');
  const pointOf = (key: string) => trend?.points.find((point) => point.periodKey === key);
  const current = pointOf(week)?.share ?? null;
  const previous = pointOf(shiftWeek(week, -1))?.share ?? null;
  return {
    kind: 'measured',
    sharePercent: toPercent(view.share),
    deltaPp:
      current === null || previous === null ? null : toPercent(current) - toPercent(previous),
    direction: trend?.direction ?? 'not-enough-data',
    answered: view.answered,
    engines: measuredHeadlineEngines(dashboard).map((engine) => ENGINE_NAMES[engine]),
    fromWeek: view.window.fromWeek,
    toWeek: view.window.toWeek,
  };
}

/** Questions whose headline-engine result flipped this week and was settled by a majority. */
function weeklyChanges(
  dashboard: SiteDashboardResponse,
  week: string,
): { gained: string[]; lost: string[] } {
  const engines = measuredHeadlineEngines(dashboard);
  const gained: string[] = [];
  const lost: string[] = [];
  for (const question of dashboard.questions) {
    if (question.status !== 'active') continue;
    const flips = question.latest.filter(
      (cell) =>
        cell.cadence === 'weekly' &&
        cell.periodKey === week &&
        engines.includes(cell.engine) &&
        cell.confirmation === 'confirmed' &&
        cell.mentioned !== null,
    );
    const hasGain = flips.some((cell) => cell.mentioned === true);
    const hasLoss = flips.some((cell) => cell.mentioned === false);
    // A question that gained on one engine and lost on another is not a change either way.
    if (hasGain && !hasLoss) gained.push(plainText(question.text, QUESTION_TEXT_LIMIT));
    if (hasLoss && !hasGain) lost.push(plainText(question.text, QUESTION_TEXT_LIMIT));
  }
  return { gained, lost };
}

/**
 * The best questions by mention share over the rolling window, ties by the question's priority
 * rank (the dashboard lists questions in that order). A question nobody mentioned is not "best".
 */
function bestQuestions(source: DigestSiteSource): DigestQuestionLine[] {
  const tallyOf = new Map(source.tallies.map((tally) => [tally.questionId, tally]));
  return source.dashboard.questions
    .flatMap((question, rank) => {
      const tally = tallyOf.get(question.questionId);
      if (question.status !== 'active' || tally === undefined) return [];
      if (tally.answered === 0 || tally.mentioned === 0) return [];
      return [{ question, tally, rank }];
    })
    .sort(
      (a, b) =>
        b.tally.mentioned / b.tally.answered - a.tally.mentioned / a.tally.answered ||
        a.rank - b.rank,
    )
    .slice(0, DIGEST_BEST_QUESTIONS)
    .map(({ question, tally }) => ({
      text: plainText(question.text, QUESTION_TEXT_LIMIT),
      sharePercent: toPercent(tally.mentioned / tally.answered),
      mentioned: tally.mentioned,
      answered: tally.answered,
    }));
}

function noMentionCount(source: DigestSiteSource): number {
  const active = new Set(
    source.dashboard.questions
      .filter((question) => question.status === 'active')
      .map((question) => question.questionId),
  );
  return source.tallies.filter(
    (tally) => active.has(tally.questionId) && tally.answered > 0 && tally.mentioned === 0,
  ).length;
}

function siteContent(source: DigestSiteSource, input: DigestSource): DigestSiteContent {
  const { dashboard } = source;
  const changes = weeklyChanges(dashboard, input.week);
  const newestFirst = [...source.alerts].sort(
    (a, b) => b.openedAt.getTime() - a.openedAt.getTime(),
  );
  return {
    siteId: dashboard.site.id,
    domain: plainText(dashboard.site.domain, 100),
    siteUrl: sitePageUrl(input.frontendOrigin, dashboard.site.id),
    headline: headlineOf(source, input.week),
    best: bestQuestions(source),
    gained: { count: changes.gained.length, texts: changes.gained.slice(0, DIGEST_CHANGED_TEXTS) },
    lost: { count: changes.lost.length, texts: changes.lost.slice(0, DIGEST_CHANGED_TEXTS) },
    noMentionCount: noMentionCount(source),
    alerts: newestFirst.slice(0, DIGEST_ALERTS_PER_SITE),
    alertsNotListed: Math.max(0, newestFirst.length - DIGEST_ALERTS_PER_SITE),
  };
}

/** Every directory that is not one of our own catalogue: only those have a name we may print. */
function isCitedSite(action: ActionSummary): boolean {
  return action.kind === 'appear-in-directory' && action.params.origin !== 'catalog';
}

function actionLine(
  input: DigestSource,
  action: ActionSummary,
  title: string,
  appPath: string,
): DigestActionContent {
  return {
    title: plainText(title, ACTION_TITLE_LIMIT),
    url: appUrl(input.frontendOrigin, appPath),
    severity: action.severity,
    isNewOrChanged: action.isNewOrChanged,
    openSince:
      action.isNewOrChanged || action.openSince === null ? null : new Date(action.openSince),
  };
}

/**
 * The directories found in the answers as one line: new when any of them is, open since the
 * oldest otherwise, linked to their site or to the site list when they are of several.
 * `group` is not empty and has the new ones first.
 */
function citedSitesLine(
  input: DigestSource,
  first: ActionSummary,
  group: readonly ActionSummary[],
): DigestActionContent {
  const hosts = new Set(group.map((action) => action.params.domain ?? action.id));
  const [oldest = null] = group.flatMap((action) => action.openSince ?? []).sort();
  return actionLine(
    input,
    { ...first, openSince: oldest },
    citedSitesTitle(input.language, hosts.size),
    group.every((action) => action.appPath === first.appPath) ? first.appPath : SITES_PATH,
  );
}

/** New or changed items first, then the order they came in (the ranking is the actions package's). */
function actionContent(input: DigestSource): DigestActionContent[] {
  const ranked = input.actions
    .map((action, index) => ({ action, index }))
    .sort(
      (a, b) =>
        Number(b.action.isNewOrChanged) - Number(a.action.isNewOrChanged) || a.index - b.index,
    )
    .map(({ action }) => action);
  const citedSites = ranked.filter(isCitedSite);
  return ranked
    .filter((action) => !isCitedSite(action) || action === citedSites[0])
    .slice(0, DIGEST_ACTIONS)
    .map((action) =>
      isCitedSite(action)
        ? citedSitesLine(input, action, citedSites)
        : actionLine(input, action, actionTitle(action, input.language), action.appPath),
    );
}

export function buildDigestContent(input: DigestSource): DigestContent {
  return {
    week: input.week,
    weekStart: input.weekStart,
    weekLastDay: new Date(input.weekEnd.getTime() - 24 * 60 * 60 * 1000),
    sites: input.sites.map((site) => siteContent(site, input)),
    actions: actionContent(input),
  };
}
