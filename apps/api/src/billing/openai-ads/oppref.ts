import { z } from 'zod';

// The OpenAI Ads click id, `oppref`, as the checkout request may carry it.
//
// OpenAI appends it to the landing address of an ad in ChatGPT and documents it
// only as an opaque value to pass back unmodified — no alphabet is promised. So
// the rule is the widest one that is still a token: printable ASCII without
// whitespace, at most 512 characters. Spaces, control characters, non-ASCII and
// a length no identifier needs are refused. The web app applies the same rule
// before it keeps a value (apps/web/src/analytics-attribution.ts,
// `OPENAI_CLICK_ID`); openai-ads-001 reads that line and holds the two equal.

/** Printable ASCII without whitespace, at most 512 characters. */
export const OPENAI_OPPREF_PATTERN = /^[\x21-\x7E]{1,512}$/;

/**
 * A malformed click id is dropped, never refused: it is measurement, and a
 * checkout must not fail over an advertising identifier. The browser applies
 * the same rule, so in practice this only catches a client that does not.
 */
export const openAiOpprefSchema = z
  .string()
  .regex(OPENAI_OPPREF_PATTERN)
  .optional()
  .catch(undefined);

export function isWellFormedOppref(value: unknown): value is string {
  return typeof value === 'string' && OPENAI_OPPREF_PATTERN.test(value);
}
