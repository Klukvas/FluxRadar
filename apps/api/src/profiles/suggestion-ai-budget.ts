// What stands between profile autofill and a paid AI call: the cache first, then
// the ceiling per client address, then the account and product ceilings in the
// database. A refusal is not an error for the owner — the form still fills from
// the homepage itself (profile-suggestions.ts).

import type { PrismaClient } from '@prisma/client';

import { reserveAiCall, utcDay, type Reservation } from '../ai-budget/daily-usage.ts';
import type { RequestRateLimiter } from '../auth/rate-limit.ts';
import { ApiError } from '../http/errors.ts';
import { describeError, type ApiLogger } from '../http/logger.ts';
import {
  createProfileSuggestionsAi,
  fitsPrompt,
  ProfileSuggestionsAiLimitedError,
  ProfileSuggestionsAiUnavailableError,
  PROMPT_VERSION,
  type ProfileSuggestionsAi,
  type SuggestContext,
} from './profile-suggestions-ai.ts';
import { suggestionCacheKey, type SuggestionAiCache } from './suggestion-ai-cache.ts';
import type { ProfileSuggestionLimits } from './suggestion-limits-config.ts';

export const SUGGESTION_IP_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface SuggestionBudgetDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly limits: ProfileSuggestionLimits;
  readonly cache: SuggestionAiCache;
  readonly ipLimiter: RequestRateLimiter;
  readonly logger?: ApiLogger | undefined;
  /** Test seams; production asks the AI provider and counts in the database. */
  readonly createAi?: (() => ProfileSuggestionsAi) | undefined;
  readonly reserve?: typeof reserveAiCall | undefined;
}

export interface SuggestionCaller {
  readonly accountId: string;
  readonly ip: string;
  readonly origin: string;
}

type Cap = 'account' | 'ip' | 'product';

type Refuse = (accountId: string, cap: Cap) => Error;

/**
 * Every refusal is an `info` line; the product ceiling also warns once per UTC
 * day, because from then on nobody gets an adapted text.
 */
function createRefusal(deps: SuggestionBudgetDeps): Refuse {
  let productWarnedDay: string | null = null;
  return (accountId, cap) => {
    deps.logger?.info('profile suggestions AI limited', { cap, accountId });
    if (cap === 'product') {
      const day = utcDay(deps.now());
      if (day !== productWarnedDay) {
        productWarnedDay = day;
        deps.logger?.warn('profile suggestions AI product ceiling reached', { day });
      }
    }
    // To the owner an address ceiling reads as their own: it returns tomorrow.
    return new ProfileSuggestionsAiLimitedError(cap === 'product' ? 'product' : 'account');
  };
}

function ipKey(ip: string): string {
  return `profile-suggestions-ai-ip:${ip}`;
}

function takeIpSlot(deps: SuggestionBudgetDeps, caller: SuggestionCaller, refuse: Refuse): void {
  try {
    deps.ipLimiter.assertAllowed(ipKey(caller.ip), deps.limits.ip, SUGGESTION_IP_WINDOW_MS);
  } catch (error) {
    if (error instanceof ApiError) throw refuse(caller.accountId, 'ip');
    throw error;
  }
}

async function reserveSlot(
  deps: SuggestionBudgetDeps,
  caller: SuggestionCaller,
  refuse: Refuse,
): Promise<void> {
  const { accountId } = caller;
  let reservation: Reservation;
  try {
    reservation = await (deps.reserve ?? reserveAiCall)(deps.prisma, {
      feature: 'profile-suggestions',
      accountId,
      now: deps.now(),
      limits: { account: deps.limits.account, product: deps.limits.product },
    });
  } catch (error) {
    // No counter, no paid call: the form falls back to the homepage's own words.
    deps.logger?.error(
      'profile suggestions AI budget unavailable',
      { accountId, error: describeError(error) },
      error,
    );
    throw new ProfileSuggestionsAiUnavailableError();
  }
  if (reservation.kind === 'limited') {
    // Nothing reaches the provider, so the address keeps its allowance: others
    // behind the same NAT must not pay for this refusal.
    deps.ipLimiter.release(ipKey(caller.ip));
    throw refuse(accountId, reservation.scope);
  }
}

/** The AI step of one caller's read, with the cache and the daily ceilings applied. */
export function createBudgetedSuggestionContext(
  deps: SuggestionBudgetDeps,
): (caller: SuggestionCaller) => SuggestContext {
  const refuse = createRefusal(deps);
  return (caller) => async (targetLanguage, evidence, signal) => {
    const ai = (deps.createAi ?? createProfileSuggestionsAi)();
    // Checked before anything is counted: a prompt that is never sent costs nothing.
    if (!fitsPrompt(targetLanguage, evidence)) throw new ProfileSuggestionsAiUnavailableError();
    const key = suggestionCacheKey({
      promptVersion: PROMPT_VERSION,
      modelId: ai.modelId,
      origin: caller.origin,
      targetLanguage,
      evidence,
    });
    const cached = deps.cache.get(key);
    if (cached !== undefined) return cached;
    signal?.throwIfAborted();
    // A switched-off AI step must not spend anybody's address allowance.
    if (deps.limits.product === 0) throw refuse(caller.accountId, 'product');
    if (deps.limits.account <= 0) throw refuse(caller.accountId, 'account');
    takeIpSlot(deps, caller, refuse);
    await reserveSlot(deps, caller, refuse);
    const context = await ai.suggest(targetLanguage, evidence, signal);
    deps.cache.set(key, context);
    return context;
  };
}
