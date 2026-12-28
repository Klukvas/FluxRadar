// Every rule that can put a finding in a report has a title an owner can read,
// in every report language. The registry lives in `packages/contracts`, which
// `apps/web` does not depend on, so it is read as text — the same seam
// `plan-modules.test.ts` uses for the tariff table.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  RULE_TITLES,
  interfaceRuleTitle,
  moduleCoverageHref,
  moduleLabel,
  ruleTitle,
} from './rule-titles';

const REGISTRY = readFileSync(
  resolve(process.cwd(), '..', '..', 'packages', 'contracts', 'src', 'ruleset-scanning.ts'),
  'utf8',
);

/**
 * Rules whose findings become Issue Center rows, plus the two informational GEO
 * rules (D-109) the report's AI summary and the Action Plan name: GEO-VIS-007
 * and GEO-VIS-009. The other GEO rules are never shown by title.
 */
const FINDING_RULE =
  /ruleId: '((?:SEO|SEC|REL|A11Y|CONTENT|PRIVACY|UX)-[A-Z0-9-]+|GEO-VIS-00[79])'/g;

const findingRules = [...REGISTRY.matchAll(FINDING_RULE)].map((match) => match[1] as string);

describe('rule titles', () => {
  it('reads a non-trivial registry', () => {
    expect(findingRules.length).toBeGreaterThanOrEqual(50);
  });

  it.each(findingRules)('%s has a title in English, Ukrainian and Russian', (ruleId) => {
    const title = RULE_TITLES[ruleId];
    expect(title, `${ruleId} has no title in rule-titles.ts`).toBeDefined();
    expect(title?.en.trim()).not.toBe('');
    expect(title?.uk.trim()).not.toBe('');
    expect(title?.ru.trim()).not.toBe('');
    expect(title?.en).not.toBe(title?.uk);
    expect(title?.ru, `${ruleId} ru is still the Ukrainian title`).not.toBe(title?.uk);
    // Cyrillic letters only Ukrainian has, and only Russian has, tell a copy-paste from a translation.
    expect(title?.ru).not.toMatch(/[іїєґ]/);
    expect(title?.uk).not.toMatch(/[ыэё]/);
  });

  it('titles no rule the registry does not have', () => {
    expect(Object.keys(RULE_TITLES).filter((ruleId) => !findingRules.includes(ruleId))).toEqual([]);
  });

  it('falls back to the id for a rule it does not know', () => {
    expect(ruleTitle('SEO-ONPAGE-002', 'en')).toBe(
      'Meta description is missing or the wrong length',
    );
    expect(ruleTitle('NEW-RULE-001', 'uk')).toBe('NEW-RULE-001');
  });

  it('reads Russian in the interface and Ukrainian in a report, for the same rule', () => {
    expect(interfaceRuleTitle('SEO-TECH-015', 'ru')).toBe('Поисковики заблокированы в robots.txt');
    expect(interfaceRuleTitle('SEO-TECH-015', 'uk')).toBe('Пошуковики заблоковані в robots.txt');
    expect(interfaceRuleTitle('NEW-RULE-001', 'ru')).toBe('NEW-RULE-001');
    // The report side is the owner's decision: Russian reads the Ukrainian title (report-language.ts).
    expect(ruleTitle('SEO-TECH-015', 'ru')).toBe('Пошуковики заблоковані в robots.txt');
  });

  it('says what is wrong with an asset and with HTTPS in plain words', () => {
    expect(interfaceRuleTitle('SEO-TECH-016', 'ru')).toBe(
      'Не загружается таблица стилей, скрипт или шрифт',
    );
    expect(interfaceRuleTitle('SEC-PASSIVE-003', 'uk')).toBe('HTTPS не обов’язковий (немає HSTS)');
  });

  it('names the asset rule in its knowledge-base guide as the report does', () => {
    const guide = new DOMParser().parseFromString(
      readFileSync(
        resolve(process.cwd(), 'public', 'knowledge-base', 'novi-perevirky-saitu', 'index.html'),
        'utf8',
      ),
      'text/html',
    );
    const wanted = `SEO-TECH-016: ${ruleTitle('SEO-TECH-016', 'uk')}`;
    const named = [...guide.querySelectorAll('a[href="#seo-tech-016"], h2')]
      .map((element) => element.textContent?.replace(/\s+/g, ' ').trim() ?? '')
      .filter((text) => text.startsWith('SEO-TECH-016'));

    expect(named).toEqual([wanted, wanted]);
  });

  it('names sections in the report language and links them to the coverage page', () => {
    expect(moduleLabel('Security', 'uk')).toBe('Безпека');
    expect(moduleLabel('Unknown', 'uk')).toBe('Unknown');
    expect(moduleCoverageHref('Security')).toBe('/checks#checks-security');
    expect(moduleCoverageHref('Performance')).toBe('/checks#checks-evidence');
  });
});
