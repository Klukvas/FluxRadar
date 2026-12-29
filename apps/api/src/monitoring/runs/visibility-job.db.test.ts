// The visibility-run handler on PostgreSQL: a normal run, consent, flips, failures and retries.
// The engines are scripted (see visibility-job-harness.ts).

import { describe, expect, it } from 'vitest';

import type { TestDb } from '../../test-utils/test-db.ts';
import {
  answer,
  answersOf,
  contextOf,
  failedBilled,
  failedFree,
  mentions,
  proWorld,
  resultsOf,
  runHandler,
  runOf,
  ScriptedEngines,
  seedPreviousWeek,
  storedRun,
  useRunDb,
} from './visibility-job-harness.ts';
import { seedQuestions, seedRun, seedRunWorld } from './test-support.ts';
import { scheduled } from './visibility-job.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useRunDb();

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
