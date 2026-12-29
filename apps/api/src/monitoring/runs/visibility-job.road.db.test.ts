// The visibility-run handler on the whole road: fake engines, the limiter and the
// database ledger, to see the money add up.

import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { createVisibilityEngines } from '../ai-factory.ts';
import { DEFAULT_MONITORING_MODELS, monitoringPrices } from '../config.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import { checkEngineBounds } from './engine-requests.ts';
import type { EngineAnswer, VisibilityEngines } from './engines.ts';
import { fakeScript, type FakeEngineScript } from './fake-engines.ts';
import type { TestDb } from '../../test-utils/test-db.ts';
import {
  advancingSleep,
  answersOf,
  clock,
  contextOf,
  runHandler,
  runOf,
  storedRun,
  tiers,
  useRunDb,
} from './visibility-job-harness.ts';
import { seedQuestions, seedRunWorld } from './test-support.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useRunDb();

describe('the whole road on fake engines', () => {
  async function road(prisma: PrismaClient) {
    const ledgerCalls: string[] = [];
    let openTransactions = 0;
    const counted = new Proxy(prisma, {
      get(target, property, receiver) {
        if (property === '$transaction') {
          return (...args: unknown[]) => {
            openTransactions += 1;
            const outcome = (target.$transaction as (...a: unknown[]) => Promise<unknown>)(...args);
            return outcome.finally(() => {
              openTransactions -= 1;
            });
          };
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const alerter = new RecordingOwnerAlerter();
    const real = new DbSpendLedger({
      prisma,
      now: clock.now,
      dailyCapMicroUsd: 1_000_000_000,
      snapshotDailyCapMicroUsd: 1_000_000_000,
      alerter,
      graceDays: 7,
      tiers,
      runAnswerBounds: (() => {
        const bounds = checkEngineBounds({
          models: DEFAULT_MONITORING_MODELS,
          tiers,
          prices: createPriceTable(monitoringPrices().models),
        });
        return { weekly: bounds.costliestWeekly, monthly: bounds.costliestMonthly };
      })(),
    });
    const watched = {
      reserve: async (...args: Parameters<typeof real.reserve>) => {
        ledgerCalls.push(`reserve@${String(openTransactions)}`);
        return real.reserve(...args);
      },
      settle: async (...args: Parameters<typeof real.settle>) => {
        ledgerCalls.push(`settle@${String(openTransactions)}`);
        return real.settle(...args);
      },
      release: async (...args: Parameters<typeof real.release>) => {
        ledgerCalls.push(`release@${String(openTransactions)}`);
        return real.release(...args);
      },
    } as unknown as DbSpendLedger;
    const limiter = providerRateLimiter(tiers, clock.now, advancingSleep);
    const engines = createVisibilityEngines({
      prisma,
      mode: 'fake',
      models: DEFAULT_MONITORING_MODELS,
      limiter,
      ledger: watched,
      fakeScript: fakeScript('steady'),
      logger: silentLogger,
    });
    return {
      context: { ...contextOf(engines, { prisma: counted, alerter }), ledger: watched },
      ledgerCalls,
      transactionsOpened: () => openTransactions,
    };
  }

  it('asks, settles and sums within the weekly bound, without a ledger call inside a transaction', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 6 });
    const run = await runOf(world);
    const { context, ledgerCalls, transactionsOpened } = await road(db.prisma);
    expect(await runHandler(run, context)).toEqual({ outcome: 'done' });

    const stored = await storedRun(run.id);
    expect(stored.status).toBe('completed');
    expect(stored.completedAnswers).toBe(18);
    const answers = await answersOf(run.id);
    expect(answers).toHaveLength(18);
    expect(answers.every((row) => row.status === 'ok' && row.costMicroUsd > 0)).toBe(true);
    // The run's counter holds what was settled; the budget never went over the bound.
    expect(stored.costMicroUsd).toBeGreaterThan(0);
    expect(stored.costMicroUsd).toBeLessThanOrEqual(tiers.tiers.Monitor.weeklyRunBoundMicroUsd);
    const budget = await db.prisma.monitoringBudget.findFirstOrThrow({
      where: { accountId: world.accountId, kind: 'weekly-runs' },
    });
    expect(budget.committedMicroUsd).toBe(BigInt(stored.costMicroUsd));
    expect(ledgerCalls.length).toBeGreaterThan(0);
    expect(ledgerCalls.every((call) => call.endsWith('@0'))).toBe(true);
    expect(transactionsOpened()).toBe(0);
  });

  it('does not retry a provider 4xx on the real road: one call, one row, nothing billed (D-C52)', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2 });
    const run = await runOf(world);
    const { context } = await road(db.prisma);
    const rejecting: FakeEngineScript = {
      ...fakeScript('steady'),
      failures: { chatgpt: { preBilling: 0, maybeBilled: 0, refused: 0, rejected: 1 } },
    };
    const engines = createVisibilityEngines({
      prisma: db.prisma,
      mode: 'fake',
      models: DEFAULT_MONITORING_MODELS,
      limiter: providerRateLimiter(tiers, clock.now, advancingSleep),
      ledger: context.ledger,
      fakeScript: rejecting,
      logger: silentLogger,
    });
    const sent: EngineAnswer[] = [];
    const watched: VisibilityEngines = {
      ask: async (engine, input) => {
        const answered = await engines.ask(engine, input);
        sent.push(answered);
        return answered;
      },
      extract: (input) => engines.extract(input),
    };
    await runHandler(run, { ...context, engines: watched });

    const rejected = sent.filter((reply) => reply.engine === 'chatgpt');
    expect(rejected).toHaveLength(2);
    expect(
      rejected.every((reply) => reply.rejectedByProvider === true && reply.costMicroUsd === 0),
    ).toBe(true);
    const rows = (await answersOf(run.id)).filter((row) => row.engine === 'chatgpt');
    expect(rows.map((row) => [row.attempt, row.status, row.costMicroUsd])).toEqual([
      [1, 'failed', 0],
      [1, 'failed', 0],
    ]);
    // The other engines were asked and kept; the run ends partial, with no extra request spent.
    const stored = await storedRun(run.id);
    expect(stored.status).toBe('partial');
    expect(stored.extraRequestsUsed).toBe(0);
    expect((await answersOf(run.id)).filter((row) => row.status === 'ok')).toHaveLength(4);
  });

  it('settles a run of failures on the same road without losing the money counters', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 10, priority: 10 });
    const run = await runOf(world);
    const { context } = await road(db.prisma);
    const failing = createVisibilityEngines({
      prisma: db.prisma,
      mode: 'fake',
      models: DEFAULT_MONITORING_MODELS,
      limiter: providerRateLimiter(tiers, clock.now, advancingSleep),
      ledger: context.ledger,
      fakeScript: fakeScript('failures'),
      logger: silentLogger,
    });
    await runHandler(run, { ...context, engines: failing });
    const stored = await storedRun(run.id);
    expect(['completed', 'partial']).toContain(stored.status);
    expect(stored.completedAnswers).toBeLessThanOrEqual(stored.plannedAnswers);
    expect(stored.extraRequestsUsed).toBeLessThanOrEqual(stored.extraRequestsCap);
    const rows = await answersOf(run.id);
    const perItem = new Map<string, number>();
    for (const row of rows) {
      const key = `${row.questionId}:${row.engine}`;
      perItem.set(key, (perItem.get(key) ?? 0) + 1);
    }
    expect(Math.max(...perItem.values())).toBeLessThanOrEqual(3);
  });
});
