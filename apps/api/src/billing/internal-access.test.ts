import { describe, expect, it } from 'vitest';

import { getInternalFreeEmails, hasInternalFreeAccess } from './internal-access.ts';

const CONFIRMED_AT = new Date('2026-01-01T00:00:00.000Z');

function confirmed(email: string) {
  return { email, emailVerifiedAt: CONFIRMED_AT };
}

describe('internal free access', () => {
  it('parses and normalizes an exact comma-separated email allowlist', () => {
    const allowlist = getInternalFreeEmails({
      FLUXRADAR_INTERNAL_FREE_EMAILS: ' Test@Example.com,second@example.com , ',
    });

    expect(hasInternalFreeAccess(confirmed('test@example.com'), allowlist)).toBe(true);
    expect(hasInternalFreeAccess(confirmed('SECOND@EXAMPLE.COM'), allowlist)).toBe(true);
    expect(hasInternalFreeAccess(confirmed('third@example.com'), allowlist)).toBe(false);
  });

  it('refuses a listed address that is not confirmed', () => {
    const account = { email: 'test@example.com', emailVerifiedAt: null };

    expect(hasInternalFreeAccess(account, new Set(['test@example.com']))).toBe(false);
  });

  it('fails closed when the environment variable is absent', () => {
    const allowlist = getInternalFreeEmails({});

    expect(allowlist.size).toBe(0);
    expect(hasInternalFreeAccess(confirmed('pavlenkoandrey56@gmail.com'), allowlist)).toBe(false);
  });
});
