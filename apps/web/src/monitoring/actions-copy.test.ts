// The actions list names a rule in the reader's language, Russian included: a report is written in
// English or Ukrainian, the interface in all three.

import { describe, expect, it } from 'vitest';

import { actionTitle } from './actions-copy';

describe('rule titles in the actions list', () => {
  it.each([
    ['fix-scan-issue', { scanId: 's1', ruleId: 'SEO-TECH-015' }],
    ['fix-health', { findingKind: 'page-rule', ruleId: 'SEO-TECH-015' }],
  ] as const)('shows the Russian title of a %s item', (kind, params) => {
    expect(actionTitle({ kind, params }, 'ru')).toBe('Поисковики заблокированы в robots.txt');
  });
});
