// The words of the reports screen that must say exactly this.

import { describe, expect, it } from 'vitest';

import { reportsCopy } from './reports-copy';

// A provider may search more often than it is asked to, so the line says what we ask.
describe.each([
  [
    'en',
    'Subscription monthly scan: up to 50 assistant requests; we ask for a single search in each',
    'Subscription monthly scan: up to 50 assistant requests; we ask for a single search in each, a lower ceiling than a one-time scan',
  ],
  [
    'uk',
    'Місячне сканування за підпискою: до 50 запитів до асистентів (у кожному ми просимо один пошук)',
    'Місячне сканування за підпискою: до 50 запитів до асистентів (у кожному ми просимо один пошук) — це нижча межа, ніж у разового сканування',
  ],
  [
    'ru',
    'Месячное сканирование по подписке: до 50 запросов к ассистентам (в каждом мы запрашиваем один поиск)',
    'Месячное сканирование по подписке: до 50 запросов к ассистентам (в каждом мы запрашиваем один поиск) — это меньший предел, чем у разового сканирования',
  ],
] as const)('the monthly scan limit in %s', (language, limitLine, belowOneTimeNote) => {
  it('says what we ask of the search', () => {
    expect(reportsCopy[language].requestLimit(50)).toBe(limitLine);
  });

  it('carries the same words into the report note', () => {
    expect(reportsCopy[language].reportLimitNote(50, false)).toBe(limitLine);
    expect(reportsCopy[language].reportLimitNote(50, true)).toBe(belowOneTimeNote);
  });
});
