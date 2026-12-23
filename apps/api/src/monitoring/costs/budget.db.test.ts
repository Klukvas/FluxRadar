// The database ledger, against PostgreSQL: the shared SpendLedger contract, and
// the money rules the contract cannot know about (service cap, snapshot sub-cap,
// per-kind budgets, grants, runs, midnight, alerts).

import { Prisma, type PrismaClient } from '@prisma/client';
import { SpendLimitReachedError, type SpendLedger, type SpendScope } from '@fluxradar/ai';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  seedGrant,
  seedMonitoredSite,
  seedSubscription,
} from '../../test-utils/monitoring-seed.ts';
import {
  createTestDb,
  seedAccountWithProfile,
  seedScan,
  type TestDb,
} from '../../test-utils/test-db.ts';
import { fixedClock } from '../clock.ts';
import { monitoringTiers } from '../config.ts';
import { DbSpendLedger, budgetRemaining, ensureBudget, type AccountBudgetKind } from './budget.ts';
import { RecordingOwnerAlerter } from './owner-alert.ts';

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

const PERIOD_START = new Date('2027-01-10T12:00:00Z');
const NOW = '2027-01-12T10:00:00Z';
const DAILY_CAP = 50_000_000;
const SNAPSHOT_CAP = 5_000_000;
const GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Subscription states in which monitoring access is over at NOW. */
const ENDED_ACCESS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['refunded', { status: 'canceled' }],
  [
    'unpaid after the grace',
    { status: 'past_due', pastDueSince: new Date(Date.parse(NOW) - 8 * DAY_MS) },
  ],
  [
    'cancelled and ended',
    { status: 'scheduled_cancel', currentPeriodEnd: new Date(Date.parse(NOW) - 3_600_000) },
  ],
  ['paused', { status: 'paused' }],
];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let db: TestDb;
const clock = fixedClock(NOW);
const alerter = new RecordingOwnerAlerter();

function ledgerOf(
  overrides: {
    daily?: number;
    snapshot?: number;
    prisma?: PrismaClient;
    lockTimeoutMs?: number;
  } = {},
): DbSpendLedger {
  return new DbSpendLedger({
    prisma: overrides.prisma ?? db.prisma,
    now: clock.now,
    dailyCapMicroUsd: overrides.daily ?? DAILY_CAP,
    snapshotDailyCapMicroUsd: overrides.snapshot ?? SNAPSHOT_CAP,
    alerter,
    graceDays: GRACE_DAYS,
    tiers: monitoringTiers(),
    ...(overrides.lockTimeoutMs === undefined ? {} : { lockTimeoutMs: overrides.lockTimeoutMs }),
  });
}

interface Fixture {
  readonly accountId: string;
  readonly siteId: string;
  readonly subscriptionId: string;
  readonly scope: (kind?: AccountBudgetKind) => SpendScope;
}

async function fixture(
  budgets: Partial<Record<AccountBudgetKind, bigint>> = {
    'weekly-runs': 10_000_000n,
    generation: 10_000_000n,
  },
  tier: 'Monitor' | 'Pro' | 'Agency' = 'Pro',
): Promise<Fixture> {
  const account = await seedAccountWithProfile(db.prisma);
  const subscription = await seedSubscription(db.prisma, {
    accountId: account.accountId,
    tier,
    currentPeriodStart: PERIOD_START,
  });
  const site = await seedMonitoredSite(db.prisma, {
    accountId: account.accountId,
    siteProfileId: account.siteProfileId,
    subscriptionId: subscription.id,
  });
  for (const [kind, cap] of Object.entries(budgets)) {
    await ensureBudget(
      db.prisma,
      {
        accountId: account.accountId,
        subscriptionId: subscription.id,
        billingPeriodStart: PERIOD_START,
      },
      kind as AccountBudgetKind,
      cap,
    );
  }
  return {
    accountId: account.accountId,
    siteId: site.id,
    subscriptionId: subscription.id,
    scope: (kind = 'generation') => ({
      kind,
      accountId: account.accountId,
      subscriptionId: subscription.id,
      billingPeriodStart: PERIOD_START.toISOString(),
    }),
  };
}

async function committed(f: Fixture, kind: AccountBudgetKind = 'generation'): Promise<number> {
  const row = await db.prisma.monitoringBudget.findUniqueOrThrow({
    where: {
      subscriptionId_billingPeriodStart_kind: {
        subscriptionId: f.subscriptionId,
        billingPeriodStart: PERIOD_START,
        kind,
      },
    },
  });
  return Number(row.committedMicroUsd);
}

/** A run with a plan big enough that only the cadence's bound limits it, unless a test says otherwise. */
async function runOf(
  f: Fixture,
  cadence: 'weekly' | 'monthly',
  plan: { plannedAnswers?: number; extraRequestsCap?: number; siteId?: string } = {},
) {
  return db.prisma.visibilityRun.create({
    data: {
      monitoredSiteId: plan.siteId ?? f.siteId,
      accountId: f.accountId,
      subscriptionId: f.subscriptionId,
      cadence,
      periodKey: cadence === 'weekly' ? '2027-W02' : 'sm-2027-01-10',
      billingPeriodStart: PERIOD_START,
      scheduledFor: new Date(NOW),
      plannedAnswers: plan.plannedAnswers ?? 1_000,
      extraRequestsCap: plan.extraRequestsCap ?? 100,
    },
  });
}

/** A further active site of the fixture's account, for runs that share one week's bound. */
async function addSite(f: Fixture): Promise<string> {
  const profile = await db.prisma.siteProfile.create({
    data: {
      accountId: f.accountId,
      name: 'Another site',
      domain: `https://another-${String(Math.random()).slice(2)}.example.com`,
    },
  });
  const site = await seedMonitoredSite(db.prisma, {
    accountId: f.accountId,
    siteProfileId: profile.id,
    subscriptionId: f.subscriptionId,
  });
  return site.id;
}

async function dayCommitted(day: string, kind: 'all' | 'snapshot' = 'all'): Promise<number> {
  const row = await db.prisma.serviceBudgetDay.findUnique({ where: { day_kind: { day, kind } } });
  return Number(row?.committedMicroUsd ?? 0n);
}

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await db.cleanup();
});

beforeEach(async () => {
  await db.prisma.serviceBudgetDay.deleteMany();
  alerter.alerts.length = 0;
  clock.set(NOW);
});

// -- the shared contract ---------------------------------------------------------

let contractFixture: Fixture;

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
      ).rejects.toMatchObject({ limit: 'blocked' });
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
      ).rejects.toMatchObject({ limit: 'blocked' });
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
      ).rejects.toMatchObject({ limit: 'blocked' });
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

  describe('a snapshot scope that names a row', () => {
    it.each([
      ['an account', { accountId: 'acc' }],
      ['a subscription', { subscriptionId: 'sub' }],
      ['a run', { runId: 'run' }],
      ['a grant', { grantId: 'grant' }],
    ])('is refused when it also names %s, and commits nothing', async (_name, extra) => {
      await expect(
        ledgerOf().reserve({
          amountMicroUsd: 100,
          scope: { kind: 'snapshot', ...extra },
          label: 'snapshot',
        }),
      ).rejects.toMatchObject({
        limit: 'blocked',
        message: expect.stringContaining('snapshot scope names no account'),
      });
      expect(await dayCommitted('2027-01-12', 'snapshot')).toBe(0);
      expect(await dayCommitted('2027-01-12', 'all')).toBe(0);
    });
  });

  describe('the snapshot sub-cap', () => {
    const snapshotScope: SpendScope = { kind: 'snapshot' };

    it('stops snapshots before the service cap is touched', async () => {
      const ledger = ledgerOf({ daily: 10_000, snapshot: 1_000 });
      await ledger.reserve({ amountMicroUsd: 600, scope: snapshotScope, label: 'snapshot' });
      await expect(
        ledger.reserve({ amountMicroUsd: 600, scope: snapshotScope, label: 'snapshot' }),
      ).rejects.toMatchObject({ limit: 'budget' });
      expect(await dayCommitted('2027-01-12', 'snapshot')).toBe(600);
      expect(await dayCommitted('2027-01-12', 'all')).toBe(600);
      expect(alerter.alerts).toHaveLength(0);
    });

    it('lets paid monitoring carry on when the snapshots are used up', async () => {
      const f = await fixture();
      const ledger = ledgerOf({ daily: 10_000, snapshot: 1_000 });
      await ledger.reserve({ amountMicroUsd: 1_000, scope: snapshotScope, label: 'snapshot' });
      await ledger.reserve({ amountMicroUsd: 5_000, scope: f.scope(), label: 'weekly' });
      expect(await dayCommitted('2027-01-12', 'all')).toBe(6_000);
    });

    it('closes the snapshot day after a bound violation', async () => {
      const ledger = ledgerOf({ daily: 100_000, snapshot: 50_000 });
      const reservation = await ledger.reserve({
        amountMicroUsd: 1_000,
        scope: snapshotScope,
        label: 'snapshot',
      });
      expect(await ledger.settle(reservation, 1_500)).toEqual({ boundViolation: true });
      await expect(
        ledger.reserve({ amountMicroUsd: 1, scope: snapshotScope, label: 'snapshot' }),
      ).rejects.toBeInstanceOf(SpendLimitReachedError);
      expect(alerter.alerts.map((alert) => alert.key)).toEqual(['bound-violation']);
    });

    it('closes the day by its cap and leaves ownerAlertedAt free for an alert of its own', async () => {
      const ledger = ledgerOf({ daily: 100_000, snapshot: 50_000 });
      const reservation = await ledger.reserve({
        amountMicroUsd: 1_000,
        scope: snapshotScope,
        label: 'snapshot',
      });
      await ledger.settle(reservation, 1_500);
      const row = await db.prisma.serviceBudgetDay.findUniqueOrThrow({
        where: { day_kind: { day: '2027-01-12', kind: 'snapshot' } },
      });
      expect(row.capMicroUsd).toBe(0n);
      expect(row.ownerAlertedAt).toBeNull();
    });

    it('is not closed by an alert-once stamp on the snapshot day', async () => {
      const ledger = ledgerOf({ daily: 100_000, snapshot: 50_000 });
      await ledger.reserve({ amountMicroUsd: 1_000, scope: snapshotScope, label: 'snapshot' });
      await db.prisma.serviceBudgetDay.update({
        where: { day_kind: { day: '2027-01-12', kind: 'snapshot' } },
        data: { ownerAlertedAt: new Date(NOW) },
      });
      await ledger.reserve({ amountMicroUsd: 1_000, scope: snapshotScope, label: 'snapshot' });
    });

    it('keeps the day closed when a later release frees the room again', async () => {
      const ledger = ledgerOf({ daily: 100_000, snapshot: 50_000 });
      const violator = await ledger.reserve({
        amountMicroUsd: 1_000,
        scope: snapshotScope,
        label: 'snapshot',
      });
      const other = await ledger.reserve({
        amountMicroUsd: 2_000,
        scope: snapshotScope,
        label: 'snapshot',
      });
      await ledger.settle(violator, 1_500);
      await ledger.release(other);
      await expect(
        ledger.reserve({ amountMicroUsd: 1, scope: snapshotScope, label: 'snapshot' }),
      ).rejects.toBeInstanceOf(SpendLimitReachedError);
      // A second violation on the same day does not alert the owner again.
      expect(alerter.alerts.map((alert) => alert.key)).toEqual(['bound-violation']);
    });
  });

  describe('a bound violation', () => {
    it('books the actual cost, blocks the budget and alerts the owner exactly once', async () => {
      const f = await fixture({ generation: 1_000_000n });
      const ledger = ledgerOf();
      const first = await ledger.reserve({ amountMicroUsd: 4_000, scope: f.scope(), label: 'a' });
      const second = await ledger.reserve({ amountMicroUsd: 4_000, scope: f.scope(), label: 'b' });
      await ledger.settle(first, 6_000);
      await ledger.settle(second, 9_000);
      expect(await committed(f)).toBe(15_000);
      await expect(
        ledger.reserve({ amountMicroUsd: 1, scope: f.scope(), label: 'c' }),
      ).rejects.toMatchObject({ limit: 'blocked' });
      expect(alerter.alerts).toHaveLength(1);
      expect(alerter.alerts[0]?.key).toBe('bound-violation');
      expect(await budgetRemaining(db.prisma, f.subscriptionId, PERIOD_START, 'generation')).toBe(
        0n,
      );
    });

    it('blocks only the kind that overshot', async () => {
      const f = await fixture({ 'weekly-runs': 1_000_000n, generation: 70_000n });
      const ledger = ledgerOf();
      const run = await runOf(f, 'weekly');
      const reservation = await ledger.reserve({
        amountMicroUsd: 1_000,
        scope: { kind: 'weekly-runs', runId: run.id },
        label: 'weekly',
      });
      await ledger.settle(reservation, 2_000);
      await ledger.reserve({ amountMicroUsd: 1_000, scope: f.scope(), label: 'gen' });
    });
  });

  it('stops a run on dollars before its request pool is used', async () => {
    // Five retries are allowed on paper, but real costs sit at their bounds and
    // the weekly budget runs out after three requests.
    const f = await fixture({ generation: 100_000n });
    const ledger = ledgerOf();
    let asked = 0;
    for (; asked < 8; asked += 1) {
      try {
        const reservation = await ledger.reserve({
          amountMicroUsd: 30_000,
          scope: f.scope(),
          label: 'answer',
        });
        await ledger.settle(reservation, 30_000);
      } catch (error) {
        expect(error).toMatchObject({ limit: 'budget' });
        break;
      }
    }
    expect(asked).toBe(3);
  });

  describe('a scan grant', () => {
    async function grantFixture(budgetMicroUsd: bigint) {
      const f = await fixture({ 'grant-scans': 5_000_000n });
      const account = await db.prisma.monitoredSite.findUniqueOrThrow({ where: { id: f.siteId } });
      const { scan } = await seedScan(db.prisma, {
        account: {
          accountId: f.accountId,
          siteProfileId: account.siteProfileId,
          domain: account.domain,
        },
        status: 'Completed',
        withPurchase: false,
      });
      const grant = await seedGrant(db.prisma, {
        accountId: f.accountId,
        monitoredSiteId: f.siteId,
        subscriptionId: f.subscriptionId,
        scanId: scan.id,
        billingPeriodStart: PERIOD_START,
        budgetMicroUsd,
      });
      return { f, grant };
    }

    it('draws on the grant and on the account budget, resolved from the grant id alone', async () => {
      const { f, grant } = await grantFixture(10_000n);
      const ledger = ledgerOf();
      const reservation = await ledger.reserve({
        amountMicroUsd: 4_000,
        scope: { kind: 'grant-scans', grantId: grant.id },
        label: 'scan',
      });
      expect(reservation.scope).toMatchObject({
        accountId: f.accountId,
        subscriptionId: f.subscriptionId,
        billingPeriodStart: PERIOD_START.toISOString(),
      });
      await ledger.settle(reservation, 2_500);
      const row = await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: grant.id } });
      expect(row.committedMicroUsd).toBe(2_500n);
      expect(await committed(f, 'grant-scans')).toBe(2_500);
    });

    it('a spend racing the erasure of the account waits for it instead of deadlocking with it', async () => {
      const { f, grant } = await grantFixture(10_000n);
      let locked!: () => void;
      const lockTaken = new Promise<void>((resolve) => (locked = resolve));
      // The erasure's own order: the account row first, then the grants, then the budgets.
      // The spend starts once the account is locked and before any row is deleted, so it
      // resolves its scope from rows that still exist and then has to wait for the lock.
      const erasure = db.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id" = ${f.accountId} FOR UPDATE`;
          locked();
          await sleep(600);
          await tx.monthlyScanGrant.deleteMany({ where: { accountId: f.accountId } });
          await sleep(200);
          await tx.monitoringBudget.deleteMany({ where: { accountId: f.accountId } });
        },
        { timeout: 20_000, maxWait: 10_000 },
      );
      await lockTaken;
      const spend = ledgerOf().reserve({
        amountMicroUsd: 4_000,
        scope: { kind: 'grant-scans', grantId: grant.id },
        label: 'scan',
      });
      const spendOutcome = spend.then(
        () => 'reserved',
        (error: unknown) => error,
      );

      const earlyOutcome = await Promise.race([spendOutcome, sleep(300).then(() => 'waiting')]);
      const [erased, spent] = await Promise.all([erasure.then(() => 'erased'), spendOutcome]);

      // It was still waiting for the account lock while the erasure held it.
      expect(earlyOutcome).toBe('waiting');
      expect(erased).toBe('erased');
      // The budget is gone by the time the spend gets its turn: refused as a spend, not a
      // deadlock (40P01), and nothing it took before the refusal stays committed.
      expect(spent).toBeInstanceOf(SpendLimitReachedError);
      expect(spent).toMatchObject({ limit: 'budget' });
      expect(await dayCommitted('2027-01-12')).toBe(0);
    });

    it("refuses what does not fit the grant's own budget even if the account has room", async () => {
      const { f, grant } = await grantFixture(5_000n);
      const ledger = ledgerOf();
      await expect(
        ledger.reserve({
          amountMicroUsd: 5_001,
          scope: { kind: 'grant-scans', grantId: grant.id },
          label: 'scan',
        }),
      ).rejects.toMatchObject({ limit: 'budget' });
      expect(await committed(f, 'grant-scans')).toBe(0);
    });

    it('refuses a void grant', async () => {
      const { grant } = await grantFixture(5_000n);
      await db.prisma.monthlyScanGrant.update({
        where: { id: grant.id },
        data: { status: 'void', voidedAt: new Date(NOW) },
      });
      await expect(
        ledgerOf().reserve({
          amountMicroUsd: 1_000,
          scope: { kind: 'grant-scans', grantId: grant.id },
          label: 'scan',
        }),
      ).rejects.toMatchObject({ limit: 'blocked' });
    });

    it.each(ENDED_ACCESS)('refuses a grant of a subscription that is %s', async (_name, change) => {
      const { f, grant } = await grantFixture(5_000n);
      await db.prisma.subscription.update({ where: { id: f.subscriptionId }, data: change });
      await expect(
        ledgerOf().reserve({
          amountMicroUsd: 1_000,
          scope: { kind: 'grant-scans', grantId: grant.id },
          label: 'scan',
        }),
      ).rejects.toMatchObject({ limit: 'blocked' });
      expect(await committed(f, 'grant-scans')).toBe(0);
    });

    it('draws the grant from the grant-scan pool whatever kind the caller names', async () => {
      const { f, grant } = await grantFixture(5_000n);
      const reservation = await ledgerOf().reserve({
        amountMicroUsd: 1_000,
        scope: { kind: 'weekly-runs', grantId: grant.id },
        label: 'scan',
      });
      expect(reservation.scope.kind).toBe('grant-scans');
      expect(await committed(f, 'grant-scans')).toBe(1_000);
    });
  });

  describe('a visibility run', () => {
    async function runFixture(tier: 'Monitor' | 'Pro', cadence: 'weekly' | 'monthly') {
      const f = await fixture({ 'weekly-runs': 100_000_000n, 'monthly-runs': 100_000_000n }, tier);
      const run = await runOf(f, cadence);
      return { f, run };
    }

    it("is bounded by the tier's run budget on top of the account budget", async () => {
      const { run } = await runFixture('Monitor', 'weekly');
      const ledger = ledgerOf();
      const scope: SpendScope = { kind: 'weekly-runs', runId: run.id };
      const bound = monitoringTiers().tiers.Monitor.weeklyRunBoundMicroUsd;
      await ledger.reserve({ amountMicroUsd: bound - 10, scope, label: 'answers' });
      await expect(
        ledger.reserve({ amountMicroUsd: 11, scope, label: 'one more' }),
      ).rejects.toMatchObject({ limit: 'budget' });
      const stored = await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.id } });
      expect(stored.costMicroUsd).toBe(bound - 10);
    });

    it('may not spend on a monthly run of a tier that has none', async () => {
      const { run } = await runFixture('Monitor', 'monthly');
      await expect(
        ledgerOf().reserve({
          amountMicroUsd: 1,
          scope: { kind: 'monthly-runs', runId: run.id },
          label: 'monthly',
        }),
      ).rejects.toBeInstanceOf(SpendLimitReachedError);
    });

    it('follows an upgrade at once: the run is bounded by the tier it has now', async () => {
      const { f, run } = await runFixture('Monitor', 'weekly');
      await db.prisma.subscription.update({
        where: { id: f.subscriptionId },
        data: { tier: 'Pro' },
      });
      const bound = monitoringTiers().tiers.Pro.weeklyRunBoundMicroUsd;
      await ledgerOf().reserve({
        amountMicroUsd: bound,
        scope: { kind: 'weekly-runs', runId: run.id },
        label: 'answers',
      });
    });

    it.each(ENDED_ACCESS)('refuses a run of a subscription that is %s', async (_name, change) => {
      const { f, run } = await runFixture('Pro', 'weekly');
      await db.prisma.subscription.update({ where: { id: f.subscriptionId }, data: change });
      await expect(
        ledgerOf().reserve({
          amountMicroUsd: 1_000,
          scope: { kind: 'weekly-runs', runId: run.id },
          label: 'answers',
        }),
      ).rejects.toMatchObject({ limit: 'blocked' });
      expect(await committed(f, 'weekly-runs')).toBe(0);
    });

    it('still lets a weekly run draw during the grace', async () => {
      const { f, run } = await runFixture('Pro', 'weekly');
      await db.prisma.subscription.update({
        where: { id: f.subscriptionId },
        data: { status: 'past_due', pastDueSince: new Date(Date.parse(NOW) - 2 * DAY_MS) },
      });
      await ledgerOf().reserve({
        amountMicroUsd: 1_000,
        scope: { kind: 'weekly-runs', runId: run.id },
        label: 'answers',
      });
      expect(await committed(f, 'weekly-runs')).toBe(1_000);
    });

    it("draws on the pool of the run's own cadence, not the one the caller names", async () => {
      const { f, run } = await runFixture('Pro', 'monthly');
      const reservation = await ledgerOf().reserve({
        amountMicroUsd: 1_000,
        scope: { kind: 'weekly-runs', runId: run.id },
        label: 'answers',
      });
      expect(reservation.scope.kind).toBe('monthly-runs');
      expect(await committed(f, 'monthly-runs')).toBe(1_000);
      expect(await committed(f, 'weekly-runs')).toBe(0);
    });

    it.each(['completed', 'partial', 'budget-stopped', 'failed', 'skipped'])(
      'refuses a run that is already %s',
      async (status) => {
        const { f, run } = await runFixture('Pro', 'weekly');
        await db.prisma.visibilityRun.update({ where: { id: run.id }, data: { status } });
        await expect(
          ledgerOf().reserve({
            amountMicroUsd: 1_000,
            scope: { kind: 'weekly-runs', runId: run.id },
            label: 'answers',
          }),
        ).rejects.toMatchObject({ limit: 'blocked' });
        expect(await committed(f, 'weekly-runs')).toBe(0);
      },
    );

    it('still draws for a deferred run, which is waiting for its money', async () => {
      const { run } = await runFixture('Pro', 'weekly');
      await db.prisma.visibilityRun.update({ where: { id: run.id }, data: { status: 'deferred' } });
      await ledgerOf().reserve({
        amountMicroUsd: 1_000,
        scope: { kind: 'weekly-runs', runId: run.id },
        label: 'answers',
      });
    });

    describe("the run's own cap (D-C35)", () => {
      /** The costliest answer of each cadence incl. its extraction: ChatGPT 13,100 + 650 and Claude 62,000 + 650. */
      const WEEKLY_COSTLIEST = 13_750;
      const MONTHLY_COSTLIEST = 62_650;

      it('is zero until the plan is written', async () => {
        const f = await fixture({ 'weekly-runs': 100_000_000n }, 'Pro');
        const run = await runOf(f, 'weekly', { plannedAnswers: 0, extraRequestsCap: 0 });
        await expect(
          ledgerOf().reserve({
            amountMicroUsd: 1,
            scope: { kind: 'weekly-runs', runId: run.id },
            label: 'before the plan',
          }),
        ).rejects.toMatchObject({ limit: 'budget' });
        expect(await committed(f, 'weekly-runs')).toBe(0);
        expect(await dayCommitted('2027-01-12')).toBe(0);
      });

      it.each([
        ['weekly', WEEKLY_COSTLIEST],
        ['monthly', MONTHLY_COSTLIEST],
      ] as const)(
        'cannot exceed (planned + extra) x the costliest %s answer, whatever is reserved',
        async (cadence, costliest) => {
          const f = await fixture({ 'weekly-runs': 100_000_000n, 'monthly-runs': 100_000_000n });
          const run = await runOf(f, cadence, { plannedAnswers: 2, extraRequestsCap: 1 });
          const ledger = ledgerOf();
          const scope: SpendScope = { kind: `${cadence}-runs`, runId: run.id };
          for (let call = 0; call < 3; call += 1) {
            await ledger.reserve({ amountMicroUsd: costliest, scope, label: 'answer' });
          }
          await expect(
            ledger.reserve({ amountMicroUsd: 1, scope, label: 'one more' }),
          ).rejects.toMatchObject({ limit: 'budget' });
          const stored = await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.id } });
          expect(stored.costMicroUsd).toBe(3 * costliest);
        },
      );

      it('never lets three site runs of one week, reserving together, sum above the weekly bound', async () => {
        const f = await fixture({ 'weekly-runs': 100_000_000n }, 'Pro');
        const bound = monitoringTiers().tiers.Pro.weeklyRunBoundMicroUsd;
        const siteIds = [f.siteId, await addSite(f), await addSite(f)];
        // Each run's own plan (150 + 30 answers) would allow more than the bound alone.
        const runs = await Promise.all(
          siteIds.map((siteId) =>
            runOf(f, 'weekly', { siteId, plannedAnswers: 150, extraRequestsCap: 30 }),
          ),
        );
        expect(180 * WEEKLY_COSTLIEST).toBeGreaterThan(bound);
        const ledger = ledgerOf();
        const outcomes = await Promise.allSettled(
          runs.flatMap((run) =>
            Array.from({ length: 70 }, () =>
              ledger.reserve({
                amountMicroUsd: 13_100,
                scope: { kind: 'weekly-runs', runId: run.id },
                label: 'answer',
              }),
            ),
          ),
        );
        const refused = outcomes.filter((outcome) => outcome.status === 'rejected');
        for (const outcome of refused) {
          expect((outcome as PromiseRejectedResult).reason).toMatchObject({ limit: 'budget' });
        }
        const stored = await db.prisma.visibilityRun.findMany({
          where: { id: { in: runs.map((r) => r.id) } },
        });
        const total = stored.reduce((sum, run) => sum + run.costMicroUsd, 0);
        expect(total).toBeLessThanOrEqual(bound);
        // The bound is filled to within one reservation: the first runs to come took it.
        expect(total).toBeGreaterThan(bound - 13_100);
        expect(refused.length).toBeGreaterThan(0);
        expect(await committed(f, 'weekly-runs')).toBe(total);
      }, 30_000);

      it('leaves a site run what the account bound has left after the other runs of the week', async () => {
        const f = await fixture({ 'weekly-runs': 100_000_000n }, 'Monitor');
        const bound = monitoringTiers().tiers.Monitor.weeklyRunBoundMicroUsd;
        const first = await runOf(f, 'weekly');
        const second = await runOf(f, 'weekly', { siteId: await addSite(f) });
        const ledger = ledgerOf();
        await ledger.reserve({
          amountMicroUsd: bound - 1_000,
          scope: { kind: 'weekly-runs', runId: first.id },
          label: 'the first site',
        });
        await expect(
          ledger.reserve({
            amountMicroUsd: 1_001,
            scope: { kind: 'weekly-runs', runId: second.id },
            label: 'the second site',
          }),
        ).rejects.toMatchObject({ limit: 'budget' });
        await ledger.reserve({
          amountMicroUsd: 1_000,
          scope: { kind: 'weekly-runs', runId: second.id },
          label: 'the second site',
        });
      });

      it('does not count the runs of another week or another account against it', async () => {
        const f = await fixture({ 'weekly-runs': 100_000_000n }, 'Monitor');
        const bound = monitoringTiers().tiers.Monitor.weeklyRunBoundMicroUsd;
        const other = await fixture({ 'weekly-runs': 100_000_000n }, 'Monitor');
        const otherAccountRun = await runOf(other, 'weekly');
        const otherWeek = await db.prisma.visibilityRun.create({
          data: {
            monitoredSiteId: f.siteId,
            accountId: f.accountId,
            subscriptionId: f.subscriptionId,
            cadence: 'weekly',
            periodKey: '2027-W01',
            billingPeriodStart: PERIOD_START,
            scheduledFor: new Date(NOW),
            plannedAnswers: 1_000,
            extraRequestsCap: 100,
          },
        });
        const ledger = ledgerOf();
        await ledger.reserve({
          amountMicroUsd: bound,
          scope: { kind: 'weekly-runs', runId: otherAccountRun.id },
          label: 'another account',
        });
        await ledger.reserve({
          amountMicroUsd: bound,
          scope: { kind: 'weekly-runs', runId: otherWeek.id },
          label: 'last week',
        });
        const thisWeek = await runOf(f, 'weekly');
        await ledger.reserve({
          amountMicroUsd: bound,
          scope: { kind: 'weekly-runs', runId: thisWeek.id },
          label: 'this week',
        });
      });
    });
  });
});
