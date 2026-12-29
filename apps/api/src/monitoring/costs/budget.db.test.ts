// The database ledger, against PostgreSQL: the shared SpendLedger contract, and
// the money rules the contract cannot know about (service cap, snapshot sub-cap,
// per-kind budgets, grants, runs, midnight, alerts).

import { Prisma, type PrismaClient } from '@prisma/client';
import type { SpendLedger, SpendScope } from '@fluxradar/ai';
import { describe, expect, it, vi } from 'vitest';

import { type TestDb } from '../../test-utils/test-db.ts';
import { ensureBudget } from './budget.ts';
import {
  DAY_MS,
  PERIOD_START,
  alerter,
  clock,
  committed,
  dayCommitted,
  fixture,
  ledgerOf,
  runOf,
  sleep,
  useBudgetDb,
} from './budget-test-support.ts';

// The contract file imports the guard by relative path. Pointing the package at
// the same sources keeps one SpendLimitReachedError class for both sides of
// `toBeInstanceOf`. The paths are built at run time: the sources of another
// package sit outside this package's `rootDir`, and are test-only.
vi.mock(
  '@fluxradar/ai',
  async () =>
    import(
      /* @vite-ignore */ new URL('../../../../../packages/ai/src/index.ts', import.meta.url).href
    ),
);
const AI_SOURCES = new URL('../../../../../packages/ai/src/', import.meta.url);

interface LedgerContractHarness {
  readonly scope: SpendScope;
  create(capMicroUsd: number): Promise<SpendLedger> | SpendLedger;
  committed(ledger: SpendLedger): Promise<number> | number;
}
const { runSpendLedgerContract } = (await import(
  /* @vite-ignore */ new URL('testing/spend-ledger-contract.ts', AI_SOURCES).href
)) as {
  runSpendLedgerContract: (name: string, harness: LedgerContractHarness) => void;
};

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useBudgetDb();

// -- the shared contract ---------------------------------------------------------

let contractFixture: Awaited<ReturnType<typeof fixture>>;

runSpendLedgerContract('DbSpendLedger on PostgreSQL', {
  get scope(): SpendScope {
    return contractFixture.scope();
  },
  async create(capMicroUsd: number): Promise<SpendLedger> {
    await db.prisma.serviceBudgetDay.deleteMany();
    contractFixture = await fixture({ generation: BigInt(capMicroUsd) });
    return ledgerOf();
  },
  committed: () => committed(contractFixture),
});

// -- rules beyond the contract ---------------------------------------------------
describe('DbSpendLedger', () => {
  it('refuses a reservation that is not a positive whole number', async () => {
    const f = await fixture();
    const ledger = ledgerOf();
    for (const amount of [0, -5, 1.5, Number.NaN]) {
      await expect(
        ledger.reserve({ amountMicroUsd: amount, scope: f.scope(), label: 'bad' }),
      ).rejects.toBeInstanceOf(RangeError);
    }
    expect(await committed(f)).toBe(0);
  });

  it('never exceeds a cap under concurrent reservations from two accounts sharing the day', async () => {
    const a = await fixture({ generation: 10_000n });
    const b = await fixture({ generation: 10_000n });
    const ledger = ledgerOf({ daily: 15_000 });
    const outcomes = await Promise.allSettled(
      Array.from({ length: 40 }, (_unused, index) =>
        ledger.reserve({
          amountMicroUsd: 1_000,
          scope: (index % 2 === 0 ? a : b).scope(),
          label: 'race',
        }),
      ),
    );
    const granted = outcomes.filter((outcome) => outcome.status === 'fulfilled').length;
    // The service day caps the pair at 15 even though each account alone would allow 10.
    expect(granted).toBe(15);
    expect((await committed(a)) + (await committed(b))).toBe(15_000);
    expect(await dayCommitted('2027-01-12')).toBe(15_000);
    expect(await committed(a)).toBeLessThanOrEqual(10_000);
    expect(await committed(b)).toBeLessThanOrEqual(10_000);
  });

  it('keeps every kind of budget apart', async () => {
    const f = await fixture({ generation: 70_000n, 'monthly-runs': 3_000n });
    const ledger = ledgerOf();
    await ledger.reserve({ amountMicroUsd: 70_000, scope: f.scope(), label: 'gen' });
    await expect(
      ledger.reserve({ amountMicroUsd: 1, scope: f.scope(), label: 'gen' }),
    ).rejects.toMatchObject({ limit: 'budget' });
    const run = await runOf(f, 'monthly');
    await expect(
      ledger.reserve({
        amountMicroUsd: 3_001,
        scope: { kind: 'monthly-runs', runId: run.id },
        label: 'monthly',
      }),
    ).rejects.toMatchObject({ limit: 'budget' });
  });

  it('treats a pool with no row as closed, not open', async () => {
    const f = await fixture({ generation: 1_000n });
    const run = await runOf(f, 'monthly');
    await expect(
      ledgerOf().reserve({
        amountMicroUsd: 1,
        scope: { kind: 'monthly-runs', runId: run.id },
        label: 'monthly',
      }),
    ).rejects.toMatchObject({ limit: 'budget' });
  });

  describe('a generation scope with no row of its own', () => {
    it('takes the period and the account from the subscription row, not from the caller', async () => {
      const f = await fixture({ generation: 1_000_000n });
      const reservation = await ledgerOf().reserve({
        amountMicroUsd: 1_000,
        scope: { kind: 'generation', subscriptionId: f.subscriptionId, monitoredSiteId: f.siteId },
        label: 'generation',
      });
      expect(reservation.scope).toMatchObject({
        accountId: f.accountId,
        subscriptionId: f.subscriptionId,
        billingPeriodStart: PERIOD_START.toISOString(),
      });
      expect(await committed(f)).toBe(1_000);
    });

    it('refuses an account that does not own the subscription, and takes nothing', async () => {
      const f = await fixture({ generation: 1_000_000n });
      const other = await fixture({ generation: 1_000_000n });
      await expect(
        ledgerOf().reserve({
          amountMicroUsd: 1_000,
          scope: { ...f.scope(), accountId: other.accountId },
          label: 'wrong account',
        }),
      ).rejects.toMatchObject({
        limit: 'blocked',
        blockedCause: 'invalid-scope',
      });
      expect(await committed(f)).toBe(0);
      expect(await committed(other)).toBe(0);
      expect(await dayCommitted('2027-01-12')).toBe(0);
    });

    it('refuses a period that is not the subscription row’s current one', async () => {
      const f = await fixture({ generation: 1_000_000n });
      const earlier = new Date(PERIOD_START.getTime() - 30 * DAY_MS);
      await ensureBudget(
        db.prisma,
        {
          accountId: f.accountId,
          subscriptionId: f.subscriptionId,
          billingPeriodStart: earlier,
        },
        'generation',
        1_000_000n,
      );
      await expect(
        ledgerOf().reserve({
          amountMicroUsd: 1_000,
          scope: { ...f.scope(), billingPeriodStart: earlier.toISOString() },
          label: 'stale period',
        }),
      ).rejects.toMatchObject({
        limit: 'blocked',
        blockedCause: 'invalid-scope',
      });
      expect(await committed(f)).toBe(0);
    });
  });

  it.each(['weekly-runs', 'monthly-runs', 'grant-scans'] as const)(
    'refuses a %s scope that names no run and no grant, whatever the pool holds',
    async (kind) => {
      const f = await fixture({
        'weekly-runs': 5_000n,
        'monthly-runs': 5_000n,
        'grant-scans': 5_000n,
        generation: 5_000n,
      });
      await expect(
        ledgerOf().reserve({ amountMicroUsd: 100, scope: f.scope(kind), label: 'row-less' }),
      ).rejects.toMatchObject({
        limit: 'blocked',
        blockedCause: 'invalid-scope',
      });
      expect(await committed(f, kind)).toBe(0);
    },
  );

  it('rolls back every scope when one of them refuses', async () => {
    const f = await fixture({ generation: 500n });
    const ledger = ledgerOf();
    await expect(
      ledger.reserve({ amountMicroUsd: 600, scope: f.scope(), label: 'too much' }),
    ).rejects.toMatchObject({ limit: 'budget' });
    // The service day was taken first and must have been given back.
    expect(await dayCommitted('2027-01-12')).toBe(0);
  });

  describe('the service daily cap', () => {
    it('refuses with service-cap, takes nothing from the account and alerts once per day', async () => {
      const f = await fixture();
      const ledger = ledgerOf({ daily: 1_000 });
      await ledger.reserve({ amountMicroUsd: 900, scope: f.scope(), label: 'first' });
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await expect(
          ledger.reserve({ amountMicroUsd: 200, scope: f.scope(), label: 'over' }),
        ).rejects.toMatchObject({ limit: 'service-cap' });
      }
      expect(await committed(f)).toBe(900);
      expect(alerter.alerts.map((alert) => alert.key)).toEqual(['service-cap-reached']);

      // The next UTC day opens a fresh row, a fresh cap and a fresh alert.
      clock.set('2027-01-13T00:00:01Z');
      await ledger.reserve({ amountMicroUsd: 900, scope: f.scope(), label: 'next day' });
      await expect(
        ledger.reserve({ amountMicroUsd: 200, scope: f.scope(), label: 'over again' }),
      ).rejects.toMatchObject({ limit: 'service-cap' });
      expect(alerter.alerts).toHaveLength(2);
    });

    it('settles a reservation against the day it was made on, not the day it settles', async () => {
      const f = await fixture();
      const ledger = ledgerOf();
      clock.set('2027-01-12T23:59:30Z');
      const reservation = await ledger.reserve({
        amountMicroUsd: 8_000,
        scope: f.scope(),
        label: 'late',
      });
      clock.set('2027-01-13T00:00:30Z');
      await ledger.settle(reservation, 3_000);
      expect(await dayCommitted('2027-01-12')).toBe(3_000);
      expect(await dayCommitted('2027-01-13')).toBe(0);
    });
  });

  describe('the account lock', () => {
    /** Holds the account row the way a snapshot apply does, for `holdMs`. */
    function holdAccountLock(
      accountId: string,
      holdMs: number,
    ): { taken: Promise<void>; released: Promise<void> } {
      let locked!: () => void;
      const taken = new Promise<void>((resolve) => (locked = resolve));
      const holder = db.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
          locked();
          await sleep(holdMs);
        },
        { timeout: 20_000, maxWait: 10_000 },
      );
      return { taken, released: holder };
    }

    it('settles and releases behind an account lock held longer than the default 5 s transaction timeout', async () => {
      const f = await fixture();
      const ledger = ledgerOf();
      const toSettle = await ledger.reserve({
        amountMicroUsd: 5_000,
        scope: f.scope(),
        label: 'a',
      });
      const toRelease = await ledger.reserve({
        amountMicroUsd: 3_000,
        scope: f.scope(),
        label: 'b',
      });
      expect(await committed(f)).toBe(8_000);

      const holder = holdAccountLock(f.accountId, 6_500);
      await holder.taken;
      const outcome = Promise.all([ledger.settle(toSettle, 1_000), ledger.release(toRelease)]);
      await holder.released;
      await expect(outcome).resolves.toEqual([{ boundViolation: false }, undefined]);

      // Settle recorded the actual cost; release gave the reservation back.
      expect(await committed(f)).toBe(1_000);
    }, 30_000);

    describe('a transaction that expired before it finished', () => {
      /** A client whose next `failures` transactions expire, as Prisma reports it (P2028). */
      function expiringClient(failures: number): { client: PrismaClient; attempts: () => number } {
        let attempts = 0;
        const client = new Proxy(db.prisma, {
          get(target, property, receiver) {
            if (property === '$transaction') {
              return (...args: unknown[]) => {
                attempts += 1;
                if (attempts <= failures) {
                  return Promise.reject(
                    new Prisma.PrismaClientKnownRequestError('Transaction already closed', {
                      code: 'P2028',
                      clientVersion: 'test',
                    }),
                  );
                }
                return (target.$transaction as (...a: unknown[]) => Promise<unknown>)(...args);
              };
            }
            const value = Reflect.get(target, property, receiver) as unknown;
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        return { client, attempts: () => attempts };
      }

      it('is run again once by a settle, which books the actual cost exactly once', async () => {
        const f = await fixture();
        const reservation = await ledgerOf().reserve({
          amountMicroUsd: 5_000,
          scope: f.scope(),
          label: 'a',
        });
        const { client, attempts } = expiringClient(1);
        await ledgerOf({ prisma: client }).settle(reservation, 1_000);
        expect(attempts()).toBe(2);
        expect(await committed(f)).toBe(1_000);
      });

      it('is run again once by a release, which gives the reservation back exactly once', async () => {
        const f = await fixture();
        const reservation = await ledgerOf().reserve({
          amountMicroUsd: 5_000,
          scope: f.scope(),
          label: 'a',
        });
        const { client, attempts } = expiringClient(1);
        await ledgerOf({ prisma: client }).release(reservation);
        expect(attempts()).toBe(2);
        expect(await committed(f)).toBe(0);
      });

      it('is not run a third time: a second expiry reaches the caller', async () => {
        const f = await fixture();
        const reservation = await ledgerOf().reserve({
          amountMicroUsd: 5_000,
          scope: f.scope(),
          label: 'a',
        });
        const { client, attempts } = expiringClient(2);
        await expect(ledgerOf({ prisma: client }).settle(reservation, 1_000)).rejects.toMatchObject(
          {
            code: 'P2028',
          },
        );
        expect(attempts()).toBe(2);
        expect(await committed(f)).toBe(5_000);
      });

      it('is not run again by a reserve, which has nothing to give back yet', async () => {
        const f = await fixture();
        const { client, attempts } = expiringClient(1);
        await expect(
          ledgerOf({ prisma: client }).reserve({
            amountMicroUsd: 5_000,
            scope: f.scope(),
            label: 'a',
          }),
        ).rejects.toMatchObject({ code: 'P2028' });
        expect(attempts()).toBe(1);
        expect(await committed(f)).toBe(0);
      });
    });
  });

  describe('the lock timeout of the HTTP ledger (D-C53)', () => {
    function holdAccountLock(accountId: string, holdMs: number) {
      let locked!: () => void;
      const taken = new Promise<void>((resolve) => (locked = resolve));
      const holder = db.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${accountId} FOR UPDATE`;
          locked();
          await sleep(holdMs);
        },
        { timeout: 20_000, maxWait: 10_000 },
      );
      return { taken, released: holder };
    }

    it('gives up a reserve behind a long account lock with ledger-unavailable and takes nothing', async () => {
      const f = await fixture();
      const holder = holdAccountLock(f.accountId, 1_500);
      await holder.taken;
      const started = Date.now();
      await expect(
        ledgerOf({ lockTimeoutMs: 300 }).reserve({
          amountMicroUsd: 1_000,
          scope: f.scope(),
          label: 'http',
        }),
      ).rejects.toMatchObject({ limit: 'ledger-unavailable' });
      expect(Date.now() - started).toBeLessThan(1_300);
      await holder.released;
      expect(await committed(f)).toBe(0);
      // The short timeout was transaction-local: the next reserve is not cut short.
      await ledgerOf({ lockTimeoutMs: 300 }).reserve({
        amountMicroUsd: 1_000,
        scope: f.scope(),
        label: 'http',
      });
      expect(await committed(f)).toBe(1_000);
    });

    it('waits as long as a reserve with no timeout does when none is set (workers)', async () => {
      const f = await fixture();
      const holder = holdAccountLock(f.accountId, 800);
      await holder.taken;
      const outcome = ledgerOf().reserve({
        amountMicroUsd: 1_000,
        scope: f.scope(),
        label: 'worker',
      });
      await holder.released;
      await expect(outcome).resolves.toMatchObject({ amountMicroUsd: 1_000 });
    });

    it('does not apply to a settle or a release, which keep the long wait', async () => {
      const f = await fixture();
      const ledger = ledgerOf({ lockTimeoutMs: 200 });
      const toSettle = await ledger.reserve({
        amountMicroUsd: 5_000,
        scope: f.scope(),
        label: 'a',
      });
      const toRelease = await ledger.reserve({
        amountMicroUsd: 3_000,
        scope: f.scope(),
        label: 'b',
      });
      const holder = holdAccountLock(f.accountId, 1_200);
      await holder.taken;
      const outcome = Promise.all([ledger.settle(toSettle, 1_000), ledger.release(toRelease)]);
      await holder.released;
      await expect(outcome).resolves.toEqual([{ boundViolation: false }, undefined]);
      expect(await committed(f)).toBe(1_000);
    });
  });
});
