import { describe, expect, it } from 'vitest';

import { createQuestionInputSchema, questionTextSchema } from './monitoring-questions.js';

describe('questionTextSchema', () => {
  it('collapses whitespace and accepts ordinary text in any script', () => {
    expect(questionTextSchema.parse('  Which   dentist is best? ')).toBe('Which dentist is best?');
    expect(questionTextSchema.parse('Яка клініка найкраща?')).toBe('Яка клініка найкраща?');
  });

  it('refuses text without a single letter', () => {
    expect(questionTextSchema.safeParse('123456 ?!').success).toBe(false);
    expect(questionTextSchema.safeParse('!!!!!!!!').success).toBe(false);
    expect(questionTextSchema.safeParse('1234 a 5678').success).toBe(true);
  });

  it('refuses invisible format characters: zero-width and direction overrides', () => {
    expect(questionTextSchema.safeParse('Which dentist\u200B is best?').success).toBe(false);
    expect(questionTextSchema.safeParse('Which dentist is best?\u202E').success).toBe(false);
    expect(questionTextSchema.safeParse('\uFEFFWhich dentist is best?').success).toBe(true);
    expect(questionTextSchema.safeParse('Which dentist is\u2066 best?').success).toBe(false);
  });

  it('still refuses control characters and wrong lengths', () => {
    expect(questionTextSchema.safeParse('Which dentist\u0007 is best?').success).toBe(false);
    expect(questionTextSchema.safeParse('Hi?').success).toBe(false);
    expect(questionTextSchema.safeParse('a'.repeat(301)).success).toBe(false);
  });

  it('is what a new question is checked with', () => {
    expect(createQuestionInputSchema.safeParse({ text: '12345678' }).success).toBe(false);
  });
});
