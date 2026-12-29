// Which actions a site's facts call for, and in which order. Pure: the loaded facts
// (`ActionSources`) in, candidates out. It never reads the database or the clock.
//
// Nothing a candidate carries is answer text, an engine-written excerpt or a competitor's name:
// params hold ids, keys, counts, the customer's own question text and rule ids.

import type { ActionKind, LocalDirectoryView } from '@fluxradar/contracts';

import { foldName } from '../metrics/visibility-metrics.ts';
import {
  HEALTH_KIND_SEVERITY,
  type HealthFindingDetail,
  type HealthFindingKind,
  type HealthSeverity,
} from '../health/finding-kinds.ts';
import { pageOutsideKeySet, type HealthRunView, type HealthSummary } from '../health/summary.ts';
import type { ActionParamMap } from './history.ts';

export type ActionSourceType = 'health' | 'grant-scan' | 'answers' | 'questions';

/** An open health finding, with when a check last saw it. */
export interface SourceFinding {
  readonly fingerprint: string;
  readonly kind: HealthFindingKind;
  readonly severity: HealthSeverity;
  readonly detail: HealthFindingDetail;
  readonly firstSeenAt: Date;
  /** The finishedAt of the newest run that still had it. */
  readonly lastSeenAt: Date;
  readonly lastRunId: string;
}

export interface SourceDirectory {
  readonly key: string;
  readonly name: string;
  readonly domain: string;
  readonly origin: LocalDirectoryView['origin'];
  readonly presence: LocalDirectoryView['presence'];
  /**
   * Answers of the rolling window that cite it (the most any one of its hosts had, never a sum);
   * null when that cannot be told.
   */
  readonly citations: number | null;
}

export interface SourceQuestion {
  readonly id: string;
  readonly text: string;
}

/** Interface B: the facts of the newest finished, non-void grant scan. */
export interface GrantScanIssues {
  readonly scanId: string;
  readonly periodKey: string;
  readonly finishedAt: Date;
  readonly partial: boolean;
  readonly issues: readonly {
    readonly fingerprint: string;
    readonly ruleId: string;
    readonly module: string;
    readonly severityRank: number;
    readonly targetUrl: string;
  }[];
  /** The FULL issue list, for resolution: dropping out of the top 10 resolves nothing. */
  readonly allFingerprints: ReadonlySet<string>;
}

export interface ActionSources {
  readonly findings: readonly SourceFinding[];
  /** The newest finished run whose pages were read; null when there is none. */
  readonly readableRun: HealthRunView | null;
  /** When a readable run reported that the key-page set changed. */
  readonly keyPageChanges: readonly Date[];
  readonly grantScan: GrantScanIssues | null;
  /** A finished weekly run with answers is in the rolling window: "not seen in answers" needs one. */
  readonly hasAnswers: boolean;
  readonly directories: readonly SourceDirectory[];
  /** Active priority questions, best first. */
  readonly questions: readonly SourceQuestion[];
  /** The finishedAt of the newest finished weekly run: the date answer-based evidence carries. */
  readonly answersRunAt?: Date | null;
  /** Per question: answers counted and answers that named the brand, over the rolling window. */
  readonly questionWindow: ReadonlyMap<
    string,
    { readonly answered: number; readonly mentioned: number }
  >;
}

export interface ActionCandidate {
  readonly kind: ActionKind;
  readonly sourceRef: string;
  readonly severity: HealthSeverity;
  readonly titleKey: string;
  readonly params: ActionParamMap;
  /** Citations for a directory; 0 elsewhere. Ranks within a kind. */
  readonly evidenceCount: number;
  readonly sourceType: ActionSourceType;
  /** The check that last saw the source: what a done or resolved item is compared with to reopen. */
  readonly lastSeenAt: Date;
  /** The health run or grant scan that showed it. */
  readonly evidenceRunId: string | null;
  /**
   * When the evidence first showed the source: a new item is dated by this, never by the refresh
   * that happened to notice it (N2).
   */
  readonly firstSeenAt: Date;
  /**
   * True for a source that suggests nothing new but keeps an item that is already open up to date
   * (a directory the site now links to, whose answers count still moves). It is never selected for
   * a new item and never reopens a closed one.
   */
  readonly isRefreshOnly?: boolean;
}

export const MAX_QUESTION_ACTIONS_PER_SITE = 5;
export const MAX_CATALOG_DIRECTORY_ACTIONS_PER_SITE = 3;
export const MAX_QUESTION_TEXT = 200;

// ---------------------------------------------------------------------------
// Ranking (P4)
// ---------------------------------------------------------------------------

export interface Rankable {
  readonly kind: ActionKind;
  readonly severity: HealthSeverity;
  readonly evidenceCount: number;
  /** When the item first appeared: older first within equal evidence. */
  readonly since: Date;
  readonly sourceRef: string;
  /** Position of the question in the customer's priority order; ranks before the age. */
  readonly priority?: number;
  /** A certificate about to expire: ranks with the critical fixes. */
  readonly urgent?: boolean;
}

/** A certificate with this many days left or fewer is as urgent as a broken one (N7). */
export const CERTIFICATE_URGENT_DAYS = 7;

/** The rank keys a stored item's params carry. */
export function rankKeysOf(
  kind: ActionKind,
  params: ActionParamMap,
): { evidenceCount: number; priority: number; urgent: boolean } {
  const daysLeft = Number(params.daysLeft);
  return {
    evidenceCount: Number(params.citations ?? 0),
    priority: Number(params.priority ?? 0),
    urgent:
      kind === 'fix-health' &&
      params.findingKind === 'certificate-expiring' &&
      Number.isFinite(daysLeft) &&
      daysLeft <= CERTIFICATE_URGENT_DAYS,
  };
}

export const RANK_GROUPS = {
  criticalHealth: 0,
  citedDirectory: 1,
  pageForQuestion: 2,
  otherHealth: 3,
  scanIssue: 4,
  catalogDirectory: 5,
  llmsTxt: 6,
} as const;

/**
 * The pinned order of kinds: critical health fixes, directories cited without the brand, a page for
 * a question, scan issues, catalog-only directories, llms.txt. A health finding below critical has
 * no slot in the pinned list; it sits just before scan issues.
 */
export function rankGroupOf(
  item: Pick<Rankable, 'kind' | 'severity' | 'evidenceCount' | 'urgent'>,
): number {
  switch (item.kind) {
    case 'fix-health':
      return item.severity === 'critical' || item.urgent === true
        ? RANK_GROUPS.criticalHealth
        : RANK_GROUPS.otherHealth;
    case 'appear-in-directory':
      return item.evidenceCount > 0 ? RANK_GROUPS.citedDirectory : RANK_GROUPS.catalogDirectory;
    case 'page-for-question':
      return RANK_GROUPS.pageForQuestion;
    case 'fix-scan-issue':
      return RANK_GROUPS.scanIssue;
    case 'add-llms-txt':
      return RANK_GROUPS.llmsTxt;
  }
}

const SEVERITY_ORDER: Readonly<Record<HealthSeverity, number>> = {
  critical: 0,
  warning: 1,
  info: 2,
};

/**
 * Within a kind: severity, then evidence count, then the question's priority (0 for every other
 * kind), then age (older first), then the ref for a stable order. The priority comes before the age
 * so that the 5 questions kept of many are the customer's top ones, not the 5 oldest.
 */
export function compareRankable(a: Rankable, b: Rankable): number {
  return (
    rankGroupOf(a) - rankGroupOf(b) ||
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
    b.evidenceCount - a.evidenceCount ||
    (a.priority ?? 0) - (b.priority ?? 0) ||
    a.since.getTime() - b.since.getTime() ||
    a.sourceRef.localeCompare(b.sourceRef)
  );
}

/** Caps that hold for what is shown, not only for what is created. */
export function capRanked<T extends Pick<Rankable, 'kind' | 'evidenceCount'>>(
  ranked: readonly T[],
): T[] {
  let questionItems = 0;
  let catalogOnly = 0;
  return ranked.filter((item) => {
    if (item.kind === 'page-for-question') return ++questionItems <= MAX_QUESTION_ACTIONS_PER_SITE;
    if (item.kind === 'appear-in-directory' && item.evidenceCount === 0) {
      return ++catalogOnly <= MAX_CATALOG_DIRECTORY_ACTIONS_PER_SITE;
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// Candidates by kind
// ---------------------------------------------------------------------------

const PAGE_FINDING_KINDS: ReadonlySet<string> = new Set(['page-rule', 'structured-data-missing']);

/**
 * A page-level finding whose page is outside the key-page set the latest readable run settled on is
 * retired instead of kept open for ever, for as long as the set leaves the page out: that holds
 * however many weeks pass and survives the retention purge of the run that opened it.
 *
 * A page the run did read is retired only when it answers 404/410. A page the run did not read is
 * retired only when the set changed since the finding was last seen, within the recent runs read:
 * that is a page that came back into the set and is read from next week on, whose return must not
 * reopen the item; and it is the whole rule for a summary written before the run kept a set of its
 * own. A page in the set that is merely not fetched this week stays open (P2): absence proves
 * nothing.
 */
export function pageLeftKeySet(finding: SourceFinding, sources: ActionSources): boolean {
  const { detail } = finding;
  if (!PAGE_FINDING_KINDS.has(detail.kind) || !('url' in detail)) return false;
  const summary = sources.readableRun?.summary ?? null;
  if (summary === null) return false;
  if (pageOutsideKeySet(summary, detail.url) === true) return true;
  const page = summary.pages.find((candidate) => candidate.url === detail.url);
  if (page !== undefined) return page.status === 404 || page.status === 410;
  return sources.keyPageChanges.some(
    (changedAt) => changedAt.getTime() > finding.lastSeenAt.getTime(),
  );
}

/** Fingerprints of the findings that are retired rather than open: their actions retire silently. */
export function retiredFingerprints(sources: ActionSources): ReadonlySet<string> {
  return new Set(
    sources.findings
      .filter((finding) => pageLeftKeySet(finding, sources))
      .map((finding) => finding.fingerprint),
  );
}

function healthParams(finding: SourceFinding): ActionParamMap {
  const { detail } = finding;
  switch (detail.kind) {
    case 'page-rule':
      return { findingKind: detail.kind, ruleId: detail.ruleId, url: detail.url };
    case 'structured-data-missing':
      return { findingKind: detail.kind, url: detail.url };
    case 'robots-blocks-ai':
      return { findingKind: detail.kind, agents: detail.agents.join(', ') };
    case 'certificate-expiring':
      return { findingKind: detail.kind, daysLeft: detail.daysLeft };
    default:
      return { findingKind: detail.kind };
  }
}

function healthCandidates(sources: ActionSources): ActionCandidate[] {
  return sources.findings.flatMap((finding): ActionCandidate[] => {
    const base = {
      sourceType: 'health' as const,
      lastSeenAt: finding.lastSeenAt,
      firstSeenAt: finding.firstSeenAt,
      evidenceRunId: finding.lastRunId,
      evidenceCount: 0,
    };
    if (finding.kind === 'llms-txt-missing') {
      return [
        {
          ...base,
          kind: 'add-llms-txt',
          sourceRef: 'llms-txt',
          severity: 'info',
          titleKey: 'add-llms-txt',
          params: { fingerprint: finding.fingerprint },
        },
      ];
    }
    if (HEALTH_KIND_SEVERITY[finding.kind] === 'info') return [];
    if (pageLeftKeySet(finding, sources)) return [];
    return [
      {
        ...base,
        kind: 'fix-health',
        sourceRef: finding.fingerprint,
        severity: finding.severity,
        titleKey: `fix-health.${finding.kind}`,
        params: healthParams(finding),
      },
    ];
  });
}

function scanSeverity(severityRank: number): HealthSeverity {
  if (severityRank <= 1) return 'critical';
  return severityRank === 2 ? 'warning' : 'info';
}

/** The severity of a stored item, from what it was created with: nothing extra is stored. */
export function severityOfItem(kind: ActionKind, params: ActionParamMap): HealthSeverity {
  switch (kind) {
    case 'fix-health':
      return HEALTH_KIND_SEVERITY[params.findingKind as HealthFindingKind] ?? 'warning';
    case 'add-llms-txt':
      return 'info';
    case 'fix-scan-issue':
      return scanSeverity(Number(params.severityRank ?? 2));
    case 'appear-in-directory':
    case 'page-for-question':
      return 'warning';
  }
}

function scanCandidates(scan: GrantScanIssues | null): ActionCandidate[] {
  if (scan === null) return [];
  return scan.issues.map((issue) => ({
    kind: 'fix-scan-issue',
    sourceRef: issue.fingerprint,
    severity: scanSeverity(issue.severityRank),
    titleKey: 'fix-scan-issue',
    params: {
      scanId: scan.scanId,
      // A later scan period is what resolves the item (N8); the scan id alone cannot order scans.
      periodKey: scan.periodKey,
      fingerprint: issue.fingerprint,
      ruleId: issue.ruleId,
      module: issue.module,
      targetUrl: issue.targetUrl,
      severityRank: issue.severityRank,
    },
    evidenceCount: 0,
    sourceType: 'grant-scan',
    lastSeenAt: scan.finishedAt,
    firstSeenAt: scan.finishedAt,
    evidenceRunId: scan.scanId,
  }));
}

function directoryCandidates(sources: ActionSources, seenAt: Date): ActionCandidate[] {
  if (!sources.hasAnswers) return [];
  const evidenceAt = sources.answersRunAt ?? seenAt;
  return sources.directories.flatMap((directory): ActionCandidate[] => {
    // Found in answers: nothing to suggest, and the item resolves. Citations that could not be
    // counted (cut off the shown list) are no evidence either way.
    if (directory.presence === 'found-in-answers' || directory.citations === null) return [];
    // Linked from the site: nothing new to suggest, but an item that is already open keeps its
    // params (the citations) current instead of sticking open with a frozen count.
    const isRefreshOnly = directory.presence === 'linked-from-site';
    return [
      {
        kind: 'appear-in-directory',
        sourceRef: directory.key,
        severity: 'warning',
        titleKey: 'appear-in-directory',
        params: {
          directoryKey: directory.key,
          directoryName: directory.name,
          domain: directory.domain,
          origin: directory.origin,
          citations: directory.citations,
        },
        evidenceCount: directory.citations,
        sourceType: 'answers',
        lastSeenAt: evidenceAt,
        firstSeenAt: evidenceAt,
        evidenceRunId: null,
        ...(isRefreshOnly ? { isRefreshOnly } : {}),
      },
    ];
  });
}

/** What the page-for-question gate says about one question. */
export type QuestionGate = 'candidate' | 'mentioned' | 'page-exists' | 'no-data';

/**
 * The gate (P4): a finished readable health run with pages exists; the brand was not mentioned for
 * this question in the rolling window (and it was answered at least once); no key page or sitemap
 * path covers the question's words.
 */
export function questionGate(question: SourceQuestion, sources: ActionSources): QuestionGate {
  const counts = sources.questionWindow.get(question.id);
  const summary = sources.readableRun?.summary ?? null;
  if (summary === null || summary.pages.length === 0) return 'no-data';
  if (counts === undefined || counts.answered === 0) return 'no-data';
  if (counts.mentioned > 0) return 'mentioned';
  const coverage = questionCoverage(question.text, summary);
  if (coverage === 'too-short') return 'no-data';
  return coverage === 'covered' ? 'page-exists' : 'candidate';
}

function questionCandidates(sources: ActionSources, seenAt: Date): ActionCandidate[] {
  const evidenceTimes = [sources.answersRunAt, sources.readableRun?.finishedAt].flatMap((at) =>
    at == null ? [] : [at.getTime()],
  );
  // Both an answer window and a page read are needed, so the item is as old as the later of them.
  const evidenceAt = evidenceTimes.length === 0 ? seenAt : new Date(Math.max(...evidenceTimes));
  return sources.questions.flatMap((question, index): ActionCandidate[] =>
    questionGate(question, sources) === 'candidate'
      ? [
          {
            kind: 'page-for-question',
            sourceRef: question.id,
            severity: 'warning',
            titleKey: 'page-for-question',
            params: {
              questionId: question.id,
              question: question.text.slice(0, MAX_QUESTION_TEXT),
              priority: index,
            },
            evidenceCount: 0,
            sourceType: 'questions',
            lastSeenAt: evidenceAt,
            firstSeenAt: evidenceAt,
            evidenceRunId: sources.readableRun?.id ?? null,
          },
        ]
      : [],
  );
}

/**
 * Every action the facts call for, best first, before the per-site caps: an item that already
 * exists stays while its source is here, even if the cap leaves it out of `selected`.
 */
export function deriveCandidates(
  sources: ActionSources,
  seenAt: Date,
): {
  readonly eligible: readonly ActionCandidate[];
  readonly selected: readonly ActionCandidate[];
} {
  const all = [
    ...healthCandidates(sources),
    ...scanCandidates(sources.grantScan),
    ...directoryCandidates(sources, seenAt),
    ...questionCandidates(sources, seenAt),
  ];
  const rankable = (candidate: ActionCandidate): Rankable => ({
    ...candidate,
    ...rankKeysOf(candidate.kind, candidate.params),
    evidenceCount: candidate.evidenceCount,
    since: candidate.firstSeenAt,
  });
  const ranked = [...all].sort((a, b) => compareRankable(rankable(a), rankable(b)));
  // A refresh-only source never makes a new item, so it takes no place under the caps either.
  return {
    eligible: ranked,
    selected: capRanked(ranked.filter((entry) => entry.isRefreshOnly !== true)),
  };
}

// ---------------------------------------------------------------------------
// Does a page already answer the question? (P4)
// ---------------------------------------------------------------------------
//
// Words are folded, stop words removed, and a question needs at least two content words to be
// judged at all. A page (title and h1) or a sitemap path covers the question when at least half of
// its content words, and never fewer than two, match words of that one source. Words match by
// stem: equal, or one starts like the other for all but its last two letters. Both sides are
// first reduced to a loose Latin skeleton, so a Ukrainian or Russian question meets a
// transliterated slug (`implantatsiya-zubiv`) and an inflected title ("імплантації") alike.

export type QuestionCoverage = 'covered' | 'uncovered' | 'too-short';

const STOP_WORDS: ReadonlySet<string> = new Set(
  [
    // en
    'the an of in on for to and or how what which who whom where when why is are do does can my me we our you your best top good with from at by about near vs much many',
    // uk
    'що як який яка яке які де коли чому для із від про при між цей ця це ці мені мій мої наш ваш найкращий кращий хороший скільки чи або та але',
    // ru
    'что как какой какая какое какие где когда почему для из от про при между этот эта это эти мне мой мои наш ваш лучший хороший сколько ли или но',
  ].flatMap((line) => line.split(/\s+/)),
);

const MIN_WORD_LENGTH = 3;
const MIN_QUESTION_WORDS = 2;
const STEM_TAIL_ALLOWANCE = 2;

const CYRILLIC_SKELETON: Readonly<Record<string, string>> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'h',
  ґ: 'h',
  д: 'd',
  е: 'e',
  є: 'e',
  ж: 'z',
  з: 'z',
  и: 'i',
  і: 'i',
  ї: 'i',
  й: 'i',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'c',
  ч: 'c',
  ш: 's',
  щ: 's',
  ь: '',
  ъ: '',
  ы: 'i',
  э: 'e',
  ю: 'u',
  я: 'a',
  ё: 'e',
};

/** Latin digraphs a transliteration writes for one Cyrillic letter, longest first. */
const LATIN_DIGRAPHS: readonly (readonly [string, string])[] = [
  ['shch', 's'],
  ['sch', 's'],
  ['sh', 's'],
  ['ch', 'c'],
  ['zh', 'z'],
  ['kh', 'h'],
  ['ts', 'c'],
  ['ya', 'a'],
  ['yu', 'u'],
  ['ye', 'e'],
  ['yo', 'e'],
];

// Latin g is how every Latin transliteration writes the Ukrainian and Russian г (`stomatologiya`),
// which the Cyrillic side reads as h; ґ is the one letter that really is a g, and it is rare enough
// to share the sound.
const LATIN_LETTERS: Readonly<Record<string, string>> = {
  y: 'i',
  j: 'i',
  w: 'v',
  q: 'k',
  x: 'ks',
  g: 'h',
};

/** A vowel after i is one sound whichever way it is written: `ія` and `iya` meet as `a`. */
const I_PLUS_VOWEL = /i([aueo])/g;

/** A word as the sounds it is written with, whichever alphabet wrote it. */
export function skeletonOf(word: string): string {
  let latin = word;
  for (const [digraph, replacement] of LATIN_DIGRAPHS)
    latin = latin.split(digraph).join(replacement);
  return [...latin]
    .map((letter) => CYRILLIC_SKELETON[letter] ?? LATIN_LETTERS[letter] ?? letter)
    .join('')
    .replace(I_PLUS_VOWEL, '$1');
}

const APOSTROPHES = /['\u2019\u02bc\u0060\u00b4]/g;

/** Content words of a text: folded, no apostrophes, no stop words, no numbers, no short words. */
export function contentWords(text: string): string[] {
  const folded = foldName(text).replace(APOSTROPHES, '').replace(/ё/g, 'е');
  return folded
    .split(/[^\p{L}\p{N}]+/u)
    .filter(
      (word) => word.length >= MIN_WORD_LENGTH && !STOP_WORDS.has(word) && !/^\p{N}+$/u.test(word),
    );
}

function commonPrefixLength(a: string, b: string): number {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length]) length += 1;
  return length;
}

/** The same word, or inflections of it: they share all but (at most) the last two letters. */
export function wordsMatch(a: string, b: string): boolean {
  const shorter = Math.min(a.length, b.length);
  if (shorter < MIN_WORD_LENGTH) return false;
  return commonPrefixLength(a, b) >= Math.max(MIN_WORD_LENGTH, shorter - STEM_TAIL_ALLOWANCE);
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function pageWordLists(summary: HealthSummary): string[][] {
  const fromPages = summary.pages
    .filter((page) => page.status === 200 && page.isHtml)
    .map((page) => contentWords(`${page.title ?? ''} ${page.h1 ?? ''}`));
  const fromPaths = summary.sitemapPaths.map((path) => contentWords(decodePath(path)));
  return [...fromPages, ...fromPaths].map((words) => words.map(skeletonOf));
}

/**
 * Words the question shares with the home page title are the city, the brand and the kind of
 * business: every page of the site "matches" them, so they prove nothing about this question. The
 * remaining words decide. A question made only of such words is answered by the home page itself.
 * "dentist for kids in Kyiv" on a site titled "Dental clinic in Kyiv" is judged on "kids" alone and
 * stays uncovered until a page says something about kids.
 */
function distinctiveWords(words: readonly string[], summary: HealthSummary): string[] {
  const home = summary.pages[0];
  const homeTitle = home?.status === 200 && home.isHtml ? (home.title ?? '') : '';
  const homeWords = contentWords(homeTitle).map(skeletonOf);
  return words.filter((word) => !homeWords.some((home) => wordsMatch(word, home)));
}

export function questionCoverage(questionText: string, summary: HealthSummary): QuestionCoverage {
  const words = contentWords(questionText).map(skeletonOf);
  if (words.length < MIN_QUESTION_WORDS) return 'too-short';
  const distinctive = distinctiveWords(words, summary);
  if (distinctive.length === 0) return 'covered';
  // Half of the words, and two of them, as before; but never more than the distinctive words there are.
  const needed = Math.min(
    Math.max(MIN_QUESTION_WORDS, Math.ceil(words.length / 2)),
    distinctive.length,
  );
  const covered = pageWordLists(summary).some(
    (source) =>
      distinctive.filter((word) => source.some((other) => wordsMatch(word, other))).length >=
      needed,
  );
  return covered ? 'covered' : 'uncovered';
}
