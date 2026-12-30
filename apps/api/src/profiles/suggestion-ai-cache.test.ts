import { describe, expect, it } from 'vitest';

import {
  SUGGESTION_CACHE_MAX_ENTRIES,
  SUGGESTION_CACHE_TTL_MS,
  SuggestionAiCache,
  suggestionCacheKey,
  type SuggestionCacheKeyParts,
} from './suggestion-ai-cache.ts';

const PARTS: SuggestionCacheKeyParts = {
  promptVersion: 'v1',
  modelId: 'model',
  origin: 'https://example.test',
  targetLanguage: 'en',
  evidence: '{"visible":"hello"}',
};

describe('the key of a cached answer', () => {
  it('is stable for the same question', () => {
    expect(suggestionCacheKey({ ...PARTS })).toBe(suggestionCacheKey(PARTS));
  });

  it.each<Partial<SuggestionCacheKeyParts>>([
    { promptVersion: 'v2' },
    { modelId: 'other-model' },
    { origin: 'https://www.example.test' },
    { targetLanguage: 'uk' },
    { evidence: '{"visible":"changed"}' },
  ])('changes with %o', (change) => {
    expect(suggestionCacheKey({ ...PARTS, ...change })).not.toBe(suggestionCacheKey(PARTS));
  });
});

describe('the cache of AI answers', () => {
  it('answers inside a day and forgets after it', () => {
    let now = 1_000;
    const cache = new SuggestionAiCache(() => now);
    cache.set('key', { industry: 'Dentist' });

    now += SUGGESTION_CACHE_TTL_MS - 1;
    expect(cache.get('key')).toEqual({ industry: 'Dentist' });
    now += 1;
    expect(cache.get('key')).toBeUndefined();
  });

  it('drops the least recently used answer once it is full', () => {
    const cache = new SuggestionAiCache(() => 0);
    for (let index = 0; index < SUGGESTION_CACHE_MAX_ENTRIES; index += 1) {
      cache.set(`key-${index}`, {});
    }
    // Reading the oldest makes the second oldest the next to go.
    expect(cache.get('key-0')).toEqual({});

    cache.set('one-more', {});

    expect(cache.get('key-0')).toEqual({});
    expect(cache.get('key-1')).toBeUndefined();
    expect(cache.get('one-more')).toEqual({});
  });
});
