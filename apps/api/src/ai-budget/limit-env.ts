// How a daily ceiling is read from the environment. A value that cannot be read
// stops the boot: a mistyped ceiling must not quietly become the default.

import { z } from 'zod';

const MAX_DAILY_LIMIT = 100_000;
// Digits only: coercion alone would read `0x10`, `1e3` or `+5` as numbers.
const limitSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().max(MAX_DAILY_LIMIT));

export function readDailyLimit(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name] ?? '';
  if (raw.trim() === '') return fallback;
  const parsed = limitSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid configuration: ${name} must be a whole number from 0 to ${MAX_DAILY_LIMIT}`,
    );
  }
  return parsed.data;
}
