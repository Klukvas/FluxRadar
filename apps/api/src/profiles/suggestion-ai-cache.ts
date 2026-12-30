// What the AI already said about a homepage, kept for a day so the same question
// is not paid for twice. It lives in the memory of the single API process, like
// the rate limits: losing it on a restart costs money, never correctness.

import { createHash } from 'node:crypto';

import type { SuggestedHumanContext } from './profile-suggestions-ai.ts';

export const SUGGESTION_CACHE_MAX_ENTRIES = 1_000;
export const SUGGESTION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface SuggestionCacheKeyParts {
  readonly promptVersion: string;
  readonly modelId: string;
  readonly origin: string;
  readonly targetLanguage: 'en' | 'uk';
  readonly evidence: string;
}

/** Everything the answer depends on, so a changed homepage or prompt is a miss. */
export function suggestionCacheKey(parts: SuggestionCacheKeyParts): string {
  const { promptVersion, modelId, origin, targetLanguage, evidence } = parts;
  return createHash('sha256')
    .update(JSON.stringify([promptVersion, modelId, origin, targetLanguage, evidence]))
    .digest('hex');
}

interface CachedContext {
  readonly context: SuggestedHumanContext;
  readonly expiresAt: number;
}

/** A bounded least-recently-used store: a `Map` keeps the oldest entry first. */
export class SuggestionAiCache {
  private readonly entries = new Map<string, CachedContext>();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  get(key: string): SuggestedHumanContext | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    this.entries.delete(key);
    if (entry.expiresAt <= this.now()) return undefined;
    this.entries.set(key, entry);
    return entry.context;
  }

  set(key: string, context: SuggestedHumanContext): void {
    this.entries.delete(key);
    if (this.entries.size >= SUGGESTION_CACHE_MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, { context, expiresAt: this.now() + SUGGESTION_CACHE_TTL_MS });
  }
}
