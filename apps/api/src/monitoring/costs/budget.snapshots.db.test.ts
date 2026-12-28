// The database ledger on PostgreSQL: snapshot scopes and their sub-cap, bound violations
// and scan grants. The shared contract and the account lock are in budget.db.test.ts.

import { SpendLimitReachedError, type SpendScope } from '@fluxradar/ai';
import { describe, expect, it } from 'vitest';

import { seedGrant } from '../../test-utils/monitoring-seed.ts';
import { seedScan, type TestDb } from '../../test-utils/test-db.ts';
import { budgetRemaining } from './budget.ts';
import {
  ENDED_ACCESS,
  NOW,
  PERIOD_START,
  alerter,
  committed,
  dayCommitted,
  fixture,
  ledgerOf,
  runOf,
  sleep,
  useBudgetDb,
} from './budget-test-support.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useBudgetDb();

/** The test database, with each of the ledger's transactions in a session set to Kyiv. */
function inKyivSessions(): TestDb['prisma'] {
  const { prisma } = db;
  const run = (work: Parameters<typeof prisma.$transaction>[0], options?: object) =>
    prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Europe/Kyiv'`;
      return (work as unknown as (client: typeof tx) => Promise<unknown>)(tx);
    }, options);
  return new Proxy(prisma, {
    get: (target, key) => (key === '$transaction' ? run : Reflect.get(target, key)),
  });
}

/** When each counter of the service day was last written, as the database holds it. */
async function dayWrites(): Promise<Record<string, string>> {
  const rows = await db.prisma.serviceBudgetDay.findMany();
  return Object.fromEntries(rows.map((row) => [row.kind, row.updatedAt.toISOString()]));
}

describe('DbSpendLedger', () => {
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
        blockedCause: 'invalid-scope',
        message: expect.stringContaining('snapshot scope names no account'),
      });
      expect(await dayCommitted('2027-01-12', 'snapshot')).toBe(0);
      expect(await dayCommitted('2027-01-12', 'all')).toBe(0);
    });
  });

  // The columns hold UTC without a zone: a bound Date read in the session's zone matches no
  // budget row, and one written from it lands hours away.
  describe('on a database set to another time zone', () => {
    const at = new Date(NOW).toISOString();

    it('finds the period budget, settles and blocks it, at the same instants', async () => {
      const f = await fixture({ generation: 1_000_000n });
      const ledger = ledgerOf({ prisma: inKyivSessions() });
      const reserve = () =>
        ledger.reserve({ amountMicroUsd: 4_000, scope: f.scope(), label: 'answer' });
      const budget = () =>
        db.prisma.monitoringBudget.findFirstOrThrow({
          where: { subscriptionId: f.subscriptionId, kind: 'generation' },
        });

      const within = await reserve();
      expect((await budget()).updatedAt.toISOString()).toBe(at);
      expect(await dayWrites()).toEqual({ all: at });

      // Within the bound first: nothing rewrites these rows after the settlement.
      await ledger.settle(within, 3_000);
      expect((await budget()).updatedAt.toISOString()).toBe(at);
      expect(await dayWrites()).toEqual({ all: at });

      expect(await ledger.settle(await reserve(), 6_000)).toEqual({ boundViolation: true });
      expect(await committed(f)).toBe(9_000);
      expect(await budget()).toMatchObject({
        boundViolationAt: new Date(NOW),
        updatedAt: new Date(NOW),
      });
    });

    it('writes the snapshot day at the same instants', async () => {
      const ledger = ledgerOf({ prisma: inKyivSessions() });
      const reserve = () =>
        ledger.reserve({ amountMicroUsd: 1_000, scope: { kind: 'snapshot' }, label: 'snapshot' });

      const within = await reserve();
      expect(await dayWrites()).toEqual({ all: at, snapshot: at });

      await ledger.settle(within, 900);
      expect(await dayWrites()).toEqual({ all: at, snapshot: at });

      await ledger.settle(await reserve(), 1_500);
      expect(await dayWrites()).toEqual({ all: at, snapshot: at });
      expect(await dayCommitted('2027-01-12', 'snapshot')).toBe(2_400);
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
      ).rejects.toMatchObject({
        limit: 'blocked',
        blockedCause: 'bound-violation',
      });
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
      ).rejects.toMatchObject({
        limit: 'blocked',
        blockedCause: 'void-grant',
      });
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
      ).rejects.toMatchObject({
        limit: 'blocked',
        blockedCause: 'no-access',
      });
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
});
