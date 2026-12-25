import type { AiProvider, AiRequest, NormalizedAiResponse } from '@fluxradar/ai';
import { describe, expect, it } from 'vitest';

import { SearchCapEnforcingProvider } from './fake-search-cap-provider.ts';

const request = (maxSearchUnits?: number): AiRequest =>
  ({
    scanId: 's',
    provider: 'anthropic',
    promptVersion: 'v',
    sequence: 1,
    question: 'q',
    brandFacts: [],
    pageTitles: [],
    systemInstructions: '',
    ...(maxSearchUnits === undefined ? {} : { caps: { maxSearchUnits } }),
  }) as AiRequest;

function providerReporting(searchUnits: number | undefined): AiProvider {
  return {
    config: { provider: 'anthropic' } as AiProvider['config'],
    send: async () =>
      ({
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, searchUnits },
      }) as NormalizedAiResponse,
  };
}

const searchesOf = async (reported: number | undefined, cap?: number) =>
  (await new SearchCapEnforcingProvider(providerReporting(reported)).send(request(cap), 'p')).usage
    .searchUnits;

describe('SearchCapEnforcingProvider', () => {
  it('cuts the reported searches to the request cap, as a real max_uses would', async () => {
    expect(await searchesOf(3, 1)).toBe(1);
    expect(await searchesOf(2, 1)).toBe(1);
  });

  it('leaves a count within the cap, and a missing count, as they are', async () => {
    expect(await searchesOf(1, 1)).toBe(1);
    expect(await searchesOf(2, 3)).toBe(2);
    expect(await searchesOf(undefined, 1)).toBeUndefined();
  });

  it('uses the shared default cap when the request names none', async () => {
    expect(await searchesOf(100)).toBeLessThan(100);
  });
});
