import { readFileSync } from 'node:fs';

import { siteDashboardResponseSchema, type SiteDashboardResponse } from '@fluxradar/contracts';
import { RULE_TITLES } from '@fluxradar/rules';
import { describe, expect, it } from 'vitest';

import { actionTitle, type ActionSummary } from '../actions/top-actions.ts';
import { buildDigestContent, type DigestSiteSource, type DigestSource } from './digest-content.ts';

function sampleDashboard(): SiteDashboardResponse {
  return siteDashboardResponseSchema.parse(
    JSON.parse(
      readFileSync(
        new URL('../dashboard/fixtures/site-dashboard.sample.json', import.meta.url),
        'utf8',
      ),
    ),
  );
}

function site(overrides: Partial<DigestSiteSource> = {}): DigestSiteSource {
  return { dashboard: sampleDashboard(), tallies: [], alerts: [], ...overrides };
}

function source(
  sites: readonly DigestSiteSource[],
  actions: readonly ActionSummary[] = [],
): DigestSource {
  return {
    language: 'en',
    timeZone: 'UTC',
    week: '2027-W03',
    weekStart: new Date('2027-01-18T00:00:00Z'),
    weekEnd: new Date('2027-01-25T00:00:00Z'),
    frontendOrigin: 'https://app.example.com/',
    sites,
    actions,
  };
}

function action(id: string, overrides: Partial<ActionSummary> = {}): ActionSummary {
  return {
    id,
    siteId: 'site_sample_1',
    domain: 'x',
    kind: 'fix-health',
    severity: 'warning',
    status: 'open',
    params: {},
    appPath: '/monitoring/sites/site_sample_1',
    createdAt: '2027-01-01T00:00:00Z',
    doneAt: null,
    resolvedAt: null,
    isNewOrChanged: false,
    openSince: '2027-01-01T00:00:00Z',
    ...overrides,
  };
}

/** A dashboard whose questions are the given texts, active, in priority order. */
function withQuestions(texts: readonly string[]): SiteDashboardResponse {
  const base = sampleDashboard();
  return {
    ...base,
    questions: texts.map((text, index) => ({
      questionId: `q${index}`,
      text,
      isPriority: index === 0,
      status: 'active' as const,
      latest: [],
    })),
  };
}

describe('digest content', () => {
  it('orders the best questions by rolling mention share and breaks ties by priority rank', () => {
    const content = buildDigestContent(
      source([
        site({
          dashboard: withQuestions(['first', 'second', 'third', 'fourth', 'fifth']),
          tallies: [
            { questionId: 'q0', mentioned: 2, answered: 4 },
            { questionId: 'q1', mentioned: 3, answered: 4 },
            { questionId: 'q2', mentioned: 2, answered: 4 },
            { questionId: 'q3', mentioned: 1, answered: 4 },
            { questionId: 'q4', mentioned: 0, answered: 4 },
          ],
        }),
      ]),
    );
    expect(content.sites[0]?.best.map((line) => line.text)).toEqual(['second', 'first', 'third']);
    expect(content.sites[0]?.best[0]).toMatchObject({
      sharePercent: 75,
      mentioned: 3,
      answered: 4,
    });
    expect(content.sites[0]?.noMentionCount).toBe(1);
  });

  it('counts questions with no mention instead of listing an arbitrary worst three', () => {
    const content = buildDigestContent(
      source([
        site({
          dashboard: withQuestions(['a', 'b', 'c', 'd']),
          tallies: [
            { questionId: 'q0', mentioned: 0, answered: 3 },
            { questionId: 'q1', mentioned: 0, answered: 3 },
            { questionId: 'q2', mentioned: 0, answered: 3 },
            { questionId: 'q3', mentioned: 0, answered: 0 },
          ],
        }),
      ]),
    );
    expect(content.sites[0]?.noMentionCount).toBe(3);
    expect(content.sites[0]?.best).toEqual([]);
  });

  it('reports questions that gained or lost a mention, majority-confirmed, with the customer text', () => {
    const base = sampleDashboard();
    const cell = (mentioned: boolean, confirmation: 'confirmed' | 'single' | 'reverted') => ({
      engine: 'chatgpt' as const,
      cadence: 'weekly' as const,
      periodKey: '2027-W03',
      mentioned,
      position: null,
      confirmation,
    });
    const dashboard: SiteDashboardResponse = {
      ...base,
      questions: [
        {
          questionId: 'g',
          text: 'gained one',
          isPriority: true,
          status: 'active',
          latest: [cell(true, 'confirmed')],
        },
        {
          questionId: 'l',
          text: 'lost one',
          isPriority: false,
          status: 'active',
          latest: [cell(false, 'confirmed')],
        },
        {
          questionId: 'u',
          text: 'unchanged',
          isPriority: false,
          status: 'active',
          latest: [cell(true, 'single')],
        },
        {
          questionId: 'r',
          text: 'reverted flip',
          isPriority: false,
          status: 'active',
          latest: [cell(false, 'reverted')],
        },
      ],
    };
    const [content] = buildDigestContent(source([site({ dashboard })])).sites;
    expect(content?.gained).toEqual({ count: 1, texts: ['gained one'] });
    expect(content?.lost).toEqual({ count: 1, texts: ['lost one'] });
  });

  it('takes the headline change from the previous week trend point and the direction from the trend', () => {
    const [content] = buildDigestContent(source([site()])).sites;
    expect(content?.headline).toMatchObject({
      kind: 'measured',
      sharePercent: 38,
      deltaPp: 1,
      direction: 'stable',
      answered: 182,
      engines: ['ChatGPT', 'Perplexity'],
      fromWeek: '2026-W53',
      toWeek: '2027-W03',
    });
  });

  it('says not enough data when no engine is measured', () => {
    const base = sampleDashboard();
    const empty = {
      ...base,
      headline: {
        ...base.headline,
        availability: 'no-data-yet' as const,
        share: null,
        window: null,
      },
    };
    expect(buildDigestContent(source([site({ dashboard: empty })])).sites[0]?.headline).toEqual({
      kind: 'not-enough-data',
    });
  });

  it('ranks new or changed actions first, marks repeats with the day they opened, keeps three', () => {
    const content = buildDigestContent(
      source(
        [site()],
        [
          action('old-1', { openSince: '2027-01-02T00:00:00Z' }),
          action('new-1', { isNewOrChanged: true, openSince: null, kind: 'add-llms-txt' }),
          action('old-2'),
          action('old-3'),
        ],
      ),
    );
    expect(content.actions).toHaveLength(3);
    expect(content.actions[0]).toMatchObject({
      title: 'Consider adding an llms.txt file',
      isNewOrChanged: true,
      openSince: null,
    });
    expect(content.actions[1]?.openSince?.toISOString()).toBe('2027-01-02T00:00:00.000Z');
    expect(content.actions[1]?.url).toBe('https://app.example.com/monitoring/sites/site_sample_1');
  });

  describe('directories the answers cited (D-C84)', () => {
    const cited = (id: string, domain: string, overrides: Partial<ActionSummary> = {}) =>
      action(id, {
        kind: 'appear-in-directory',
        params: { origin: 'found-in-answers', domain, directoryName: domain },
        ...overrides,
      });
    const HOSTS = ['dentker.test', 'brightteeth.test', 'reviews.lviv-guide.test'];
    const contentOf = (
      actions: readonly ActionSummary[],
      language: DigestSource['language'] = 'en',
    ) => buildDigestContent({ ...source([site()], actions), language }).actions;

    it('are one line with a count and no host, leaving room for the other actions', () => {
      const lines = contentOf([
        ...HOSTS.map((host, index) => cited(`dir-${index}`, host)),
        action('health', {
          params: { findingKind: 'structured-data-missing', url: 'https://smile.example/prices' },
        }),
        action('llms', { kind: 'add-llms-txt' }),
      ]);
      expect(lines.map((line) => line.title)).toEqual([
        'Appear on 3 sites the answers often cite',
        'A page lost its structured data (/prices)',
        'Consider adding an llms.txt file',
      ]);
      for (const host of HOSTS) expect(JSON.stringify(lines)).not.toContain(host);
    });

    it('names no host of a directory that does not say where it came from', () => {
      const lines = contentOf([
        action('a', { kind: 'appear-in-directory', params: { domain: 'dentker.test' } }),
      ]);
      expect(lines.map((line) => line.title)).toEqual(['Appear on a site the answers often cite']);
      expect(JSON.stringify(lines)).not.toContain('dentker.test');
    });

    it('never cuts the longest rule title with the longest page path', () => {
      const [longest] = Object.entries(RULE_TITLES).sort(
        ([, a], [, b]) => b.uk.length - a.uk.length,
      );
      const scan = action('a', {
        kind: 'fix-scan-issue',
        params: {
          ruleId: longest?.[0] ?? '',
          targetUrl: `https://smile.example/${'a'.repeat(300)}`,
        },
      });
      const whole = actionTitle(scan, 'uk');
      expect(whole.length).toBeGreaterThan(160);
      expect(contentOf([scan], 'uk').map((line) => line.title)).toEqual([whole]);
    });

    it('keeps two long page paths that differ in the middle of a title apart', () => {
      const lost = (id: string, district: string) =>
        action(id, {
          params: {
            findingKind: 'structured-data-missing',
            url: `https://smile.example/services/dental-implants/kyiv-${district}-district/full-arch-restoration-in-one-day`,
          },
        });
      const titles = contentOf([lost('a', 'obolon'), lost('b', 'podil')]).map((l) => l.title);
      expect(titles[0]).toContain('kyiv-obolon-district/full-arch-restoration-in-one-day)');
      expect(titles[1]).toContain('kyiv-podil-district/full-arch-restoration-in-one-day)');
    });

    it.each([
      [1, 'en', 'Appear on a site the answers often cite'],
      [2, 'en', 'Appear on 2 sites the answers often cite'],
      [1, 'uk', 'З’явіться на сайті, який відповіді часто цитують'],
      [3, 'uk', 'З’явіться на 3 сайтах, які відповіді часто цитують'],
      [11, 'uk', 'З’явіться на 11 сайтах, які відповіді часто цитують'],
      [21, 'uk', 'З’явіться на 21 сайті, який відповіді часто цитують'],
      [1, 'ru', 'Появитесь на сайте, который ответы часто цитируют'],
      [5, 'ru', 'Появитесь на 5 сайтах, которые ответы часто цитируют'],
      [21, 'ru', 'Появитесь на 21 сайте, который ответы часто цитируют'],
    ] as const)('words %i of them in %s', (count, language, title) => {
      const actions = Array.from({ length: count }, (_, i) => cited(`d${i}`, `host-${i}.test`));
      expect(contentOf(actions, language).map((line) => line.title)).toEqual([title]);
    });

    it('count a host once when two sites have it, and then link to the site list', () => {
      const [line] = contentOf([
        cited('a', 'dentker.test'),
        cited('b', 'dentker.test', { appPath: '/monitoring/sites/other' }),
      ]);
      expect(line).toMatchObject({
        title: 'Appear on a site the answers often cite',
        url: 'https://app.example.com/monitoring',
      });
    });

    it('make a new line when any is new, else one open since the oldest, linked to the site', () => {
      const older = cited('a', 'dentker.test', { openSince: '2027-01-02T00:00:00Z' });
      const newer = cited('b', 'brightteeth.test', { openSince: '2027-01-09T00:00:00Z' });
      const [repeat] = contentOf([newer, older]);
      expect(repeat?.openSince?.toISOString()).toBe('2027-01-02T00:00:00.000Z');
      expect(repeat?.url).toBe('https://app.example.com/monitoring/sites/site_sample_1');
      const fresh = cited('c', 'doc.test', { isNewOrChanged: true, openSince: null });
      expect(contentOf([older, fresh])[0]).toMatchObject({ isNewOrChanged: true, openSince: null });
    });
  });

  it('has no actions section when the action list is empty', () => {
    expect(buildDigestContent(source([site()])).actions).toEqual([]);
  });

  it('lists alerts newest first, marks the held-back ones and counts the rest', () => {
    const alerts = Array.from({ length: 8 }, (_, index) => ({
      kind: 'certificate-invalid',
      metric: [],
      returned: false,
      openedAt: new Date(Date.UTC(2027, 0, 10 + index)),
      heldBack: index === 7,
    }));
    const [content] = buildDigestContent(source([site({ alerts })])).sites;
    expect(content?.alerts).toHaveLength(6);
    expect(content?.alertsNotListed).toBe(2);
    expect(content?.alerts[0]?.heldBack).toBe(true);
  });

  it('never reads names or cited domains out of the dashboard', () => {
    const json = JSON.stringify(buildDigestContent(source([site()])));
    for (const canary of ['Dentalux', 'Stomatolog Plus', 'dentalux.example', 'doc.example']) {
      expect(json).not.toContain(canary);
    }
  });
});
