import { buildPrompt, estimateTokens } from '@fluxradar/ai';
import { describe, expect, it } from 'vitest';

import {
  FAQ_DRAFT_CAPS,
  buildFaqDraftRequest,
  faqInputText,
  type FaqDraftInput,
} from './prompts.ts';

const LONGEST: FaqDraftInput = {
  language: 'uk',
  brand: 'Б'.repeat(500),
  domain: `https://${'a'.repeat(240)}.example.com`,
  niche: 'Н'.repeat(500),
  city: 'К'.repeat(500),
  services: 'П'.repeat(5_000),
  questions: Array.from({ length: 6 }, () => 'Щ'.repeat(1_000)),
  page: { url: `https://example.com/${'p'.repeat(1_000)}`, title: 'Т'.repeat(1_000) },
};

const SMILE: FaqDraftInput = {
  language: 'en',
  brand: 'Smile Clinic',
  domain: 'https://smile.example.com',
  niche: 'Dentistry',
  city: 'Kyiv',
  services: 'implants, whitening',
  questions: ['Which dentist in Kyiv does implants?'],
  page: { url: 'https://smile.example.com/', title: 'Smile Clinic' },
};

describe('the FAQ draft request', () => {
  it.each(['uk', 'en', 'ru', 'pl'] as const)(
    'stays within 3,000 input tokens at 1 token per 2 characters with every fact at its longest (%s)',
    (language) => {
      const prompt = buildPrompt(buildFaqDraftRequest({ ...LONGEST, language }, 'slot'));
      expect(prompt.truncated).toBe(false);
      expect(estimateTokens(prompt.promptText)).toBeLessThanOrEqual(3_000);
      expect(prompt.promptText.length).toBeLessThanOrEqual(6_000);
    },
  );

  it('runs under the FAQ caps: no reasoning, no search, a JSON response schema, on OpenAI', () => {
    const request = buildFaqDraftRequest(SMILE, 'draft:slot-1');
    expect(request.provider).toBe('openai');
    expect(request.reasoningMode).toBe('disabled');
    expect(request.webSearch).toBeUndefined();
    expect(request.caps).toEqual({
      maxInputTokens: 3_000,
      maxOutputTokens: 2_000,
      maxReasoningUnits: 0,
      maxSearchUnits: 0,
      maxCitationUnits: 0,
      maxSearchContentTokens: 0,
    });
    expect(FAQ_DRAFT_CAPS.maxOutputTokens).toBe(2_000);
    expect(request.responseSchema).toMatchObject({ required: ['items'] });
    expect(request.scanId).toBe('mon:draft:slot-1');
  });

  it('sends only the profile facts, the action question, the home page and the domain', () => {
    const request = buildFaqDraftRequest(SMILE, 'slot');
    expect(request.brandFacts).toEqual([
      'brand: Smile Clinic',
      'website: https://smile.example.com',
      'niche: Dentistry',
      'city: Kyiv',
      'services: implants, whitening',
      'customer question: Which dentist in Kyiv does implants?',
    ]);
    expect(request.pageTitles).toEqual(['Smile Clinic (https://smile.example.com/)']);
    expect(request.systemInstructions).toContain('square brackets');
    expect(request.systemInstructions).toContain('English');
  });

  it.each([
    ['uk', 'Ukrainian', '[ціна]'],
    ['ru', 'Russian', '[цена]'],
    ['pl', 'Polish', '[cena]'],
  ] as const)('asks in the site language (%s)', (language, name, placeholder) => {
    const request = buildFaqDraftRequest({ ...SMILE, language }, 'slot');
    expect(request.question).toContain(`FAQ items in ${name} for`);
    expect(request.systemInstructions).toContain(placeholder);
  });

  it('gives the validator the same facts the model saw', () => {
    const text = faqInputText(SMILE);
    expect(text).toContain('Smile Clinic');
    expect(text).toContain('https://smile.example.com');
    expect(text).not.toContain('square brackets');
  });
});
