import { describe, expect, it } from 'vitest';

import {
  allowedQuestionLanguages,
  effectiveQuestionLanguage,
  isPolishDomain,
  matchesQuestionLanguage,
} from './language.ts';

describe('question language', () => {
  it('offers Polish only for .pl domains', () => {
    expect(allowedQuestionLanguages('https://sklep.example.pl')).toContain('pl');
    expect(allowedQuestionLanguages('https://example.com')).not.toContain('pl');
    expect(allowedQuestionLanguages('https://example.pl.evil.com')).not.toContain('pl');
    expect(isPolishDomain('https://www.Example.PL/path')).toBe(true);
  });

  it('keeps the stored market language when the site may use it', () => {
    expect(effectiveQuestionLanguage({ domain: 'https://a.ua', marketLanguage: 'uk' })).toBe('uk');
    expect(effectiveQuestionLanguage({ domain: 'https://a.ua', marketLanguage: 'ru' })).toBe('ru');
    expect(effectiveQuestionLanguage({ domain: 'https://a.pl', marketLanguage: 'pl' })).toBe('pl');
  });

  it('never asks in Polish for a site that is not .pl, and falls back to English', () => {
    expect(effectiveQuestionLanguage({ domain: 'https://a.com', marketLanguage: 'pl' })).toBe('en');
    expect(effectiveQuestionLanguage({ domain: 'https://a.com', marketLanguage: 'de' })).toBe('en');
  });

  it('accepts text in the asked language and rejects clear mismatches', () => {
    expect(matchesQuestionLanguage('Яка клініка в Києві найкраща?', 'uk')).toBe(true);
    expect(matchesQuestionLanguage('Which clinic in Kyiv is best?', 'uk')).toBe(false);
    expect(matchesQuestionLanguage('Какой врач лечит зубы?', 'uk')).toBe(false);
    expect(matchesQuestionLanguage('Яка клініка в Києві краща?', 'ru')).toBe(false);
    expect(matchesQuestionLanguage('Какая клиника лучше?', 'ru')).toBe(true);
    expect(matchesQuestionLanguage('Яка клініка краща?', 'en')).toBe(false);
    expect(matchesQuestionLanguage('Który dentysta jest najlepszy?', 'pl')).toBe(true);
    expect(matchesQuestionLanguage('12345 ???', 'en')).toBe(false);
  });
});
