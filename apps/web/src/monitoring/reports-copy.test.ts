// The words of the reports screen that must say exactly this.

import { describe, expect, it } from 'vitest';

import { reportsCopy } from './reports-copy';

// The limit also pays for work that runs no search, so the line claims none.
describe.each([
  [
    'en',
    'Subscription monthly scan: up to 50 assistant requests',
    'Subscription monthly scan: up to 50 assistant requests, a lower ceiling than a one-time scan',
  ],
  [
    'uk',
    'Місячне сканування за підпискою: до 50 запитів до асистентів',
    'Місячне сканування за підпискою: до 50 запитів до асистентів — це нижча межа, ніж у разового сканування',
  ],
  [
    'ru',
    'Месячное сканирование по подписке: до 50 запросов к ассистентам',
    'Месячное сканирование по подписке: до 50 запросов к ассистентам — это меньший предел, чем у разового сканирования',
  ],
] as const)('the monthly scan limit in %s', (language, limitLine, belowOneTimeNote) => {
  it('states the request limit and no search', () => {
    expect(reportsCopy[language].requestLimit(50)).toBe(limitLine);
  });

  it('carries the same words into the report note', () => {
    expect(reportsCopy[language].reportLimitNote(50, false)).toBe(limitLine);
    expect(reportsCopy[language].reportLimitNote(50, true)).toBe(belowOneTimeNote);
  });
});
