// The visibility-run handler on PostgreSQL. The engines are scripted (what the
// provider answers is the test's choice); one section runs the whole road, with
// the fake engines, the limiter and the database ledger, to see the money add up.

import type { PrismaClient } from '@prisma/client';
import { SpendLimitReachedError, type SpendLimitKind } from '@fluxradar/ai';
import type { MonitoringEngine } from '@fluxradar/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { createVisibilityEngines } from '../ai-factory.ts';
import { fixedClock } from '../clock.ts';
import { DEFAULT_MONITORING_MODELS, monitoringPrices, monitoringTiers } from '../config.ts';
import { DbSpendLedger } from '../costs/budget.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import type { JobContext } from '../queue/handler-types.ts';
import { providerRateLimiter } from '../queue/provider-limiter.ts';
import { createPriceTable } from '../costs/pricing.ts';
import { checkEngineBounds } from './engine-requests.ts';
import type {
  EngineAnswer,
  EngineAskInput,
  ExtractionResult,
  VisibilityEngines,
} from './engines.ts';
import { fakeScript, type FakeEngineScript } from './fake-engines.ts';
import { handle, scheduled } from './visibility-job.ts';
import {
  claimedJobFor,
  seedQuestions,
  seedRun,
  seedRunWorld,
  type RunWorld,
} from './test-support.ts';

let db: TestDb;
const clock = fixedClock('2027-01-12T10:00:00Z');
const tiers = monitoringTiers();

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await db.cleanup();
});

beforeEach(() => {
  clock.set('2027-01-12T10:00:00Z');
});

// ---------------------------------------------------------------------------
// Scripted engines
// ---------------------------------------------------------------------------

/** Waiting for a rate-limit token moves the test clock instead of the wall clock. */
const advancingSleep = (ms: number): Promise<void> => {
  clock.advanceMs(ms);
  return Promise.resolve();
};

const BRAND_TEXT = 'Test Site is a solid choice for this.';
const OTHER_TEXT = 'Another Company is a solid choice for this.';

interface Asked {
  readonly engine: MonitoringEngine;
  readonly questionId: string;
  readonly attempt: number;
}

type Reply = EngineAnswer & { readonly rejectedByProvider?: boolean };
type Respond = (call: Asked, nthOfItem: number) => Reply | Error | Promise<Reply | Error>;

function answer(engine: MonitoringEngine, overrides: Partial<EngineAnswer> = {}): Reply {
  return {
    engine,
    provider: engine === 'chatgpt' ? 'openai' : engine === 'claude' ? 'anthropic' : 'perplexity',
    modelId: `model-${engine}`,
    webSearch: engine !== 'gemini',
    status: 'ok',
    text: OTHER_TEXT,
    citations: [],
    inputTokens: 100,
    outputTokens: 50,
    reasoningTokens: 0,
    searchUnits: 0,
    costMicroUsd: 1_000,
    failureClass: null,
    ...overrides,
  };
}

const mentions = (engine: MonitoringEngine, yes: boolean, cost = 1_000): Reply =>
  answer(engine, { text: yes ? BRAND_TEXT : OTHER_TEXT, costMicroUsd: cost });

/** A call that failed before it was billed: a 429 or a refused request. */
const failedFree = (engine: MonitoringEngine): Reply =>
  answer(engine, { status: 'failed', text: null, costMicroUsd: 0, failureClass: 'pre-billing' });

/** A call that failed after it may have been billed. */
const failedBilled = (engine: MonitoringEngine): Reply =>
  answer(engine, {
    status: 'failed',
    text: null,
    costMicroUsd: 400,
    failureClass: 'maybe-billed',
  });

const spendError = (limit: SpendLimitKind): SpendLimitReachedError =>
  new SpendLimitReachedError(limit, 'scripted');

class ScriptedEngines implements VisibilityEngines {
  readonly asked: Asked[] = [];
  extractions = 0;
  extractFor: (nth: number) => ExtractionResult | Error = () => ({
    businesses: [],
    sourceDomains: [],
    fallback: false,
    costMicroUsd: 0,
  });
  private readonly respond: Respond;

  constructor(respond: Respond) {
    this.respond = respond;
  }

  async ask(engine: MonitoringEngine, input: EngineAskInput): Promise<EngineAnswer> {
    const call: Asked = { engine, questionId: input.questionId, attempt: input.attempt };
    this.asked.push(call);
    const nth = this.asked.filter(
      (other) => other.engine === engine && other.questionId === input.questionId,
    ).length;
    const reply = await this.respond(call, nth);
    if (reply instanceof Error) throw reply;
    return reply;
  }

  async extract(): Promise<ExtractionResult> {
    this.extractions += 1;
    const out = this.extractFor(this.extractions);
    if (out instanceof Error) throw out;
    return out;
  }

  callsTo(engine: MonitoringEngine, questionId: string): number {
    return this.asked.filter((call) => call.engine === engine && call.questionId === questionId)
      .length;
  }
}

function contextOf(
  engines: VisibilityEngines,
  extra: { prisma?: PrismaClient; signal?: AbortSignal; alerter?: RecordingOwnerAlerter } = {},
): JobContext & { readonly alerter: RecordingOwnerAlerter } {
  return {
    prisma: extra.prisma ?? db.prisma,
    now: clock.now,
    signal: extra.signal ?? new AbortController().signal,
    logger: silentLogger,
    ledger: {} as never,
    limiter: providerRateLimiter(tiers, clock.now),
    alerter: extra.alerter ?? new RecordingOwnerAlerter(),
    engines,
  } as JobContext & { readonly alerter: RecordingOwnerAlerter };
}

async function runOf(world: RunWorld, siteIndex = 0, cadence: 'weekly' | 'monthly' = 'weekly') {
  return seedRun(db.prisma, world, world.sites[siteIndex]!, { cadence });
}

async function runHandler(
  run: Awaited<ReturnType<typeof runOf>>,
  context: JobContext,
): ReturnType<typeof handle> {
  return handle(claimedJobFor(run), context);
}

const answersOf = (runId: string) =>
  db.prisma.visibilityAnswer.findMany({ where: { runId }, orderBy: [{ askedAt: 'asc' }] });
const resultsOf = (runId: string) => db.prisma.visibilityResult.findMany({ where: { runId } });
const storedRun = (runId: string) =>
  db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: runId } });

/** Earlier weekly results of a site: the values a flip is measured against. */
async function seedPreviousWeek(
  world: RunWorld,
  questionIds: readonly string[],
  mentioned: boolean,
): Promise<void> {
  const previous = await seedRun(db.prisma, world, world.sites[0]!, {
    periodKey: '2027-W01',
    status: 'completed',
  });
  for (const questionId of questionIds) {
    for (const engine of ['chatgpt', 'perplexity', 'gemini'] as const) {
      await db.prisma.visibilityResult.create({
        data: {
          runId: previous.id,
          questionId,
          monitoredSiteId: world.sites[0]!.id,
          engine,
          cadence: 'weekly',
          periodKey: '2027-W01',
          confirmation: 'single',
          mentioned,
          modelId: `model-${engine}`,
        },
      });
    }
  }
}

/** A Pro world with `count` priority questions: a pool of floor(0.2 x count) per engine. */
async function proWorld(count: number) {
  const world = await seedRunWorld(db.prisma, { tier: 'Pro' });
  const questions = await seedQuestions(db.prisma, world.sites[0]!, { count, priority: count });
  return { world, questions };
}

// ---------------------------------------------------------------------------

describe('the handler is switched on', () => {
  it('is scheduled', () => {
    expect(scheduled).toBe(true);
  });
});

describe('a normal weekly run', () => {
  it('asks every question of a Monitor site once on three engines and settles them', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 25 });
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => mentions(call.engine, call.attempt === 1));
    const outcome = await runHandler(run, contextOf(engines));

    expect(outcome).toEqual({ outcome: 'done' });
    const stored = await storedRun(run.id);
    expect(stored.status).toBe('completed');
    expect(stored.plannedAnswers).toBe(75);
    expect(stored.extraRequestsCap).toBe(15);
    expect(stored.completedAnswers).toBe(75);
    expect(stored.extraRequestsUsed).toBe(0);
    expect(stored.startedAt).not.toBeNull();
    expect(stored.finishedAt).not.toBeNull();
    expect(JSON.parse(stored.modelIdsJson)).toEqual({
      chatgpt: 'model-chatgpt',
      perplexity: 'model-perplexity',
      gemini: 'model-gemini',
    });
    expect(engines.asked).toHaveLength(75);
    expect(engines.extractions).toBe(75);
    const results = await resultsOf(run.id);
    expect(results).toHaveLength(75);
    expect(results.every((result) => result.confirmation === 'single' && result.mentioned)).toBe(
      true,
    );
    const answers = await answersOf(run.id);
    expect(answers.every((row) => row.status === 'ok' && row.accountId === world.accountId)).toBe(
      true,
    );
    expect(answers.reduce((sum, row) => sum + row.costMicroUsd, 0)).toBe(75_000);
  });

  it('reads the brand, the competitors a site tracks and the citations out of the answer', async () => {
    const world = await seedRunWorld(db.prisma, {
      tier: 'Monitor',
      competitors: ['Rival One'],
    });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 1 });
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) =>
      answer(call.engine, {
        text: '1. Rival One\n2. Test Site\n3. Somebody Else',
        citations: [{ url: 'https://news.example.org/a', title: 'A' }],
      }),
    );
    await runHandler(run, contextOf(engines));
    const [first] = await answersOf(run.id);
    expect(first).toMatchObject({ brandMentioned: true, position: 2, positionKind: 'list' });
    expect(JSON.parse(first!.competitorsJson ?? '[]').length).toBeGreaterThan(0);
    expect(JSON.parse(first!.sourceDomainsJson ?? '[]')).toContain('example.org');
  });

  it('ends a finished run as skipped for no-questions when there is nothing to ask', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    const run = await runOf(world);
    const engines = new ScriptedEngines(() => new Error('must not be asked'));
    expect(await runHandler(run, contextOf(engines))).toEqual({
      outcome: 'skipped',
      reason: 'no-questions',
    });
    expect((await storedRun(run.id)).status).toBe('skipped');
    expect(engines.asked).toHaveLength(0);
  });

  it('does nothing for a run that is already finished', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2 });
    const run = await seedRun(db.prisma, world, world.sites[0]!, { status: 'completed' });
    const engines = new ScriptedEngines(() => new Error('must not be asked'));
    expect(await runHandler(run, contextOf(engines))).toEqual({
      outcome: 'skipped',
      reason: 'run-finished',
    });
    expect(engines.asked).toHaveLength(0);
  });
});

describe('consent', () => {
  it('asks only the engines whose provider the customer consented to', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro', providers: ['openai'] });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 5, priority: 5 });
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => mentions(call.engine, false));
    await runHandler(run, contextOf(engines));
    expect(new Set(engines.asked.map((call) => call.engine))).toEqual(new Set(['chatgpt']));
    expect((await storedRun(run.id)).plannedAnswers).toBe(5);
  });

  it('skips a run whose customer has no consent', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor', providers: [] });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2 });
    const run = await runOf(world);
    const engines = new ScriptedEngines(() => new Error('must not be asked'));
    expect(await runHandler(run, contextOf(engines))).toEqual({
      outcome: 'skipped',
      reason: 'no-consent',
    });
    expect(engines.asked).toHaveLength(0);
  });

  it('skips a run whose consent was never given', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor', providers: [] });
    await db.prisma.monitoringConsent.deleteMany({ where: { accountId: world.accountId } });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2 });
    const run = await runOf(world);
    const engines = new ScriptedEngines(() => new Error('must not be asked'));
    expect(await runHandler(run, contextOf(engines))).toMatchObject({ outcome: 'skipped' });
    expect(engines.asked).toHaveLength(0);
  });
});

describe('a flip is asked again (D-C39)', () => {
  it('re-asks a changed value once and confirms it when the second answer agrees', async () => {
    const { world, questions } = await proWorld(5);
    await seedPreviousWeek(world, [questions[0]!.id], true);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => mentions(call.engine, false));
    await runHandler(run, contextOf(engines));

    const target = questions[0]!.id;
    expect(engines.callsTo('chatgpt', target)).toBe(2);
    expect(engines.callsTo('perplexity', target)).toBe(2);
    expect(engines.callsTo('chatgpt', questions[1]!.id)).toBe(1);
    const stored = await storedRun(run.id);
    // Each of the three engines flipped on that one question, and the pool holds one each.
    expect(stored.extraRequestsUsed).toBe(3);
    expect(stored.completedAnswers).toBe(15);
    const result = (await resultsOf(run.id)).find(
      (row) => row.questionId === target && row.engine === 'chatgpt',
    );
    expect(result).toMatchObject({ confirmation: 'confirmed', mentioned: false });
    const rows = (await answersOf(run.id)).filter(
      (row) => row.questionId === target && row.engine === 'chatgpt',
    );
    expect(rows.map((row) => row.attempt)).toEqual([1, 2]);
    expect(result?.chosenAnswerId).toBe(rows[1]!.id);
  });

  it('reverts to the previous value when the re-ask disagrees with the first answer', async () => {
    const { world, questions } = await proWorld(5);
    await seedPreviousWeek(world, [questions[0]!.id], true);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => mentions(call.engine, call.attempt > 1));
    await runHandler(run, contextOf(engines));
    const result = (await resultsOf(run.id)).find(
      (row) => row.questionId === questions[0]!.id && row.engine === 'gemini',
    );
    expect(result).toMatchObject({ confirmation: 'reverted', mentioned: true });
  });

  it('leaves a flip unconfirmed once the pool is spent, and never goes over the cap', async () => {
    const { world, questions } = await proWorld(5);
    // Every one of 15 items flips; the pool is 3 extra requests in all.
    await seedPreviousWeek(
      world,
      questions.map((question) => question.id),
      true,
    );
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => mentions(call.engine, false));
    await runHandler(run, contextOf(engines));

    const stored = await storedRun(run.id);
    expect(stored.extraRequestsCap).toBe(3);
    expect(stored.extraRequestsUsed).toBe(3);
    expect(engines.asked).toHaveLength(18);
    const results = await resultsOf(run.id);
    expect(results.filter((row) => row.confirmation === 'confirmed')).toHaveLength(3);
    expect(results.filter((row) => row.confirmation === 'unconfirmed')).toHaveLength(12);
  });

  it('does not re-ask a monthly answer', async () => {
    const { world } = await proWorld(10);
    await seedQuestions(db.prisma, world.sites[0]!, { count: 10 });
    const run = await runOf(world, 0, 'monthly');
    const engines = new ScriptedEngines((call) => mentions(call.engine, false));
    await runHandler(run, contextOf(engines));
    expect(engines.asked.every((call) => call.attempt === 1)).toBe(true);
    // Rotation (3 engines) and Claude both ran.
    expect(new Set(engines.asked.map((call) => call.engine))).toEqual(
      new Set(['chatgpt', 'perplexity', 'gemini', 'claude']),
    );
    expect((await storedRun(run.id)).status).toBe('completed');
  });
});

describe('failures and retries (L1, D-C52)', () => {
  it('retries a free failure on the first call slot: two rows, no extra request used', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    const [question] = await seedQuestions(db.prisma, world.sites[0]!, { count: 1 });
    const run = await runOf(world);
    const engines = new ScriptedEngines((call, nth) =>
      call.engine === 'chatgpt' && nth === 1 ? failedFree('chatgpt') : mentions(call.engine, true),
    );
    await runHandler(run, contextOf(engines));

    const rows = (await answersOf(run.id)).filter((row) => row.engine === 'chatgpt');
    expect(rows.map((row) => [row.attempt, row.status])).toEqual([
      [1, 'failed'],
      [2, 'ok'],
    ]);
    const stored = await storedRun(run.id);
    expect(stored.extraRequestsUsed).toBe(0);
    expect(stored.completedAnswers).toBe(3);
    const result = (await resultsOf(run.id)).find((row) => row.engine === 'chatgpt');
    expect(result).toMatchObject({ mentioned: true, questionId: question!.id });
    expect(result?.chosenAnswerId).toBe(rows[1]!.id);
  });

  it('does not retry a request the provider rejected as invalid', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 1 });
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) =>
      call.engine === 'gemini'
        ? { ...failedFree('gemini'), rejectedByProvider: true }
        : mentions(call.engine, true),
    );
    await runHandler(run, contextOf(engines));
    expect(engines.asked.filter((call) => call.engine === 'gemini')).toHaveLength(1);
    const result = (await resultsOf(run.id)).find((row) => row.engine === 'gemini');
    expect(result).toMatchObject({ confirmation: 'no-answer', mentioned: null });
    expect((await storedRun(run.id)).status).toBe('partial');
  });

  it('claims a pool slot for a retry after a failure that may have been billed', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call, nth) =>
      call.engine === 'chatgpt' && call.questionId === questions[0]!.id && nth === 1
        ? failedBilled('chatgpt')
        : mentions(call.engine, true),
    );
    await runHandler(run, contextOf(engines));
    const stored = await storedRun(run.id);
    expect(stored.extraRequestsUsed).toBe(1);
    expect(stored.completedAnswers).toBe(15);
    expect(engines.callsTo('chatgpt', questions[0]!.id)).toBe(2);
    expect(stored.status).toBe('completed');
  });

  it('gives a possibly billed failure no retry when the pool is empty', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    // Two questions on three engines: floor(0.2 x 2) = 0, so the pool is empty.
    const [question] = await seedQuestions(db.prisma, world.sites[0]!, { count: 2 });
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) =>
      call.engine === 'chatgpt' ? failedBilled('chatgpt') : mentions(call.engine, true),
    );
    await runHandler(run, contextOf(engines));
    expect((await storedRun(run.id)).extraRequestsCap).toBe(0);
    expect(engines.callsTo('chatgpt', question!.id)).toBe(1);
    expect((await storedRun(run.id)).status).toBe('partial');
  });

  it('never makes more than three calls to one item', async () => {
    const { world } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => failedFree(call.engine));
    await runHandler(run, contextOf(engines));
    expect(engines.asked).toHaveLength(15 * 3);
    const stored = await storedRun(run.id);
    expect(stored.status).toBe('failed');
    expect(stored.statusReason).toBe('all-failed');
    expect(stored.extraRequestsUsed).toBe(0);
  });

  it('keeps a refused answer as an answer', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 1 });
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) =>
      call.engine === 'perplexity'
        ? answer('perplexity', { status: 'refused', text: 'I cannot help with that.' })
        : mentions(call.engine, true),
    );
    await runHandler(run, contextOf(engines));
    const row = (await answersOf(run.id)).find((answerRow) => answerRow.engine === 'perplexity');
    expect(row).toMatchObject({ status: 'refused', rawText: 'I cannot help with that.' });
    expect(engines.callsTo('perplexity', row!.questionId)).toBe(1);
    expect((await storedRun(run.id)).status).toBe('completed');
  });
});

describe('the daily cap of the service (deferral)', () => {
  it('writes what it paid for, leaves the run open, and finishes the rest on the next call', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const stopAt = questions[2]!.id;
    const first = new ScriptedEngines((call) =>
      call.questionId === stopAt && call.engine === 'perplexity'
        ? spendError('service-cap')
        : mentions(call.engine, true),
    );
    await expect(runHandler(run, contextOf(first))).rejects.toMatchObject({
      limit: 'service-cap',
    });

    // The batch's other engines were paid for and are kept (allSettled).
    const afterFirst = await answersOf(run.id);
    expect(afterFirst.filter((row) => row.questionId === stopAt)).toHaveLength(2);
    expect(afterFirst).toHaveLength(8);
    const open = await storedRun(run.id);
    expect(open.status).toBe('running');
    // The refused call's slot was given back: nothing was sent for it.
    expect(open.completedAnswers).toBe(8);

    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    await db.prisma.visibilityRun.update({ where: { id: run.id }, data: { status: 'deferred' } });
    expect(await runHandler(run, contextOf(second))).toEqual({ outcome: 'done' });

    expect(second.asked).toHaveLength(7);
    expect(second.asked.some((call) => call.questionId === questions[0]!.id)).toBe(false);
    expect(second.asked.filter((call) => call.questionId === stopAt)).toHaveLength(1);
    const finished = await storedRun(run.id);
    expect(finished.status).toBe('completed');
    expect(finished.completedAnswers).toBe(15);
    expect(finished.plannedAnswers).toBe(15);
    expect(await resultsOf(run.id)).toHaveLength(15);
    const rows = await answersOf(run.id);
    expect(rows).toHaveLength(15);
  });
});

describe('a spent budget stops the run (budget-stopped)', () => {
  it('records the questions it did not reach as skipped, never as not mentioned', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const stopFrom = new Set(questions.slice(3).map((question) => question.id));
    const engines = new ScriptedEngines((call) =>
      stopFrom.has(call.questionId) ? spendError('budget') : mentions(call.engine, true),
    );
    const context = contextOf(engines);
    expect(await runHandler(run, context)).toEqual({ outcome: 'done' });

    const stored = await storedRun(run.id);
    expect(stored.status).toBe('budget-stopped');
    expect(stored.statusReason).toBe('budget');
    expect(stored.completedAnswers).toBe(9);
    const answers = await answersOf(run.id);
    expect(answers.filter((row) => row.status === 'ok')).toHaveLength(9);
    const skipped = answers.filter((row) => row.status === 'budget-skipped');
    expect(skipped).toHaveLength(6);
    expect(skipped.every((row) => row.costMicroUsd === 0 && row.rawText === null)).toBe(true);
    const results = await resultsOf(run.id);
    expect(
      results.filter((row) => row.confirmation === 'no-answer' && row.mentioned === null),
    ).toHaveLength(6);
    expect(results.filter((row) => row.mentioned === true)).toHaveLength(9);
    expect(
      context.alerter.alerts.filter((alert) => alert.key === 'run-budget-stopped'),
    ).toHaveLength(1);
  });

  it('tells the owner once per account and period, however many runs stop', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Pro', siteCount: 2 });
    for (const site of world.sites) {
      await seedQuestions(db.prisma, site, { count: 5, priority: 5 });
    }
    const alerter = new RecordingOwnerAlerter();
    const refusing = new ScriptedEngines(() => spendError('budget'));
    for (const index of [0, 1]) {
      const run = await runOf(world, index);
      await runHandler(run, contextOf(refusing, { alerter }));
      expect((await storedRun(run.id)).status).toBe('budget-stopped');
    }
    expect(alerter.alerts.filter((alert) => alert.key === 'run-budget-stopped')).toHaveLength(1);
  });

  it('stops on a blocked account the same way', async () => {
    const { world } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines(() => spendError('blocked'));
    await runHandler(run, contextOf(engines));
    const stored = await storedRun(run.id);
    expect(stored.status).toBe('budget-stopped');
    expect(stored.statusReason).toBe('blocked');
    expect(stored.completedAnswers).toBe(0);
  });

  it('keeps the paid answer of an item whose extraction the budget refused', async () => {
    const { world } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => mentions(call.engine, true));
    engines.extractFor = (nth) => (nth === 2 ? spendError('budget') : cleanExtraction());
    await runHandler(run, contextOf(engines));
    const rows = await answersOf(run.id);
    // Every batch that was in flight kept its answers; the first question's three are whole.
    const withText = rows.filter((row) => row.status === 'ok' && row.rawText !== null);
    expect(withText.length).toBeGreaterThanOrEqual(3);
    expect(rows.some((row) => row.status === 'ok' && row.brandMentioned === true)).toBe(true);
    expect((await storedRun(run.id)).status).toBe('budget-stopped');
  });

  it('reads an answer with the fallback when its extraction fails, and goes on', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2 });
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => mentions(call.engine, true));
    engines.extractFor = () => new Error('the extractor is down');
    const context = contextOf(engines);
    // A failed extraction is a fault, not a spend error: the run is retried by the worker.
    await expect(runHandler(run, context)).rejects.toThrow('the extractor is down');
    const rows = await answersOf(run.id);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.every((row) => row.status === 'ok' && row.rawText !== null)).toBe(true);
  });
});

describe('resuming a run', () => {
  it('never asks again for an item that was paid for, after a lease was lost', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const lease = new AbortController();
    const first = new ScriptedEngines((call) => {
      if (call.questionId === questions[2]!.id) lease.abort(new Error('lease lost'));
      return mentions(call.engine, true);
    });
    await expect(runHandler(run, contextOf(first, { signal: lease.signal }))).rejects.toThrow(
      'lease lost',
    );
    const paid = await answersOf(run.id);
    expect(paid).toHaveLength(9);

    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    expect(await runHandler(run, contextOf(second))).toEqual({ outcome: 'done' });
    const askedAgain = new Set(second.asked.map((call) => `${call.questionId}:${call.engine}`));
    for (const row of paid) expect(askedAgain.has(`${row.questionId}:${row.engine}`)).toBe(false);
    expect(second.asked).toHaveLength(6);
    expect((await answersOf(run.id)).length).toBe(15);
    expect((await storedRun(run.id)).completedAnswers).toBe(15);
  });

  it('keeps the plan of the first writer and never raises it', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 4 });
    const run = await runOf(world);
    const first = new ScriptedEngines(() => spendError('service-cap'));
    await expect(runHandler(run, contextOf(first))).rejects.toBeInstanceOf(SpendLimitReachedError);
    const planned = await storedRun(run.id);
    expect(planned.plannedAnswers).toBe(12);
    // A question added meanwhile is created after the run started: it joins the next run.
    await seedQuestions(db.prisma, world.sites[0]!, {
      count: 3,
      createdFrom: new Date('2027-01-12T11:00:00Z'),
    });
    const second = new ScriptedEngines((call) => mentions(call.engine, true));
    await runHandler(run, contextOf(second));
    expect((await storedRun(run.id)).plannedAnswers).toBe(12);
    expect(second.asked).toHaveLength(12);
  });

  it('resumes a deferred run and ends it only once', async () => {
    const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
    await seedQuestions(db.prisma, world.sites[0]!, { count: 2 });
    const run = await seedRun(db.prisma, world, world.sites[0]!, { status: 'deferred' });
    const engines = new ScriptedEngines((call) => mentions(call.engine, true));
    await runHandler(run, contextOf(engines));
    const finished = await storedRun(run.id);
    expect(finished.status).toBe('completed');
    const again = new ScriptedEngines(() => new Error('must not be asked'));
    expect(await runHandler(run, contextOf(again))).toMatchObject({ outcome: 'skipped' });
    expect(again.asked).toHaveLength(0);
    expect((await storedRun(run.id)).finishedAt?.toISOString()).toBe(
      finished.finishedAt?.toISOString(),
    );
  });
});

describe('other failures reach the worker', () => {
  it('throws a ledger-unavailable error so the worker retries, after writing what was paid', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) =>
      call.questionId === questions[1]!.id && call.engine === 'gemini'
        ? spendError('ledger-unavailable')
        : mentions(call.engine, true),
    );
    await expect(runHandler(run, contextOf(engines))).rejects.toMatchObject({
      limit: 'ledger-unavailable',
    });
    expect((await answersOf(run.id)).length).toBe(5);
    expect((await storedRun(run.id)).status).toBe('running');
  });

  it('prefers a budget stop to a deferral when both happen in one run', async () => {
    const { world, questions } = await proWorld(5);
    const run = await runOf(world);
    const engines = new ScriptedEngines((call) => {
      if (call.questionId !== questions[0]!.id) return mentions(call.engine, true);
      return call.engine === 'chatgpt' ? spendError('budget') : spendError('service-cap');
    });
    expect(await runHandler(run, contextOf(engines))).toEqual({ outcome: 'done' });
    expect((await storedRun(run.id)).status).toBe('budget-stopped');
  });
});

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

function cleanExtraction(): ExtractionResult {
  return { businesses: [], sourceDomains: [], fallback: false, costMicroUsd: 0 };
}
