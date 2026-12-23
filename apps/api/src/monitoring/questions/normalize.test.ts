import { describe, expect, it } from 'vitest';

import { cleanQuestionText, normalizedQuestionKey, questionHash } from './normalize.ts';

describe('question normalisation', () => {
  it('treats case, punctuation and spacing as the same question', () => {
    const base = questionHash('Best dentist in Kyiv?');
    expect(questionHash('  best  dentist in kyiv ')).toBe(base);
    expect(questionHash('Best dentist, in Kyiv!!')).toBe(base);
    expect(questionHash('BEST DENTIST IN KYIV…')).toBe(base);
  });

  it('keeps different wording apart', () => {
    expect(questionHash('Best dentist in Kyiv?')).not.toBe(questionHash('Best dentist in Lviv?'));
  });

  it('reads every Ukrainian apostrophe the same way', () => {
    const forms = ["п'ять", 'пʼять', 'п’ять', 'п`ять'];
    expect(new Set(forms.map((form) => questionHash(`Чому ${form} клінік?`))).size).toBe(1);
  });

  it('is case-insensitive for Cyrillic and Polish letters', () => {
    expect(questionHash('Який лікар у Києві?')).toBe(questionHash('який ЛІКАР у києві'));
    expect(questionHash('Gdzie kupić łóżko?')).toBe(questionHash('GDZIE KUPIĆ ŁÓŻKO'));
  });

  it('composes the text and collapses whitespace for storage', () => {
    expect(cleanQuestionText('  Яка\u00a0\n клініка  краща?  ')).toBe('Яка клініка краща?');
    expect(normalizedQuestionKey('A  —  B?')).toBe('a b');
  });

  it('ignores invisible format characters, so a hidden character cannot make a duplicate', () => {
    const base = questionHash('Best dentist in Kyiv?');
    expect(questionHash('Best\u200B dentist in\u200D Kyiv?')).toBe(base);
    expect(questionHash('\u202EBest dentist in Kyiv?\u202C')).toBe(base);
    expect(normalizedQuestionKey('a\u2066b')).toBe('ab');
  });

  it('produces a stable sha256 hex digest', () => {
    expect(questionHash('x question')).toMatch(/^[0-9a-f]{64}$/);
  });
});
