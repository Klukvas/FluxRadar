// The visibility-run handler on PostgreSQL: no provider call without a claimed slot,
// whatever lease is lost and however many workers are on one run (D-C38, D-C52, L1).

import { describe, expect, it, vi } from 'vitest';

import type { TestDb } from '../../test-utils/test-db.ts';
import {
  contextOf,
  failedFree,
  mentions,
  proWorld,
  runHandler,
  runOf,
  ScriptedEngines,
  storedRun,
  useRunDb,
} from './visibility-job-harness.ts';
import { seedQuestions, seedRunWorld } from './test-support.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useRunDb();

describe('the first-call slots of a run', () => {
  it('never asks more first calls than the plan after a lost lease left slots claimed', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 3 });
    const run = await runOf(world);
    // A worker that died between claiming slots and writing the answers leaves them claimed.
    await db.prisma.visibilityRun.update({
      where: { id: run.id },
      data: { status: 'running', plannedAnswers: 9, extraRequestsCap: 0, completedAnswers: 7 },
    });
    const engines = new ScriptedEngines((call) => mentions(call.engine, true));
    await runHandler(run, contextOf(engines));

    expect(engines.asked).toHaveLength(2);
    const stored = await storedRun(run.id);
    expect(stored.completedAnswers).toBe(9);
    expect(stored.plannedAnswers).toBe(9);
  });

  it('never asks more than the plan and its pool when two workers run on one run', async () => {
    const { world } = await proWorld(5);
    const run = await runOf(world);
    const first = new ScriptedEngines((call) => mentions(call.engine, true));
    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    await Promise.all([runHandler(run, contextOf(first)), runHandler(run, contextOf(second))]);

    const stored = await storedRun(run.id);
    expect(stored.plannedAnswers).toBe(15);
    expect(first.asked.length + second.asked.length).toBeLessThanOrEqual(
      stored.plannedAnswers + stored.extraRequestsCap,
    );
    expect(stored.completedAnswers).toBeLessThanOrEqual(stored.plannedAnswers);
  });
});

describe('a retry after a failure that cost nothing', () => {
  it('holds a slot like every call: a second worker cannot pay for the same plan twice', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 3 });
    const run = await runOf(world);
    let paidCalls = 0;
    const callsOfItem = new Map<string, number>();
    const respond =
      (waitsBeforeRetry: Promise<void> | null) =>
      async (call: {
        engine: 'chatgpt' | 'perplexity' | 'gemini' | 'claude';
        questionId: string;
        attempt: number;
      }) => {
        const key = `${call.questionId}:${call.engine}`;
        callsOfItem.set(key, (callsOfItem.get(key) ?? 0) + 1);
        if (call.attempt === 1) return failedFree(call.engine);
        await waitsBeforeRetry;
        paidCalls += 1;
        return mentions(call.engine, true);
      };

    // Worker A fails every first call free and stops at the gate with its first retries.
    let openGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const workerA = new ScriptedEngines(respond(gate));
    const workerB = new ScriptedEngines(respond(null));
    const firstWorker = runHandler(run, contextOf(workerA));
    await vi.waitFor(() => expect(workerA.asked.some((call) => call.attempt === 2)).toBe(true));
    // Worker B takes over the run (A's lease was lost) and retries what A failed.
    await runHandler(run, contextOf(workerB));
    openGate();
    await firstWorker;

    const stored = await storedRun(run.id);
    expect(stored.plannedAnswers).toBe(9);
    expect(stored.extraRequestsCap).toBe(0);
    expect(paidCalls).toBeLessThanOrEqual(stored.plannedAnswers + stored.extraRequestsCap);
    expect(Math.max(...callsOfItem.values())).toBeLessThanOrEqual(3);
    expect(stored.completedAnswers).toBeLessThanOrEqual(stored.plannedAnswers);
    expect(stored.extraRequestsUsed).toBe(0);
  });
});
