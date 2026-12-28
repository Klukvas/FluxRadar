// A fake provider that behaves like a real one under a search cap.
//
// A real adapter is told `max_uses: caps.maxSearchUnits` and never reports more searches
// than that. The shared GEO fixtures report two and three searches for the discovery
// questions, which under the grant-scan clamp (one search) would read as a provider that
// ignored its cap: a bound violation that blocks the account's grant budget. QA would then
// block its own account on every scan. This wrapper applies the cap the way a real
// provider does, for grant scans only, and leaves the shared fixtures alone.

import {
  capsFor,
  type AiProvider,
  type AiProviderConfig,
  type AiProviderName,
  type AiRequest,
  type NormalizedAiResponse,
} from '@fluxradar/ai';

interface ModelResolver {
  configFor?: (provider: AiProviderName) => AiProviderConfig | null;
}

export class SearchCapEnforcingProvider implements AiProvider {
  private readonly inner: AiProvider;

  constructor(inner: AiProvider) {
    this.inner = inner;
  }

  get config(): AiProviderConfig {
    return this.inner.config;
  }

  configFor(provider: AiProviderName): AiProviderConfig | null {
    return (this.inner as AiProvider & ModelResolver).configFor?.(provider) ?? null;
  }

  async send(
    request: AiRequest,
    promptText: string,
    signal?: AbortSignal,
  ): Promise<NormalizedAiResponse> {
    const response = await this.inner.send(request, promptText, signal);
    const reported = response.usage.searchUnits;
    const cap = capsFor(request).maxSearchUnits;
    if (reported === undefined || reported <= cap) return response;
    return { ...response, usage: { ...response.usage, searchUnits: cap } };
  }
}
