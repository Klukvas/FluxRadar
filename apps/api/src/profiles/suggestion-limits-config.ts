// Daily ceilings for the paid AI step of profile autofill, read from the
// environment once, when the router is built.

import { readDailyLimit } from '../ai-budget/limit-env.ts';

export const PROFILE_SUGGESTION_LIMIT_ENV = {
  account: 'PROFILE_SUGGESTIONS_AI_ACCOUNT_DAILY_LIMIT',
  ip: 'PROFILE_SUGGESTIONS_AI_IP_DAILY_LIMIT',
  product: 'PROFILE_SUGGESTIONS_AI_PRODUCT_DAILY_LIMIT',
} as const;

export interface ProfileSuggestionLimits {
  /** Calls one account may cause per UTC day. */
  readonly account: number;
  /** Calls one client address may cause in any 24 hours. */
  readonly ip: number;
  /** Calls the whole product may make per UTC day; 0 turns the AI step off. */
  readonly product: number;
}

export const DEFAULT_PROFILE_SUGGESTION_LIMITS: ProfileSuggestionLimits = {
  account: 20,
  ip: 40,
  product: 200,
};

export function readProfileSuggestionLimits(
  env: NodeJS.ProcessEnv = process.env,
): ProfileSuggestionLimits {
  const names = PROFILE_SUGGESTION_LIMIT_ENV;
  const defaults = DEFAULT_PROFILE_SUGGESTION_LIMITS;
  return {
    account: readDailyLimit(env, names.account, defaults.account),
    ip: readDailyLimit(env, names.ip, defaults.ip),
    product: readDailyLimit(env, names.product, defaults.product),
  };
}
