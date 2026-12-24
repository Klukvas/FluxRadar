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
});
