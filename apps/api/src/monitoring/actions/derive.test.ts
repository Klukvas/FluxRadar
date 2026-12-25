import { describe, expect, it } from 'vitest';

import type { HealthFindingDetail } from '../health/finding-kinds.ts';
import { HEALTH_KIND_SEVERITY } from '../health/finding-kinds.ts';
import type { HealthPage, HealthRunView, HealthSummary } from '../health/summary.ts';
import {
  MAX_CATALOG_DIRECTORY_ACTIONS_PER_SITE,
  MAX_QUESTION_ACTIONS_PER_SITE,
  compareRankable,
  contentWords,
  deriveCandidates,
  rankKeysOf,
  questionCoverage,
  questionGate,
  skeletonOf,
  wordsMatch,
  type ActionSources,
  type Rankable,
  type SourceDirectory,
  type SourceFinding,
  type SourceQuestion,
} from './derive.ts';

const NOW = new Date('2027-01-20T10:00:00Z');
const SEEN = new Date('2027-01-18T09:00:00Z');

function page(
  url: string,
  title: string | null,
  h1: string | null = null,
  overrides: Partial<HealthPage> = {},
): HealthPage {
  return { url, status: 200, isHtml: true, title, h1, structuredDataTypes: [], ...overrides };
}

function summary(
  pages: readonly HealthPage[],
  sitemapPaths: readonly string[] = [],
): HealthSummary {
  return {
    version: 1,
    checkedUrl: 'https://example.com/',
    reachable: true,
    homeTtfbMs: 300,
    egressLocation: 'eu',
    requestCount: 5,
    pages,
    keyPagesChanged: null,
    sitemapPaths,
    directoryLinks: [],
    aiCrawlers: { status: 'checked', blocked: [], trainingOnlyBlocked: [] },
    certificate: { status: 'checked', validTo: null, daysLeft: null },
    llmsTxt: 'present',
  };
}

function run(health: HealthSummary | null): HealthRunView {
  return {
    id: 'run-1',
    periodKey: '2027-W03',
    startedAt: SEEN,
    finishedAt: SEEN,
    status: 'completed',
    summary: health,
  };
}

function finding(fingerprint: string, detail: HealthFindingDetail): SourceFinding {
  return {
    fingerprint,
    kind: detail.kind,
    severity: HEALTH_KIND_SEVERITY[detail.kind],
    detail,
    firstSeenAt: SEEN,
    lastSeenAt: SEEN,
    lastRunId: 'run-1',
  };
}

function directory(
  key: string,
  citations: number | null,
  overrides: Partial<SourceDirectory> = {},
): SourceDirectory {
  return {
    key,
    name: key.toUpperCase(),
    domain: `${key}.example`,
    origin: 'catalog',
    presence: 'not-found-in-answers',
    citations,
    ...overrides,
  };
}

function question(id: string, text: string): SourceQuestion {
  return { id, text };
}

function sources(overrides: Partial<ActionSources> = {}): ActionSources {
  return {
    findings: [],
    readableRun: run(summary([page('https://example.com/', 'Smile Clinic')])),
    keyPageChanges: [],
    hasAnswers: true,
    grantScan: null,
    directories: [],
    questions: [],
    questionWindow: new Map(),
    ...overrides,
  };
}

const answeredNotMentioned = (...ids: string[]) =>
  new Map(ids.map((id) => [id, { answered: 4, mentioned: 0 }] as const));

describe('candidates from each source', () => {
  const robots: HealthFindingDetail = {
    kind: 'robots-blocks-ai',
    agents: ['GPTBot'],
    purposes: ['search'],
  };

  it('derives every kind with its pinned source ref and severity', () => {
    const { eligible } = deriveCandidates(
      sources({
        findings: [
          finding('fp-robots', robots),
          finding('fp-cert', { kind: 'certificate-expiring', validTo: '2027-01-25', daysLeft: 5 }),
          finding('fp-llms', { kind: 'llms-txt-missing' }),
        ],
        grantScan: {
          scanId: 'scan-1',
          periodKey: 'sm-2027-01-10',
          finishedAt: SEEN,
          partial: false,
          issues: [
            {
              fingerprint: 'fp-a',
              ruleId: 'SEO-TECH-015',
              module: 'SEO',
              severityRank: 0,
              targetUrl: 'https://example.com/',
            },
            {
              fingerprint: 'fp-b',
              ruleId: 'A11Y-012',
              module: 'Accessibility',
              severityRank: 2,
              targetUrl: 'https://example.com/b',
            },
            {
              fingerprint: 'fp-c',
              ruleId: 'CONTENT-011',
              module: 'Content Quality',
              severityRank: 3,
              targetUrl: 'https://example.com/c',
            },
          ],
          allFingerprints: new Set(['fp-a', 'fp-b', 'fp-c']),
        },
        directories: [directory('doc-ua', 7)],
        questions: [question('q1', 'Скільки коштує імплантація зубів у Києві?')],
        questionWindow: answeredNotMentioned('q1'),
      }),
      NOW,
    );
    const byRef = new Map(
      eligible.map((candidate) => [`${candidate.kind}:${candidate.sourceRef}`, candidate]),
    );
    expect(byRef.get('fix-health:fp-robots')).toMatchObject({
      severity: 'critical',
      params: { findingKind: 'robots-blocks-ai', agents: 'GPTBot' },
    });
    expect(byRef.get('fix-health:fp-cert')).toMatchObject({
      severity: 'warning',
      params: { daysLeft: 5 },
    });
    expect(byRef.get('add-llms-txt:llms-txt')).toMatchObject({
      severity: 'info',
      params: { fingerprint: 'fp-llms' },
    });
    expect(byRef.get('fix-scan-issue:fp-a')).toMatchObject({
      severity: 'critical',
      params: { scanId: 'scan-1', ruleId: 'SEO-TECH-015' },
    });
    expect(byRef.get('fix-scan-issue:fp-b')?.severity).toBe('warning');
    expect(byRef.get('fix-scan-issue:fp-c')?.severity).toBe('info');
    expect(byRef.get('appear-in-directory:doc-ua')).toMatchObject({
      severity: 'warning',
      evidenceCount: 7,
    });
    expect(byRef.get('page-for-question:q1')).toMatchObject({ severity: 'warning' });
    expect(eligible).toHaveLength(8);
  });

  it('never lets an info finding other than llms.txt become a health fix', () => {
    const { eligible } = deriveCandidates(
      sources({ findings: [finding('fp-llms', { kind: 'llms-txt-missing' })] }),
      NOW,
    );
    expect(eligible.map((candidate) => candidate.kind)).toEqual(['add-llms-txt']);
  });

  it('carries no engine-written text, answer text or competitor name in any param', () => {
    const issue = {
      fingerprint: 'fp-a',
      ruleId: 'SEO-TECH-015',
      module: 'SEO',
      severityRank: 0,
      targetUrl: 'https://example.com/',
      evidenceExcerpt: 'ENGINE-WRITTEN-EXCERPT',
      recommendation: 'ENGINE-WRITTEN-ADVICE',
      competitor: 'Rival Clinic',
    };
    const { eligible } = deriveCandidates(
      sources({
        grantScan: {
          scanId: 'scan-1',
          periodKey: 'sm-2027-01-10',
          finishedAt: SEEN,
          partial: false,
          issues: [issue],
          allFingerprints: new Set(['fp-a']),
        },
        directories: [directory('doc-ua', 3)],
      }),
      NOW,
    );
    const text = JSON.stringify(eligible);
    expect(text).not.toContain('ENGINE-WRITTEN');
    expect(text).not.toContain('Rival Clinic');
    for (const candidate of eligible) {
      for (const value of Object.values(candidate.params))
        expect(['string', 'number']).toContain(typeof value);
    }
  });

  it('suggests no directory before any answer was read: "not seen in answers" needs answers', () => {
    const { eligible } = deriveCandidates(
      sources({ hasAnswers: false, directories: [directory('cited', 4), directory('catalog', 0)] }),
      NOW,
    );
    expect(eligible).toEqual([]);
  });

  it('skips directories that are found or have uncountable citations, and only refreshes one the site links to', () => {
    const { eligible, selected } = deriveCandidates(
      sources({
        directories: [
          directory('found', 5, { presence: 'found-in-answers' }),
          directory('linked', 5, { presence: 'linked-from-site' }),
          directory('unknown', null),
          directory('cited', 4),
        ],
      }),
      NOW,
    );
    // A linked directory suggests nothing new: it is eligible only to keep an open item current.
    expect(eligible.map((candidate) => candidate.sourceRef).sort()).toEqual(['cited', 'linked']);
    expect(eligible.find((candidate) => candidate.sourceRef === 'linked')?.isRefreshOnly).toBe(
      true,
    );
    expect(eligible.find((candidate) => candidate.sourceRef === 'cited')?.isRefreshOnly).not.toBe(
      true,
    );
    expect(selected.map((candidate) => candidate.sourceRef)).toEqual(['cited']);
  });

  it('drops a page finding whose page left the key-page set after a change, or now answers 404', () => {
    const url = 'https://example.com/old';
    const findings = [
      finding('fp-gone', { kind: 'page-rule', ruleId: 'SEO-ONPAGE-007', url }),
      finding('fp-404', {
        kind: 'structured-data-missing',
        url: 'https://example.com/dead',
        previousTypes: ['Dentist'],
      }),
      finding('fp-kept', {
        kind: 'page-rule',
        ruleId: 'SEO-ONPAGE-007',
        url: 'https://example.com/',
      }),
    ];
    const readable = run(
      summary([
        page('https://example.com/', 'Home'),
        page('https://example.com/dead', null, null, { status: 404 }),
      ]),
    );
    const changed = [new Date('2027-01-19T09:00:00Z')];
    const refs = deriveCandidates(
      sources({ findings, readableRun: readable, keyPageChanges: changed }),
      NOW,
    ).eligible.map((c) => c.sourceRef);
    expect(refs).toEqual(['fp-kept']);
    // without a reported change, a page that was simply not fetched stays open
    const quiet = deriveCandidates(sources({ findings, readableRun: readable }), NOW).eligible.map(
      (c) => c.sourceRef,
    );
    expect(quiet.sort()).toEqual(['fp-gone', 'fp-kept']);
  });

  it('keeps a page finding retired while the key-page set leaves its page out, however long ago the set changed', () => {
    const findings = [
      finding('fp-dropped', {
        kind: 'page-rule',
        ruleId: 'SEO-ONPAGE-007',
        url: 'https://example.com/old',
      }),
      finding('fp-unread', {
        kind: 'structured-data-missing',
        url: 'https://example.com/services',
        previousTypes: ['Service'],
      }),
      finding('fp-home', {
        kind: 'page-rule',
        ruleId: 'SEO-ONPAGE-007',
        url: 'https://example.com/',
      }),
    ];
    // The set changed more than the recent runs read ago: no change is in the window any more.
    const readable = run({
      ...summary([page('https://example.com/', 'Home')]),
      keyPages: ['https://example.com/services'],
    });
    const refs = deriveCandidates(
      sources({ findings, readableRun: readable, keyPageChanges: [] }),
      NOW,
    ).eligible.map((c) => c.sourceRef);
    // In the set but not fetched this week stays open (P2); the home page is always in the set.
    expect(refs.sort()).toEqual(['fp-home', 'fp-unread']);
  });
});

describe('ranking', () => {
  it('orders kinds as pinned: critical health, cited directories, page for question, scan issues, catalog-only, llms.txt', () => {
    const { eligible } = deriveCandidates(
      sources({
        findings: [
          finding('fp-llms', { kind: 'llms-txt-missing' }),
          finding('fp-robots', {
            kind: 'robots-blocks-ai',
            agents: ['GPTBot'],
            purposes: ['search'],
          }),
        ],
        grantScan: {
          scanId: 's',
          periodKey: 'p',
          finishedAt: SEEN,
          partial: false,
          issues: [
            {
              fingerprint: 'fp-a',
              ruleId: 'SEO-TECH-015',
              module: 'SEO',
              severityRank: 0,
              targetUrl: 'https://example.com/',
            },
          ],
          allFingerprints: new Set(['fp-a']),
        },
        directories: [directory('catalog', 0), directory('cited', 3)],
        questions: [question('q1', 'Скільки коштує імплантація зубів у Києві?')],
        questionWindow: answeredNotMentioned('q1'),
      }),
      NOW,
    );
    expect(eligible.map((candidate) => `${candidate.kind}:${candidate.sourceRef}`)).toEqual([
      'fix-health:fp-robots',
      'appear-in-directory:cited',
      'page-for-question:q1',
      'fix-scan-issue:fp-a',
      'appear-in-directory:catalog',
      'add-llms-txt:llms-txt',
    ]);
  });

  it('ranks directories by citation count, and a lower-severity health fix after the page for a question', () => {
    const { eligible } = deriveCandidates(
      sources({
        findings: [
          finding('fp-cert', { kind: 'certificate-expiring', validTo: '2027-02-10', daysLeft: 21 }),
        ],
        directories: [directory('few', 2), directory('many', 9), directory('some', 5)],
        questions: [question('q1', 'Скільки коштує імплантація зубів у Києві?')],
        questionWindow: answeredNotMentioned('q1'),
      }),
      NOW,
    );
    expect(eligible.map((candidate) => candidate.sourceRef)).toEqual([
      'many',
      'some',
      'few',
      'q1',
      'fp-cert',
    ]);
  });

  it('keeps at most 3 catalog-only directories and 5 questions among those it selects', () => {
    const questions = Array.from({ length: 8 }, (_, index) =>
      question(`q${index}`, `Скільки коштує імплантація зубів номер${index}ь у Києві`),
    );
    const { eligible, selected } = deriveCandidates(
      sources({
        directories: ['a', 'b', 'c', 'd', 'e'].map((key) => directory(key, 0)),
        questions,
        questionWindow: answeredNotMentioned(...questions.map((q) => q.id)),
      }),
      NOW,
    );
    expect(eligible.filter((c) => c.kind === 'page-for-question')).toHaveLength(8);
    expect(selected.filter((c) => c.kind === 'page-for-question')).toHaveLength(
      MAX_QUESTION_ACTIONS_PER_SITE,
    );
    expect(selected.filter((c) => c.kind === 'appear-in-directory')).toHaveLength(
      MAX_CATALOG_DIRECTORY_ACTIONS_PER_SITE,
    );
  });
});

describe('the page-for-question gate', () => {
  const dental = question('q1', 'Скільки коштує імплантація зубів у Києві?');

  it('gives no item without a finished readable run with pages', () => {
    expect(
      questionGate(
        dental,
        sources({
          readableRun: null,
          questions: [dental],
          questionWindow: answeredNotMentioned('q1'),
        }),
      ),
    ).toBe('no-data');
    const empty = run(summary([]));
    expect(
      questionGate(
        dental,
        sources({
          readableRun: empty,
          questions: [dental],
          questionWindow: answeredNotMentioned('q1'),
        }),
      ),
    ).toBe('no-data');
  });

  it('gives no item when the brand was mentioned for the question in the window', () => {
    const window = new Map([['q1', { answered: 4, mentioned: 1 }]]);
    expect(questionGate(dental, sources({ questions: [dental], questionWindow: window }))).toBe(
      'mentioned',
    );
  });

  it('gives no item for a question that has no answer yet, and none for a one-word question', () => {
    expect(questionGate(dental, sources({ questions: [dental] }))).toBe('no-data');
    const short = question('q2', 'Імплантація?');
    expect(
      questionGate(
        short,
        sources({ questions: [short], questionWindow: answeredNotMentioned('q2') }),
      ),
    ).toBe('no-data');
  });

  it('gives no item when a page title already covers the question, with uk inflection', () => {
    const readable = run(
      summary([
        page('https://example.com/', 'Клініка'),
        page('https://example.com/implants', 'Імплантації зубів | Smile'),
      ]),
    );
    expect(
      questionGate(
        dental,
        sources({
          readableRun: readable,
          questions: [dental],
          questionWindow: answeredNotMentioned('q1'),
        }),
      ),
    ).toBe('page-exists');
  });

  it('gives an item when no page covers it', () => {
    expect(
      questionGate(
        dental,
        sources({ questions: [dental], questionWindow: answeredNotMentioned('q1') }),
      ),
    ).toBe('candidate');
  });
});

describe('question and page matching', () => {
  const coverage = (text: string, pages: HealthPage[] = [], paths: string[] = []) =>
    questionCoverage(text, summary(pages, paths));

  it('folds case, apostrophes and stop words', () => {
    expect(contentWords('How much do Dental Implants cost in Kyiv?')).toEqual([
      'dental',
      'implants',
      'cost',
      'kyiv',
    ]);
    expect(contentWords("Де лікують м'ясо та ПЕРЕДМІСТЯ")).toEqual([
      'лікують',
      'мясо',
      'передмістя',
    ]);
    expect(contentWords('Ціни 2027 на Імплантацію')).toEqual(['ціни', 'імплантацію']);
  });

  it('matches inflected Ukrainian words by stem', () => {
    expect(wordsMatch(skeletonOf('імплантація'), skeletonOf('імплантації'))).toBe(true);
    expect(wordsMatch(skeletonOf('стоматологія'), skeletonOf('стоматології'))).toBe(true);
    expect(wordsMatch(skeletonOf('лікування'), skeletonOf('лікуванням'))).toBe(true);
    expect(wordsMatch(skeletonOf('ціна'), skeletonOf('ціни'))).toBe(true);
    expect(wordsMatch(skeletonOf('імплантація'), skeletonOf('протезування'))).toBe(false);
    expect(wordsMatch(skeletonOf('зуб'), skeletonOf('ціна'))).toBe(false);
  });

  it('meets a Ukrainian question with a transliterated slug', () => {
    expect(coverage('Скільки коштує імплантація зубів?', [], ['/implantatsiya-zubiv/'])).toBe(
      'covered',
    );
    expect(coverage('Скільки коштує імплантація зубів?', [], ['/ceny/vidbilyuvannya'])).toBe(
      'uncovered',
    );
    expect(coverage('Ціни на відбілювання зубів', [], ['/vidbilyuvannya-zubiv'])).toBe('covered');
  });

  it('matches English by stem and needs half the words, never fewer than two', () => {
    const implants = [
      page('https://example.com/', 'Smile Clinic'),
      page('https://example.com/implants', 'Dental implant prices'),
    ];
    expect(coverage('How much do dental implants cost?', implants)).toBe('covered');
    expect(coverage('Which clinic whitens teeth overnight near me', implants)).toBe('uncovered');
    const one = [page('https://example.com/', 'Dental clinic')];
    // one shared word of four is not a page for the question
    expect(coverage('dental veneers porcelain pricing', one)).toBe('uncovered');
  });

  it('reads titles and h1 of pages that answered 200 only, and the path of every sitemap entry', () => {
    const broken = [page('https://example.com/i', 'Dental implants', null, { status: 404 })];
    expect(coverage('dental implants price', broken)).toBe('uncovered');
    expect(coverage('dental implants price', [], ['/dental-implants'])).toBe('covered');
    expect(
      coverage('dental implants price', [page('https://example.com/i', null, 'Dental implants')]),
    ).toBe('covered');
  });

  it('treats a question with fewer than two content words as too short to judge', () => {
    expect(coverage('Імплантація?', [page('https://example.com/', 'Імплантація')])).toBe(
      'too-short',
    );
  });
});

describe('ranking details', () => {
  it('ranks a question by its priority before its age (compareRankable)', () => {
    const rankable = (priority: number, sinceIso: string, sourceRef: string): Rankable => ({
      kind: 'page-for-question',
      severity: 'warning',
      evidenceCount: 0,
      since: new Date(sinceIso),
      sourceRef,
      priority,
    });
    const older = rankable(7, '2027-01-02T00:00:00Z', 'old');
    const newer = rankable(1, '2027-02-02T00:00:00Z', 'new');
    expect(compareRankable(newer, older)).toBeLessThan(0);
    // equal priority: the older one first
    expect(
      compareRankable(
        rankable(3, '2027-01-02T00:00:00Z', 'a'),
        rankable(3, '2027-02-02T00:00:00Z', 'b'),
      ),
    ).toBeLessThan(0);
  });

  it('keeps the 5 questions of the highest priority when more are eligible (N4)', () => {
    // A priority list in the customer's order; none of the pages answers any of them.
    const questions = Array.from({ length: 8 }, (_, index) =>
      question(
        `q${String.fromCharCode(97 + 7 - index)}`,
        `Скільки коштує імплантація зубів номер${index}ь у Києві`,
      ),
    );
    const { selected } = deriveCandidates(
      sources({ questions, questionWindow: answeredNotMentioned(...questions.map((q) => q.id)) }),
      NOW,
    );
    // refs run h, g, f ... a, so the ref order is the reverse of the priority order
    expect(selected.filter((c) => c.kind === 'page-for-question').map((c) => c.sourceRef)).toEqual([
      'qh',
      'qg',
      'qf',
      'qe',
      'qd',
    ]);
  });

  it('puts a certificate with 7 days or fewer left in the critical group, and 8 days in the other (N7)', () => {
    const cert = (daysLeft: number) =>
      finding(`fp-cert-${daysLeft}`, {
        kind: 'certificate-expiring',
        validTo: '2027-02-01',
        daysLeft,
      });
    const { eligible } = deriveCandidates(
      sources({
        findings: [
          cert(8),
          finding('fp-down', { kind: 'site-unavailable', httpStatus: null, reason: 'timeout' }),
          cert(7),
        ],
        questions: [question('q1', 'Скільки коштує імплантація зубів у Києві?')],
        questionWindow: answeredNotMentioned('q1'),
      }),
      NOW,
    );
    expect(eligible.map((candidate) => candidate.sourceRef)).toEqual([
      'fp-down',
      'fp-cert-7',
      'q1',
      'fp-cert-8',
    ]);
  });

  it('reads urgency from the stored params of an item', () => {
    expect(
      rankKeysOf('fix-health', { findingKind: 'certificate-expiring', daysLeft: 3 }).urgent,
    ).toBe(true);
    expect(
      rankKeysOf('fix-health', { findingKind: 'certificate-expiring', daysLeft: 30 }).urgent,
    ).toBe(false);
    expect(rankKeysOf('fix-health', { findingKind: 'robots-blocks-ai' }).urgent).toBe(false);
    const base = { evidenceCount: 0, since: SEEN, sourceRef: 'a' };
    expect(
      compareRankable(
        { ...base, kind: 'fix-health', severity: 'warning', urgent: true },
        { ...base, kind: 'page-for-question', severity: 'warning' },
      ),
    ).toBeLessThan(0);
  });

  it('dates a new candidate by the evidence that first showed it, not by the refresh', () => {
    const answersAt = new Date('2027-01-12T08:00:00Z');
    const { eligible } = deriveCandidates(
      sources({
        answersRunAt: answersAt,
        findings: [
          finding('fp-robots', {
            kind: 'robots-blocks-ai',
            agents: ['GPTBot'],
            purposes: ['search'],
          }),
        ],
        directories: [directory('yelp', 4)],
        grantScan: {
          scanId: 'scan-1',
          periodKey: '2027-01',
          finishedAt: new Date('2027-01-05T00:00:00Z'),
          partial: false,
          issues: [
            {
              fingerprint: 'fp-issue',
              ruleId: 'SEO-TECH-015',
              module: 'SEO',
              severityRank: 1,
              targetUrl: 'https://example.com/',
            },
          ],
          allFingerprints: new Set(['fp-issue']),
        },
      }),
      NOW,
    );
    const firstSeen = new Map(eligible.map((c) => [c.kind, c.firstSeenAt.toISOString()]));
    expect(firstSeen.get('fix-health')).toBe(SEEN.toISOString());
    expect(firstSeen.get('appear-in-directory')).toBe(answersAt.toISOString());
    expect(firstSeen.get('fix-scan-issue')).toBe('2027-01-05T00:00:00.000Z');
    expect(eligible.find((c) => c.kind === 'fix-scan-issue')?.params.periodKey).toBe('2027-01');
  });
});

describe('matching details (N5)', () => {
  const coverage = (text: string, pages: HealthPage[], paths: string[] = []) =>
    questionCoverage(text, summary(pages, paths));
  const home = (title: string) => page('https://example.com/', title);

  it('ignores the city, the brand and the business type that the home title already carries', () => {
    const pages = [home('Dental clinic in Kyiv')];
    // "dentist" and "kyiv" are in the home title, so only "kids" decides, and no page has it
    expect(coverage('dentist for kids in Kyiv', pages)).toBe('uncovered');
    expect(
      coverage('dentist for kids in Kyiv', [
        ...pages,
        page('https://example.com/k', 'Kids dentistry'),
      ]),
    ).toBe('covered');
    // made only of home-title words: the home page answers it
    expect(coverage('dental clinic Kyiv', pages)).toBe('covered');
  });

  it('meets a Ukrainian question with the transliterated slug of its stem, g as h and ія as ia', () => {
    const pages = [home('Клініка у Києві')];
    expect(
      coverage('Скільки коштує стоматологія для дітей?', pages, ['/stomatologiya-dlya-ditey']),
    ).toBe('covered');
    expect(skeletonOf('стоматологія')).toBe(skeletonOf('stomatologiya'));
    expect(skeletonOf('ґанок')).toBe(skeletonOf('ganok'));
  });

  it('treats ї/і and є/е spellings as one sound', () => {
    expect(wordsMatch(skeletonOf('київ'), skeletonOf('kyiv'))).toBe(true);
    expect(wordsMatch(skeletonOf('єдиний'), skeletonOf('едиными'))).toBe(true);
    expect(wordsMatch(skeletonOf('їжа'), skeletonOf('izha'))).toBe(true);
    expect(wordsMatch(skeletonOf('євпаторія'), skeletonOf('yevpatoriya'))).toBe(true);
  });
});
