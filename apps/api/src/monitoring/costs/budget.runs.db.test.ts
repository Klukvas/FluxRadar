// The database ledger on PostgreSQL: what a visibility run may reserve (D-C35) and how
// its counters, caps and budgets interact.

import { SpendLimitReachedError, type SpendScope } from '@fluxradar/ai';
import { describe, expect, it } from 'vitest';

import { type TestDb } from '../../test-utils/test-db.ts';
import { monitoringTiers } from '../config.ts';
import {
  ENDED_ACCESS,
  DAY_MS,
  NOW,
  PERIOD_START,
  addSite,
  committed,
  dayCommitted,
  fixture,
  ledgerOf,
  runOf,
  useBudgetDb,
} from './budget-test-support.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useBudgetDb();

describe('DbSpendLedger', () => {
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
      ).rejects.toMatchObject({
        limit: 'blocked',
        blockedCause: 'no-access',
      });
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
        ).rejects.toMatchObject({
          limit: 'blocked',
          blockedCause: 'finished-run',
        });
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
