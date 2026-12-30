import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import type { Reservation } from '../ai-budget/daily-usage.ts';
import { RequestRateLimiter } from '../auth/rate-limit.ts';
import { silentLogger } from '../http/logger.ts';
import { createBudgetedSuggestionContext } from './suggestion-ai-budget.ts';
import { SuggestionAiCache } from './suggestion-ai-cache.ts';
import {
  ProfileSuggestionsAiLimitedError,
  ProfileSuggestionsAiUnavailableError,
  type SuggestContext,
} from './profile-suggestions-ai.ts';
import type { ProfileSuggestionLimits } from './suggestion-limits-config.ts';

const NOW = new Date('2026-12-30T12:00:00.000Z');
const CALLER = { accountId: 'owner', ip: '203.0.113.7', origin: 'https://example.test' };
const EVIDENCE = '{"visible":"hello"}';

function setup(
  options: {
    readonly limits?: Partial<ProfileSuggestionLimits>;
    readonly reservation?: Reservation;
    readonly now?: () => Date;
  } = {},
) {
  const order: string[] = [];
  const reserve = vi.fn(async () => {
    order.push('reserve');
    return options.reservation ?? ({ kind: 'reserved' } as const);
  });
  const suggest = vi.fn<SuggestContext>(async () => {
    order.push('send');
    return { industry: 'Dentist' };
  });
  const info = vi.fn();
  const warn = vi.fn();
  const error = vi.fn();
  const ipLimiter = new RequestRateLimiter(() => NOW.getTime());
  const assertAllowed = vi.spyOn(ipLimiter, 'assertAllowed');
  const contextFor = createBudgetedSuggestionContext({
    prisma: {} as PrismaClient,
    now: options.now ?? (() => NOW),
    limits: { account: 20, ip: 40, product: 200, ...options.limits },
    cache: new SuggestionAiCache(() => NOW.getTime()),
    ipLimiter,
    logger: { ...silentLogger, info, warn, error },
    createAi: () => ({ modelId: 'test-model', suggest }),
    reserve,
  });
  return { contextFor, reserve, suggest, info, warn, error, assertAllowed, order };
}

async function scopeOf(call: Promise<unknown>): Promise<string> {
  const failure = await call.then(
    () => new Error('expected a refusal'),
    (reason: unknown) => reason,
  );
  if (failure instanceof ProfileSuggestionsAiLimitedError) return failure.scope;
  throw failure;
}

describe('the budget in front of a paid profile suggestion', () => {
  it('reserves before asking the provider, then answers a repeat from the cache', async () => {
    const budget = setup();

    await expect(budget.contextFor(CALLER)('en', EVIDENCE)).resolves.toEqual({
      industry: 'Dentist',
    });
    // Another account asking the same question about the same public page.
    await expect(
      budget.contextFor({ ...CALLER, accountId: 'other' })('en', EVIDENCE),
    ).resolves.toEqual({ industry: 'Dentist' });

    expect(budget.order).toEqual(['reserve', 'send']);
    expect(budget.assertAllowed).toHaveBeenCalledTimes(1);
  });

  it('counts a changed homepage as a new question', async () => {
    const budget = setup();

    await budget.contextFor(CALLER)('en', EVIDENCE);
    await budget.contextFor(CALLER)('en', '{"visible":"changed"}');

    expect(budget.reserve).toHaveBeenCalledTimes(2);
    expect(budget.suggest).toHaveBeenCalledTimes(2);
  });

  it('charges the call to the caller with the configured ceilings', async () => {
    const budget = setup({ limits: { account: 3, product: 7 } });

    await budget.contextFor(CALLER)('uk', EVIDENCE);

    expect(budget.reserve).toHaveBeenCalledWith(expect.anything(), {
      feature: 'profile-suggestions',
      accountId: 'owner',
      now: NOW,
      limits: { account: 3, product: 7 },
    });
  });

  it('does not keep a failed answer', async () => {
    const budget = setup();
    budget.suggest.mockRejectedValueOnce(new ProfileSuggestionsAiUnavailableError());

    await expect(budget.contextFor(CALLER)('en', EVIDENCE)).rejects.toBeInstanceOf(
      ProfileSuggestionsAiUnavailableError,
    );
    await budget.contextFor(CALLER)('en', EVIDENCE);

    expect(budget.reserve).toHaveBeenCalledTimes(2);
    expect(budget.suggest).toHaveBeenCalledTimes(2);
  });

  it.each(['account', 'product'] as const)(
    'never asks the provider past the %s ceiling',
    async (scope) => {
      const budget = setup({ reservation: { kind: 'limited', scope } });

      await expect(scopeOf(budget.contextFor(CALLER)('en', EVIDENCE))).resolves.toBe(scope);

      expect(budget.suggest).not.toHaveBeenCalled();
      expect(budget.info).toHaveBeenCalledWith('profile suggestions AI limited', {
        cap: scope,
        accountId: 'owner',
      });
    },
  );

  it('stops an address at its ceiling before the database is asked', async () => {
    const budget = setup({ limits: { ip: 1 } });
    await budget.contextFor(CALLER)('en', EVIDENCE);

    await expect(
      scopeOf(budget.contextFor({ ...CALLER, accountId: 'second' })('uk', EVIDENCE)),
    ).resolves.toBe('account');

    expect(budget.reserve).toHaveBeenCalledTimes(1);
    expect(budget.info).toHaveBeenCalledWith('profile suggestions AI limited', {
      cap: 'ip',
      accountId: 'second',
    });
    expect(budget.warn).not.toHaveBeenCalled();
  });

  it.each(['account', 'product'] as const)(
    'hands the address slot back when the %s ceiling refuses, and keeps it once granted',
    async (scope) => {
      const budget = setup({ limits: { ip: 1 } });
      budget.reserve.mockResolvedValueOnce({ kind: 'limited', scope });
      await expect(scopeOf(budget.contextFor(CALLER)('en', EVIDENCE))).resolves.toBe(scope);

      // A colleague behind the same address still has the only slot.
      await expect(
        budget.contextFor({ ...CALLER, accountId: 'second' })('en', EVIDENCE),
      ).resolves.toEqual({ industry: 'Dentist' });

      await expect(
        scopeOf(budget.contextFor({ ...CALLER, accountId: 'third' })('uk', EVIDENCE)),
      ).resolves.toBe('account');
      expect(budget.reserve).toHaveBeenCalledTimes(2);
    },
  );

  it('warns about the product ceiling once per UTC day', async () => {
    let current = new Date('2026-12-30T23:59:00.000Z');
    const budget = setup({
      reservation: { kind: 'limited', scope: 'product' },
      now: () => current,
    });
    const refuse = () => scopeOf(budget.contextFor(CALLER)('en', EVIDENCE));

    await refuse();
    await refuse();
    current = new Date('2026-12-31T00:01:00.000Z');
    await refuse();

    expect(budget.info).toHaveBeenCalledTimes(3);
    expect(budget.warn.mock.calls).toEqual([
      ['profile suggestions AI product ceiling reached', { day: '2026-12-30' }],
      ['profile suggestions AI product ceiling reached', { day: '2026-12-31' }],
    ]);
  });

  it.each(['account', 'product'] as const)(
    'spends nothing while the %s ceiling is zero',
    async (scope) => {
      const budget = setup({ limits: { [scope]: 0 } });

      await expect(scopeOf(budget.contextFor(CALLER)('en', EVIDENCE))).resolves.toBe(scope);

      expect(budget.assertAllowed).not.toHaveBeenCalled();
      expect(budget.reserve).not.toHaveBeenCalled();
      expect(budget.suggest).not.toHaveBeenCalled();
    },
  );

  it('does not count a prompt that is too long to send', async () => {
    const budget = setup();

    await expect(budget.contextFor(CALLER)('en', 'x'.repeat(4_000))).rejects.toBeInstanceOf(
      ProfileSuggestionsAiUnavailableError,
    );

    expect(budget.assertAllowed).not.toHaveBeenCalled();
    expect(budget.reserve).not.toHaveBeenCalled();
  });

  it('does not count a read the owner has already left', async () => {
    const budget = setup();
    const aborted = new AbortController();
    aborted.abort();

    await expect(budget.contextFor(CALLER)('en', EVIDENCE, aborted.signal)).rejects.toThrow();

    expect(budget.reserve).not.toHaveBeenCalled();
    expect(budget.suggest).not.toHaveBeenCalled();
  });

  it('makes no paid call when the counter cannot be written', async () => {
    const budget = setup();
    budget.reserve.mockRejectedValueOnce(new Error('connection refused'));

    await expect(budget.contextFor(CALLER)('en', EVIDENCE)).rejects.toBeInstanceOf(
      ProfileSuggestionsAiUnavailableError,
    );

    expect(budget.suggest).not.toHaveBeenCalled();
    expect(budget.error).toHaveBeenCalledTimes(1);
  });

  it('counts nothing while the AI is not configured', async () => {
    const reserve = vi.fn();
    const contextFor = createBudgetedSuggestionContext({
      prisma: {} as PrismaClient,
      now: () => NOW,
      limits: { account: 20, ip: 40, product: 200 },
      cache: new SuggestionAiCache(),
      ipLimiter: new RequestRateLimiter(),
      createAi: () => {
        throw new ProfileSuggestionsAiUnavailableError();
      },
      reserve,
    });

    await expect(contextFor(CALLER)('en', EVIDENCE)).rejects.toBeInstanceOf(
      ProfileSuggestionsAiUnavailableError,
    );
    expect(reserve).not.toHaveBeenCalled();
  });
});
