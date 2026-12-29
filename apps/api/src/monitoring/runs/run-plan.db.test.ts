// What a run plans, on PostgreSQL: which questions on which engines, how many extra
// requests the pool allows, and that the plan is written once.

import type { MonitoredQuestion } from '@prisma/client';
import type { MonitoringEngine, SubscriptionTier } from '@fluxradar/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { monitoringTiers } from '../config.ts';
import { buildRunPlan, poolSize, type RunPlan } from './run-plan.ts';
import { claimRun, writePlan } from './run-store.ts';
import {
  ALL_PROVIDERS,
  MONTHLY_PERIOD_KEY,
  WEEKLY_PERIOD_KEY,
  seedQuestions,
  seedRun,
  seedRunWorld,
  type RunWorld,
} from './test-support.ts';

let db: TestDb;
const tiers = monitoringTiers();
const STARTED = new Date('2027-01-12T10:00:00Z');

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await db.cleanup();
});

beforeEach(async () => {
  await db.prisma.visibilityResult.deleteMany();
  await db.prisma.visibilityRun.deleteMany();
});

function plan(
  world: RunWorld,
  siteIndex: number,
  options: {
    readonly cadence?: 'weekly' | 'monthly';
    readonly periodKey?: string;
    readonly providers?: readonly string[];
    readonly startedAt?: Date;
  } = {},
): Promise<RunPlan> {
  const cadence = options.cadence ?? 'weekly';
  return buildRunPlan({
    prisma: db.prisma,
    run: {
      accountId: world.accountId,
      monitoredSiteId: world.sites[siteIndex]!.id,
      cadence,
      periodKey:
        options.periodKey ?? (cadence === 'weekly' ? WEEKLY_PERIOD_KEY : MONTHLY_PERIOD_KEY),
      startedAt: options.startedAt ?? STARTED,
    },
    tier: tiers.tiers[world.tier],
    pools: tiers.pools,
    consentedProviders: options.providers ?? ALL_PROVIDERS,
  });
}

function questionsOn(result: RunPlan, engine: MonitoringEngine): string[] {
  return result.items.filter((item) => item.engine === engine).map((item) => item.questionId);
}

function distinctQuestions(result: RunPlan): string[] {
  return [...new Set(result.items.map((item) => item.questionId))];
}

describe('the weekly question set (D-C37)', () => {
  it('asks all 25 questions of a Monitor site on three engines', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    // Priority or not makes no difference when the tier's weekly count covers its limit.
    await seedQuestions(db.prisma, world.sites[0]!, { count: 25, priority: 10 });
    const result = await plan(world, 0);
    expect(result.plannedAnswers).toBe(75);
    expect(distinctQuestions(result)).toHaveLength(25);
    expect(result.plannedQuestions).toBe(25);
    expect(new Set(result.items.map((item) => item.engine))).toEqual(
      new Set(['chatgpt', 'perplexity', 'gemini']),
    );
    expect(result.extraRequestsCap).toBe(tiers.tiers.Monitor.weeklyRetryPoolAnswers);
  });

  it('asks the 50 priority questions of a Pro site, not the others', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro' });
    const priority = await seedQuestions(db.prisma, world.sites[0]!, { count: 50, priority: 50 });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 30 });
    const result = await plan(world, 0);
    expect(new Set(distinctQuestions(result))).toEqual(new Set(priority.map((q) => q.id)));
    expect(result.plannedAnswers).toBe(tiers.tiers.Pro.plannedWeeklyAnswers);
    expect(result.extraRequestsCap).toBe(tiers.tiers.Pro.weeklyRetryPoolAnswers);
  });

  it('keeps the order of priority rank, then creation, and numbers the questions', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro' });
    const questions = await seedQuestions(db.prisma, world.sites[0]!, { count: 4, priority: 4 });
    const result = await plan(world, 0);
    expect(distinctQuestions(result)).toEqual(questions.map((q) => q.id));
    expect(result.items.map((item) => item.sequence)).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4]);
    expect(result.items.slice(0, 3).map((item) => item.engine)).toEqual([
      'chatgpt',
      'perplexity',
      'gemini',
    ]);
  });

  it('leaves out paused and disabled questions', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    const active = await seedQuestions(db.prisma, world.sites[0]!, { count: 3 });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2, status: 'paused' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2, status: 'disabled' });
    expect(new Set(distinctQuestions(await plan(world, 0)))).toEqual(
      new Set(active.map((q) => q.id)),
    );
  });

  it('never plans a question of another site or another account', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro', siteCount: 2 });
    const own = await seedQuestions(db.prisma, world.sites[0]!, { count: 2, priority: 2 });
    await seedQuestions(db.prisma, world.sites[1]!, { count: 2, priority: 2 });
    const stranger = await seedRunWorld(db.prisma, { tier: 'Pro' });
    // A row that names the site of this run but another account is not this run's question.
    await db.prisma.monitoredQuestion.create({
      data: {
        monitoredSiteId: world.sites[0]!.id,
        accountId: stranger.accountId,
        text: 'A question that is not ours',
        normalizedHash: 'foreign',
        language: 'en',
        source: 'manual',
        isPriority: true,
        priorityRank: 1,
      },
    });
    expect(new Set(distinctQuestions(await plan(world, 0)))).toEqual(new Set(own.map((q) => q.id)));
  });

  it('leaves a question added after the run started to the next run', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2 });
    await seedQuestions(db.prisma, world.sites[0]!, {
      count: 1,
      createdFrom: new Date('2027-01-13T00:00:00Z'),
    });
    expect(distinctQuestions(await plan(world, 0))).toHaveLength(2);
  });
});

describe('consent', () => {
  it('does not plan an engine whose provider the customer did not consent to', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro', siteCount: 1 });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 12, priority: 6 });
    const weekly = await plan(world, 0, { providers: ['openai', 'google'] });
    expect(new Set(weekly.items.map((item) => item.engine))).toEqual(
      new Set(['chatgpt', 'gemini']),
    );
    const monthly = await plan(world, 0, { cadence: 'monthly', providers: ['openai'] });
    expect(new Set(monthly.items.map((item) => item.engine))).toEqual(new Set(['chatgpt']));
    // The priority questions are only asked on Claude, so a run that cannot ask Claude does not plan them.
    expect(monthly.plannedQuestions).toBe(distinctQuestions(monthly).length);
    expect(monthly.plannedQuestions).toBe(6);
  });

  it('plans nothing when no provider is consented', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 3 });
    const result = await plan(world, 0, { providers: [] });
    expect(result).toEqual({
      items: [],
      plannedAnswers: 0,
      plannedQuestions: 0,
      extraRequestsCap: 0,
    });
  });
});

describe('the pools (D-C36)', () => {
  it('rounds down per site and per engine', async () => {
    expect([poolSize(0.2, 7), poolSize(0.2, 4), poolSize(0.2, 15), poolSize(0.1, 30)]).toEqual([
      1, 0, 3, 3,
    ]);
    const world = await seedRunWorld(db.prisma, { tier: 'Pro', siteCount: 2 });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 7, priority: 7 });
    await seedQuestions(db.prisma, world.sites[1]!, { count: 4, priority: 4 });
    // 7 questions: floor(1.4) = 1 on each of three engines; 4 questions: floor(0.8) = 0.
    expect((await plan(world, 0)).extraRequestsCap).toBe(3);
    expect((await plan(world, 1)).extraRequestsCap).toBe(0);
  });

  it('gives the monthly rotation and Claude each their own 10%', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 25, priority: 10 });
    const monthly = await plan(world, 0, { cadence: 'monthly' });
    // 15 rotation questions on three engines: floor(1.5) = 1 each; 10 on Claude: floor(1.0) = 1.
    expect(questionsOn(monthly, 'chatgpt')).toHaveLength(15);
    expect(questionsOn(monthly, 'claude')).toHaveLength(10);
    // 15 + 10 questions on four engines: 25 questions, 55 items.
    expect(monthly.plannedAnswers).toBe(15 * 3 + 10);
    expect(monthly.plannedQuestions).toBe(25);
    expect(monthly.extraRequestsCap).toBe(3 + 1);
  });
});

describe('the monthly rotation (D-C37)', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  async function seedHistory(
    world: RunWorld,
    asked: readonly { question: MonitoredQuestion; siteIndex: number; daysAgo: number }[],
    periodKey: string,
  ) {
    const runs = new Map<number, string>();
    for (const entry of asked) {
      if (!runs.has(entry.siteIndex)) {
        runs.set(
          entry.siteIndex,
          (
            await seedRun(db.prisma, world, world.sites[entry.siteIndex]!, {
              cadence: 'monthly',
              periodKey,
              status: 'completed',
            })
          ).id,
        );
      }
      await db.prisma.visibilityResult.create({
        data: {
          runId: runs.get(entry.siteIndex)!,
          questionId: entry.question.id,
          monitoredSiteId: world.sites[entry.siteIndex]!.id,
          engine: 'chatgpt',
          cadence: 'monthly',
          periodKey,
          confirmation: 'single',
          mentioned: false,
          modelId: 'm',
          createdAt: new Date(STARTED.getTime() - entry.daysAgo * DAY_MS),
        },
      });
    }
  }

  it('asks 50 questions for the whole account, never-asked first, then the longest ago', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro', siteCount: 2 });
    const first = await seedQuestions(db.prisma, world.sites[0]!, { count: 40 });
    const second = await seedQuestions(db.prisma, world.sites[1]!, { count: 40 });
    // 50 of the 80 were asked last month, the oldest being the first site's first questions.
    const everyone = [
      ...first.map((question) => ({ question, siteIndex: 0 })),
      ...second.map((question) => ({ question, siteIndex: 1 })),
    ];
    const asked = everyone.slice(0, 50).map((entry, index) => ({ ...entry, daysAgo: 60 - index }));
    await seedHistory(world, asked, 'sm-2026-12-10');

    const planned = new Set([
      ...distinctQuestions(await plan(world, 0, { cadence: 'monthly' })),
      ...distinctQuestions(await plan(world, 1, { cadence: 'monthly' })),
    ]);
    const neverAsked = everyone.slice(50).map((entry) => entry.question.id);
    const oldestAsked = everyone.slice(0, 20).map((entry) => entry.question.id);
    expect(planned.size).toBe(tiers.tiers.Pro.monthlyRotationQuestions);
    expect(planned).toEqual(new Set([...neverAsked, ...oldestAsked]));
  });

  it('covers every question over the months, because this month moves the asked ones to the back', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro' });
    const questions = await seedQuestions(db.prisma, world.sites[0]!, { count: 75 });
    const month1 = new Set(distinctQuestions(await plan(world, 0, { cadence: 'monthly' })));
    expect(month1.size).toBe(50);
    await seedHistory(
      world,
      questions
        .filter((question) => month1.has(question.id))
        .map((question) => ({ question, siteIndex: 0, daysAgo: 30 })),
      'sm-2026-12-10',
    );
    const month2 = new Set(
      distinctQuestions(await plan(world, 0, { cadence: 'monthly', periodKey: 'sm-2027-02-10' })),
    );
    expect(month2.size).toBe(50);
    // The 25 never-asked come first; the rest are the oldest of the asked.
    const never = questions.filter((question) => !month1.has(question.id));
    expect(never.every((question) => month2.has(question.id))).toBe(true);
    expect(new Set([...month1, ...month2]).size).toBe(75);
  });

  it("ignores the run's own period when it ranks, so a resumed run plans the same questions", async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro' });
    const questions = await seedQuestions(db.prisma, world.sites[0]!, { count: 70 });
    const before = distinctQuestions(await plan(world, 0, { cadence: 'monthly' }));
    // Half-way through the run, results of this very month exist.
    await seedHistory(
      world,
      before.slice(0, 20).map((id) => ({
        question: questions.find((question) => question.id === id)!,
        siteIndex: 0,
        daysAgo: 0,
      })),
      MONTHLY_PERIOD_KEY,
    );
    expect(distinctQuestions(await plan(world, 0, { cadence: 'monthly' }))).toEqual(before);
  });

  it('gives Claude the account’s first 25 priority questions, shared out among its sites', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro', siteCount: 3 });
    const bySite = await Promise.all(
      world.sites.map((site) => seedQuestions(db.prisma, site, { count: 10, priority: 10 })),
    );
    const ordered = bySite
      .flat()
      .sort(
        (a, b) =>
          a.priorityRank - b.priorityRank ||
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      )
      .slice(0, tiers.tiers.Pro.claudeQuestions);
    for (const [index, site] of world.sites.entries()) {
      const claude = questionsOn(await plan(world, index, { cadence: 'monthly' }), 'claude');
      const expected = ordered.filter((q) => q.monitoredSiteId === site.id).map((q) => q.id);
      expect(claude).toEqual(expected);
    }
    const total = (
      await Promise.all(
        world.sites.map(async (_site, index) =>
          questionsOn(await plan(world, index, { cadence: 'monthly' }), 'claude'),
        ),
      )
    ).flat();
    expect(total).toHaveLength(25);
  });

  it('plans neither rotation nor Claude for a tier that has none', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' as SubscriptionTier });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 10, priority: 5 });
    expect((await plan(world, 0, { cadence: 'monthly' })).items).toEqual([]);
  });

  it('does not plan the questions of a paused site', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro', siteCount: 2 });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 5 });
    await seedQuestions(db.prisma, world.sites[1]!, { count: 5, priority: 5 });
    await db.prisma.monitoredSite.update({
      where: { id: world.sites[1]!.id },
      data: { status: 'paused' },
    });
    const result = await plan(world, 0, { cadence: 'monthly' });
    expect(distinctQuestions(result)).toHaveLength(5);
    expect(questionsOn(result, 'claude')).toEqual([]);
  });
});

describe('writing the plan', () => {
  it('is a compare-and-set: a second writer changes nothing', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    const run = await seedRun(db.prisma, world, world.sites[0]!);
    expect(
      await writePlan(db.prisma, run.id, {
        plannedAnswers: 12,
        plannedQuestions: 4,
        extraRequestsCap: 2,
      }),
    ).toBe(true);
    expect(
      await writePlan(db.prisma, run.id, {
        plannedAnswers: 99,
        plannedQuestions: 33,
        extraRequestsCap: 40,
      }),
    ).toBe(false);
    const stored = await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.id } });
    expect([stored.plannedAnswers, stored.plannedQuestions, stored.extraRequestsCap]).toEqual([
      12, 4, 2,
    ]);
  });

  it('is never raised by two writers racing', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    const run = await seedRun(db.prisma, world, world.sites[0]!);
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, (_unused, index) =>
        writePlan(db.prisma, run.id, {
          plannedAnswers: 10 + index,
          plannedQuestions: 5 + index,
          extraRequestsCap: index,
        }),
      ),
    );
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    const stored = await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(stored.plannedAnswers - 10).toBe(stored.extraRequestsCap);
    expect(stored.plannedQuestions).toBe(stored.plannedAnswers - 5);
  });

  it('claims a run once for a pending run and again for a resumed one, keeping its start', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    const run = await seedRun(db.prisma, world, world.sites[0]!);
    const first = await claimRun(db.prisma, run.id, STARTED);
    expect(first?.toISOString()).toBe(STARTED.toISOString());
    const resumed = await claimRun(db.prisma, run.id, new Date('2027-01-13T10:00:00Z'));
    expect(resumed?.toISOString()).toBe(STARTED.toISOString());
    await db.prisma.visibilityRun.update({ where: { id: run.id }, data: { status: 'completed' } });
    expect(await claimRun(db.prisma, run.id, STARTED)).toBeNull();
  });
});
