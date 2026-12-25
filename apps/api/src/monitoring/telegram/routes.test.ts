import { timingSafeEqual } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { START_PER_CHAT_LIMIT, WEBHOOK_401_LIMIT, secretMatches } from './routes.ts';

// The real function, watched: the comparison must go through it, on digests of equal length.
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

const SECRET = 'webhook_secret-value_0123456789-abcdef';

describe('the limits of the public webhook', () => {
  it('counts 30 wrong secrets per IP in 10 minutes, and 10 /start per chat in an hour', () => {
    expect(WEBHOOK_401_LIMIT.requests).toBe(30);
    expect(WEBHOOK_401_LIMIT.windowMs).toBe(600_000);
    expect(START_PER_CHAT_LIMIT.requests).toBe(10);
    expect(START_PER_CHAT_LIMIT.windowMs).toBe(3_600_000);
  });
});

describe('secretMatches', () => {
  beforeEach(() => {
    vi.mocked(timingSafeEqual).mockClear();
  });

  it('accepts the secret and nothing else', () => {
    expect(secretMatches(SECRET, SECRET)).toBe(true);
    expect(secretMatches(`${SECRET}x`, SECRET)).toBe(false);
    expect(secretMatches(SECRET.slice(0, -1), SECRET)).toBe(false);
    expect(secretMatches(SECRET.toUpperCase(), SECRET)).toBe(false);
    expect(secretMatches('', SECRET)).toBe(false);
    expect(secretMatches('y'.repeat(300), SECRET)).toBe(false);
  });

  it('refuses a missing header, even when the expected secret is empty', () => {
    expect(secretMatches(undefined, SECRET)).toBe(false);
    expect(secretMatches(undefined, '')).toBe(false);
  });

  it('compares two SHA-256 digests with timingSafeEqual, so a length that differs cannot throw', () => {
    for (const given of [SECRET, 'x', 'y'.repeat(300), undefined]) {
      expect(() => secretMatches(given, SECRET)).not.toThrow();
    }
    const calls = vi.mocked(timingSafeEqual).mock.calls;
    expect(calls).toHaveLength(4);
    for (const [left, right] of calls) {
      expect(Buffer.byteLength(left as Buffer)).toBe(32);
      expect(Buffer.byteLength(right as Buffer)).toBe(32);
    }
  });
});
