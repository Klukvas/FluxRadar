import type { PrismaClient } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { reserveAiCall, utcDay } from './daily-usage.ts';

const NOW = new Date('2026-12-30T12:00:00.000Z');

/** A client that fails the test on any use: nothing may reach the database. */
function untouchablePrisma(): {
  readonly prisma: PrismaClient;
  readonly $transaction: ReturnType<typeof vi.fn>;
} {
  const $transaction = vi.fn().mockRejectedValue(new Error('the database must not be asked'));
  return { prisma: { $transaction } as unknown as PrismaClient, $transaction };
}

describe('the day a paid call is charged to', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('changes at midnight UTC', () => {
    expect(utcDay(new Date('2026-12-30T23:59:59.999Z'))).toBe('2026-12-30');
    expect(utcDay(new Date('2026-12-31T00:00:00.000Z'))).toBe('2026-12-31');
  });

  it.each(['Europe/Kyiv', 'Pacific/Kiritimati', 'America/Los_Angeles'])(
    'does not depend on the process zone (%s)',
    (zone) => {
      vi.stubEnv('TZ', zone);
      expect(utcDay(new Date('2026-12-30T23:30:00.000Z'))).toBe('2026-12-30');
      expect(utcDay(new Date('2026-12-31T00:30:00.000Z'))).toBe('2026-12-31');
    },
  );
});

describe('a ceiling of zero', () => {
  it.each([
    { limits: { account: 5, product: 0 }, scope: 'product' },
    { limits: { account: 0, product: 5 }, scope: 'account' },
    { limits: { account: 0, product: 0 }, scope: 'product' },
    { limits: { account: null, product: 0 }, scope: 'product' },
  ])('refuses without asking the database: $limits', async ({ limits, scope }) => {
    const { prisma, $transaction } = untouchablePrisma();

    await expect(
      reserveAiCall(prisma, {
        feature: 'profile-suggestions',
        accountId: 'owner',
        now: NOW,
        limits,
      }),
    ).resolves.toEqual({ kind: 'limited', scope });
    expect($transaction).not.toHaveBeenCalled();
  });
});
