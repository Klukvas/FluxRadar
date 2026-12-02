import { describe, expect, it } from 'vitest';

import { MODULE_NAMES, SEVERITIES } from './enums.js';
import {
  PLATFORM_CONTRACTS,
  RULES_MVP_01,
  RULESET_ALL,
  RULESET_VERSION,
  ruleById,
  rulesForModule,
} from './ruleset.js';
import { FREE_CHECK_RULE_IDS } from './tariffs.js';

const countByPrefix = (prefix: string): number =>
  RULESET_ALL.filter((rule) => rule.ruleId.startsWith(prefix)).length;

describe('rules-mvp-0.1 registry', () => {
  it('pins the ruleset version', () => {
    expect(RULESET_VERSION).toBe('rules-mvp-0.1');
  });

  it('contains every enumerated group of IMPLEMENTATION_PLAN §3 in full', () => {
    expect(countByPrefix('SEO-TECH-')).toBe(14);
    expect(countByPrefix('SEO-ONPAGE-')).toBe(7);
    expect(countByPrefix('SEO-STRUCT-')).toBe(4);
    expect(countByPrefix('SEO-SOCIAL-')).toBe(2);
    expect(countByPrefix('SEO-ADV-')).toBe(1);
    expect(countByPrefix('GEO-')).toBe(7);
    expect(countByPrefix('SEC-PASSIVE-')).toBe(5);
    expect(countByPrefix('SEC-ASVS-')).toBe(3);
    expect(countByPrefix('REL-')).toBe(5);
    expect(countByPrefix('A11Y-')).toBe(12);
    expect(countByPrefix('CONTENT-')).toBe(7);
    expect(countByPrefix('PRIVACY-')).toBe(4);
    expect(countByPrefix('UX-CONV-')).toBe(6);
    expect(countByPrefix('ANALYTICS-')).toBe(8);
    expect(countByPrefix('BILLING-')).toBe(6);
    expect(countByPrefix('EXPORT-')).toBe(3);
    expect(countByPrefix('ECON-')).toBe(1);
  });

  // D-107: the enumerated §3 groups originally summed to 42, not the headline "37".
  // The public-only discovery/security/privacy extensions add eight descriptors.
  // omits the GEO group (13 SEO + 14 passive + 10 platform). The registry keeps
  // every enumerated rule because T-08/T-09/T-10 depend on each of them.
  // D-219 adds the eight Analytics rules, and the internal-linking pass adds the
  // three SEO-TECH rules that read the crawl graph (009/010/011). The
  // cross-page duplicate pass adds three more: SEO-ONPAGE-004/006 and CONTENT-001.
  // CONTENT-005 (readability, T9) adds one more scanning rule. GEO-VIS-007 (tone of
  // the mention) and GEO-VIS-009 (answer differs from the site) add two GEO rules.
  // SEO-SOCIAL-002 (a social icon that leads to no profile) adds one SEO rule.
  it('splits into 85 scanning+GEO+UX+Analytics rules and 10 platform contracts, 95 in total', () => {
    expect(RULES_MVP_01).toHaveLength(85);
    expect(PLATFORM_CONTRACTS).toHaveLength(10);
    expect(RULESET_ALL).toHaveLength(95);
  });

  it('has a unique ruleId for every descriptor', () => {
    const ids = RULESET_ALL.map((rule) => rule.ruleId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every scored rule a valid severity and every informational rule none', () => {
    for (const rule of RULESET_ALL) {
      if (rule.scoring === 'scored') {
        expect(SEVERITIES).toContain(rule.severity);
      } else {
        expect(rule.severity).toBeNull();
      }
    }
  });

  it('keeps scanning rules on release modules and platform contracts apart', () => {
    for (const rule of RULES_MVP_01) {
      expect(MODULE_NAMES).toContain(rule.module);
    }
    for (const contract of PLATFORM_CONTRACTS) {
      expect(contract.module).toBe('platform');
      expect(contract.targetKind).toBe('environment');
      expect(contract.scoring).toBe('informational');
    }
  });

  it('marks all seven GEO rules informational (no score penalty in v0.1)', () => {
    const geoRules = rulesForModule('AI SEO / GEO');
    expect(geoRules).toHaveLength(7);
    for (const rule of geoRules) {
      expect(rule.scoring).toBe('informational');
      expect(rule.severity).toBeNull();
    }
  });

  // D-218: §15 promises UX/Conversion its own 0–100 score; "outside the overall
  // score" is SIDE_SCORE_MODULES' job, not a reason to score nothing at all.
  it('scores all six UX/Conversion rules so the section has its own score', () => {
    const uxRules = rulesForModule('UX/Conversion');
    expect(uxRules).toHaveLength(6);
    for (const rule of uxRules) {
      expect(rule.scoring).toBe('scored');
      expect(rule.targetKind).toBe('page');
    }
  });

  it('scores six Analytics rules and keeps the two opportunity lists informational', () => {
    const analyticsRules = rulesForModule('Analytics');
    expect(
      analyticsRules.filter((rule) => rule.scoring === 'scored').map((rule) => rule.ruleId),
    ).toEqual([
      'ANALYTICS-SC-001',
      'ANALYTICS-SC-002',
      'ANALYTICS-SC-004',
      'ANALYTICS-SC-005',
      'ANALYTICS-GA-001',
      'ANALYTICS-GA-002',
    ]);
    expect(
      analyticsRules.filter((rule) => rule.scoring === 'informational').map((rule) => rule.ruleId),
    ).toEqual(['ANALYTICS-SC-003', 'ANALYTICS-LINK-001']);
  });

  it('looks rules up by id', () => {
    expect(ruleById('SEO-TECH-004')?.severity).toBe('High');
    expect(ruleById('SEO-TECH-004')?.targetKind).toBe('page');
    expect(ruleById('SEO-TECH-001')?.targetKind).toBe('site');
    expect(ruleById('UNKNOWN-001')).toBeUndefined();
  });

  it('filters rules by module', () => {
    expect(rulesForModule('SEO')).toHaveLength(28);
    expect(rulesForModule('platform')).toHaveLength(10);
    expect(rulesForModule('Performance')).toHaveLength(0);
  });

  it('resolves every Free-check rule id against the registry', () => {
    for (const ruleId of FREE_CHECK_RULE_IDS) {
      expect(ruleById(ruleId)?.module).toBe('SEO');
    }
  });

  // D-237: a Free rule is a paid SEO page rule run as is. One that scores
  // nothing, carries no severity or reads more than a page could not be part
  // of an honest homepage score.
  it('keeps every Free-check rule a scored, severity-bearing SEO page rule', () => {
    for (const ruleId of FREE_CHECK_RULE_IDS) {
      const descriptor = ruleById(ruleId);
      expect(descriptor, ruleId).toBeDefined();
      expect(descriptor?.module, ruleId).toBe('SEO');
      expect(descriptor?.targetKind, ruleId).toBe('page');
      expect(descriptor?.scoring, ruleId).toBe('scored');
      expect(descriptor?.severity ?? null, ruleId).not.toBeNull();
    }
    expect(new Set(FREE_CHECK_RULE_IDS).size).toBe(FREE_CHECK_RULE_IDS.length);
  });
});
