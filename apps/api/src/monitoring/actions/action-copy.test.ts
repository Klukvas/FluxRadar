import { ACTION_KINDS, type ActionKind } from '@fluxradar/contracts';
import { RULE_TITLES } from '@fluxradar/rules';
import { describe, expect, it } from 'vitest';

import { HEALTH_FINDING_KINDS } from '../health/finding-kinds.ts';
import { actionDescription, actionTitle, type ActionCopyLanguage } from './action-copy.ts';

const LANGUAGES: readonly ActionCopyLanguage[] = ['en', 'uk', 'ru'];

const PARAMS: Readonly<Record<ActionKind, Record<string, string | number>>> = {
  'fix-health': { findingKind: 'robots-blocks-ai', agents: 'GPTBot' },
  'add-llms-txt': {},
  'fix-scan-issue': { scanId: 's1', ruleId: 'SEO-TECH-015', fingerprint: 'fp' },
  'appear-in-directory': { directoryName: 'Doc.ua', domain: 'doc.ua', citations: 7 },
  'page-for-question': { question: 'How much do dental implants cost?' },
};

describe('action copy', () => {
  it('has a title and a sentence in en, uk and ru for every kind, with the params filled', () => {
    for (const kind of ACTION_KINDS) {
      for (const language of LANGUAGES) {
        const title = actionTitle({ kind, params: PARAMS[kind] }, language);
        const description = actionDescription(
          { kind, params: PARAMS[kind], status: 'open' },
          language,
        );
        expect(title.length, `${kind}/${language} title`).toBeGreaterThan(3);
        expect(description.length, `${kind}/${language} description`).toBeGreaterThan(10);
        expect(title).not.toMatch(/[{}]|undefined|NaN/);
        expect(description).not.toMatch(/[{}]|undefined|NaN/);
      }
    }
  });

  it('fills a directory and a question from the params', () => {
    expect(
      actionTitle({ kind: 'appear-in-directory', params: PARAMS['appear-in-directory'] }, 'en'),
    ).toContain('Doc.ua');
    expect(
      actionDescription(
        { kind: 'appear-in-directory', params: PARAMS['appear-in-directory'], status: 'open' },
        'uk',
      ),
    ).toContain('7');
    expect(
      actionTitle({ kind: 'page-for-question', params: PARAMS['page-for-question'] }, 'ru'),
    ).toContain('dental implants');
  });

  it('has copy for every health finding kind that becomes an action', () => {
    const titles = new Set<string>();
    for (const findingKind of HEALTH_FINDING_KINDS.filter(
      (kind) => kind !== 'llms-txt-missing' && kind !== 'page-rule',
    )) {
      const title = actionTitle({ kind: 'fix-health', params: { findingKind } }, 'en');
      expect(title).not.toBe('Fix a problem found by the weekly check');
      titles.add(title);
    }
    expect(titles.size).toBe(HEALTH_FINDING_KINDS.length - 2);
  });

  it('takes a scan issue title from the rule catalogue, ru falling back to the Ukrainian title', () => {
    const rule = RULE_TITLES['SEO-TECH-015'];
    const params = PARAMS['fix-scan-issue'];
    expect(actionTitle({ kind: 'fix-scan-issue', params }, 'en')).toBe(rule?.en);
    expect(actionTitle({ kind: 'fix-scan-issue', params }, 'uk')).toBe(rule?.uk);
    expect(actionTitle({ kind: 'fix-scan-issue', params }, 'ru')).toBe(rule?.uk);
    const pageRule = { findingKind: 'page-rule', ruleId: 'A11Y-012' };
    expect(actionTitle({ kind: 'fix-health', params: pageRule }, 'en')).toBe(
      RULE_TITLES['A11Y-012']?.en,
    );
  });

  it('never prints engine-written text that a caller put in params', () => {
    const params = {
      ruleId: 'SEO-TECH-015',
      evidenceExcerpt: 'ENGINE-WRITTEN',
      recommendation: 'ADVICE',
    };
    for (const language of LANGUAGES) {
      const text = `${actionTitle({ kind: 'fix-scan-issue', params }, language)} ${actionDescription({ kind: 'fix-scan-issue', params, status: 'open' }, language)}`;
      expect(text).not.toMatch(/ENGINE-WRITTEN|ADVICE/);
    }
  });

  it('keeps the promised statements true: llms.txt makes no promise, a directory is not-seen, a blocked check is ours', () => {
    for (const language of LANGUAGES) {
      const llms = actionDescription(
        { kind: 'add-llms-txt', params: {}, status: 'open' },
        language,
      ).toLowerCase();
      expect(llms).not.toMatch(/improv|boost|increase|покращ|підвищ|улучш|повыш/);
    }
    expect(actionDescription({ kind: 'add-llms-txt', params: {}, status: 'open' }, 'en')).toContain(
      'no answer engine has confirmed',
    );
    expect(
      actionDescription(
        { kind: 'appear-in-directory', params: PARAMS['appear-in-directory'], status: 'open' },
        'en',
      ),
    ).toContain('was not seen');
    expect(
      actionDescription(
        { kind: 'appear-in-directory', params: PARAMS['appear-in-directory'], status: 'open' },
        'en',
      ),
    ).not.toMatch(/not listed/i);
    const blocked = {
      kind: 'fix-health' as const,
      params: { findingKind: 'checker-blocked' },
      status: 'open' as const,
    };
    expect(actionTitle(blocked, 'en')).toContain('Our check was blocked');
    expect(actionDescription(blocked, 'en')).toContain('visitors may be fine');
    expect(`${actionTitle(blocked, 'en')} ${actionDescription(blocked, 'en')}`).not.toMatch(
      /\bdown\b/i,
    );
  });

  it('shortens a long customer question', () => {
    const long = 'x'.repeat(500);
    expect(
      actionTitle({ kind: 'page-for-question', params: { question: long } }, 'en').length,
    ).toBeLessThan(200);
  });

  describe('closed items state no present finding (status is required)', () => {
    const CLOSED = ['done', 'resolved'] as const;

    it('says no page seems to address the question only while the item is open', () => {
      const question = { kind: 'page-for-question' as const, params: PARAMS['page-for-question'] };
      for (const language of LANGUAGES) {
        const open = actionDescription({ ...question, status: 'open' }, language);
        expect(open).toMatch(
          /no page of your site seems|жодна сторінка сайту|ни одна страница сайта/,
        );
        for (const status of CLOSED) {
          const closed = actionDescription({ ...question, status }, language);
          expect(closed).not.toMatch(
            /no page|seems to address|жодна сторінка|ни одна страница|схоже|похоже/i,
          );
          expect(closed.length).toBeGreaterThan(10);
        }
      }
    });

    it('describes every health finding kind in the past tense once closed, with no present warning', () => {
      const kinds = HEALTH_FINDING_KINDS.filter(
        (kind) => kind !== 'llms-txt-missing' && kind !== 'page-rule',
      );
      for (const findingKind of kinds) {
        for (const language of LANGUAGES) {
          const params = { findingKind };
          const open = actionDescription({ kind: 'fix-health', params, status: 'open' }, language);
          for (const status of CLOSED) {
            const closed = actionDescription({ kind: 'fix-health', params, status }, language);
            expect(closed, `${findingKind}/${language}/${status}`).not.toBe(open);
            expect(closed).not.toMatch(
              /will warn|warn visitors|Renew|Ask your hosting|Open it yourself|Check that this|попереджатимуть|будут предупреждать|Поновіть|Продлите|Попросіть|Попросите|Відкрийте|Откройте|Перевірте|Проверьте/,
            );
          }
        }
      }
    });

    it('falls back to a past-tense sentence for an unknown finding kind when closed', () => {
      const text = actionDescription(
        { kind: 'fix-health', params: { findingKind: 'something-new' }, status: 'resolved' },
        'en',
      );
      expect(text).toBe('The weekly check found a problem here.');
    });
  });

  describe('directory evidence and names', () => {
    const directory = (extra: Record<string, string | number> = {}) => ({
      kind: 'appear-in-directory' as const,
      params: { directoryName: 'host-from-answers.example', citations: 3, ...extra },
      status: 'open' as const,
    });

    it('says "cited in N answers in the last 4 weeks" with the plural each language needs (B2)', () => {
      expect(actionDescription(directory({ citations: 3 }), 'en')).toContain(
        'cited in 3 answers in the last 4 weeks',
      );
      expect(actionDescription(directory({ citations: 1 }), 'en')).toContain(
        'cited in 1 answer in the last 4 weeks',
      );
      expect(actionDescription(directory({ citations: 3 }), 'uk')).toContain(
        'у 3 відповідях за останні 4 тижні',
      );
      expect(actionDescription(directory({ citations: 21 }), 'uk')).toContain(
        'у 21 відповіді за останні',
      );
      expect(actionDescription(directory({ citations: 5 }), 'ru')).toContain(
        'в 5 ответах за последние 4 недели',
      );
      expect(actionDescription(directory({ citations: 11 }), 'ru')).toContain('в 11 ответах');
      expect(actionDescription(directory({ citations: 21 }), 'ru')).toContain('в 21 ответе');
    });

    it('uses the variant without a number when the count is not there, as in a finished month (B2)', () => {
      for (const language of LANGUAGES) {
        const text = actionDescription(directory({ citations: 0 }), language);
        expect(text).not.toMatch(/\d/);
        expect(text.length).toBeGreaterThan(10);
      }
    });

    it('names the host of a directory found in the answers, so two items never read alike', () => {
      for (const language of LANGUAGES) {
        const found = directory({
          origin: 'found-in-answers',
          domain: 'host-from-answers.example',
        });
        expect(actionTitle(found, language)).toContain('host-from-answers.example');
        expect(actionDescription(found, language)).toContain('host-from-answers.example');
      }
      expect(
        actionTitle(directory({ origin: 'found-in-answers', domain: 'a.example' }), 'en'),
      ).toBe('Appear on a.example, which the answers often cite');
      expect(
        actionTitle(directory({ origin: 'catalog', directoryName: 'Doc.ua' }), 'en'),
      ).toContain('Doc.ua');
    });

    it('does not say the business was not seen there once the item is done or resolved (N10)', () => {
      for (const language of LANGUAGES) {
        const open = actionDescription(directory(), language);
        expect(open).toMatch(/was not seen|не побачили|не увидели/);
        for (const status of ['done', 'resolved'] as const) {
          const closed = actionDescription({ ...directory(), status }, language);
          expect(closed).not.toMatch(/not seen|не побачили|не увидели|not listed/i);
          expect(closed).toContain('host-from-answers.example');
        }
      }
    });
  });
});

describe('a health finding about one page', () => {
  const rule = (url: string) =>
    ({
      kind: 'fix-health',
      params: { findingKind: 'page-rule', ruleId: 'SEO-TECH-015', url },
    }) as const;

  it('ends its title with the path, in every language', () => {
    for (const language of ['en', 'uk', 'ru'] as const) {
      expect(actionTitle(rule('https://smile.example/services'), language)).toMatch(
        / \(\/services\)$/,
      );
      expect(actionTitle(rule('https://smile.example/a'), language)).not.toBe(
        actionTitle(rule('https://smile.example/b'), language),
      );
    }
  });

  it('never carries a query string, which the digest and the PDF would send on', () => {
    const url = 'https://smile.example/p?token=SECRET-VALUE#frag';
    const actions: readonly Parameters<typeof actionTitle>[0][] = [
      rule(url),
      { kind: 'fix-scan-issue', params: { ruleId: 'SEO-TECH-015', targetUrl: url } },
      { kind: 'fix-health', params: { findingKind: 'page-rule', url: '/p?token=SECRET-VALUE' } },
    ];
    for (const action of actions) {
      for (const language of ['en', 'uk', 'ru'] as const) {
        const text = `${actionTitle(action, language)} ${actionDescription({ ...action, status: 'open' }, language)}`;
        expect(text).not.toMatch(/token|SECRET-VALUE|frag/);
        expect(actionTitle(action, language)).toMatch(/\(\/p\)$/);
      }
    }
  });

  it('tells two pages of one scan rule apart', () => {
    const scan = (path: string) =>
      actionTitle(
        {
          kind: 'fix-scan-issue',
          params: { ruleId: 'SEO-TECH-015', targetUrl: `https://smile.example${path}` },
        },
        'en',
      );
    expect(scan('/services')).toMatch(/ \(\/services\)$/);
    expect(scan('/services')).not.toBe(scan('/prices'));
  });

  it('cuts between characters, never inside an emoji', () => {
    // The head of a cut path is 40 characters and the tail 79: an emoji sits on each edge.
    const path = `/${'a'.repeat(38)}\u{1F9B7}${'b'.repeat(80)}\u{1F9B7}${'c'.repeat(78)}`;
    const title = actionTitle(rule(`https://smile.example${path}`), 'en');
    expect(title).not.toMatch(/\p{Cs}/u);
    expect(title.match(/\u{1F9B7}/gu)).toHaveLength(2);
  });

  it('keeps an emoji made of several whole, and drops bidi controls', () => {
    const family = '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}';
    const title = (path: string) => actionTitle(rule(`https://smile.example/${path}`), 'en');
    expect(title(encodeURIComponent(family))).toContain(`(/${family})`);
    expect(title('a%E2%80%AEb%E2%81%A6c')).toContain('(/a b c)');
    expect(title('a%E2%80%8Cb')).toContain('(/a\u{200C}b)');
  });

  it('reads an encoded path as words and cuts a long one in the middle', () => {
    expect(actionTitle(rule('https://smile.example/%D1%86%D1%96%D0%BD%D0%B8'), 'uk')).toContain(
      '(/ціни)',
    );
    const long = actionTitle(rule(`https://smile.example/blog/${'x'.repeat(200)}/the-end`), 'en');
    expect(long).toMatch(/\(\/blog\/x+…x+\/the-end\)$/);
    expect(long.slice(long.indexOf('(') + 1, -1)).toHaveLength(120);
  });

  it('adds nothing to a finding about the whole site', () => {
    expect(
      actionTitle({ kind: 'fix-health', params: { findingKind: 'robots-blocks-ai' } }, 'en'),
    ).toBe('Your robots.txt blocks assistant crawlers');
  });
});
