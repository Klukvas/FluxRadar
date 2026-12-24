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
        const description = actionDescription({ kind, params: PARAMS[kind] }, language);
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
        { kind: 'appear-in-directory', params: PARAMS['appear-in-directory'] },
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
      const text = `${actionTitle({ kind: 'fix-scan-issue', params }, language)} ${actionDescription({ kind: 'fix-scan-issue', params }, language)}`;
      expect(text).not.toMatch(/ENGINE-WRITTEN|ADVICE/);
    }
  });

  it('keeps the promised statements true: llms.txt makes no promise, a directory is not-seen, a blocked check is ours', () => {
    for (const language of LANGUAGES) {
      const llms = actionDescription({ kind: 'add-llms-txt', params: {} }, language).toLowerCase();
      expect(llms).not.toMatch(/improv|boost|increase|покращ|підвищ|улучш|повыш/);
    }
    expect(actionDescription({ kind: 'add-llms-txt', params: {} }, 'en')).toContain(
      'no answer engine has confirmed',
    );
    expect(
      actionDescription(
        { kind: 'appear-in-directory', params: PARAMS['appear-in-directory'] },
        'en',
      ),
    ).toContain('was not seen');
    expect(
      actionDescription(
        { kind: 'appear-in-directory', params: PARAMS['appear-in-directory'] },
        'en',
      ),
    ).not.toMatch(/not listed/i);
    const blocked = { kind: 'fix-health' as const, params: { findingKind: 'checker-blocked' } };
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

  describe('directory evidence and names', () => {
    const directory = (extra: Record<string, string | number> = {}) => ({
      kind: 'appear-in-directory' as const,
      params: { directoryName: 'host-from-answers.example', citations: 3, ...extra },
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

    it('never puts a host the answers chose in a title, only in the description (D-C63)', () => {
      for (const language of LANGUAGES) {
        const found = directory({
          origin: 'found-in-answers',
          domain: 'host-from-answers.example',
        });
        expect(actionTitle(found, language)).not.toContain('host-from-answers');
        expect(actionTitle(found, language)).not.toMatch(/example|\.com|\.ua/);
        expect(actionTitle(found, language).length).toBeGreaterThan(10);
        expect(actionDescription(found, language)).toContain('host-from-answers.example');
      }
      expect(actionTitle(directory({ origin: 'found-in-answers' }), 'en')).toBe(
        'Appear on a site the answers often cite',
      );
      // a catalog directory is our own list, so its name may be shown
      expect(
        actionTitle(directory({ origin: 'catalog', directoryName: 'Doc.ua' }), 'en'),
      ).toContain('Doc.ua');
    });

    it('does not say the business was not seen there once the item is done or resolved (N10)', () => {
      for (const language of LANGUAGES) {
        const open = actionDescription({ ...directory(), status: 'open' }, language);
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
