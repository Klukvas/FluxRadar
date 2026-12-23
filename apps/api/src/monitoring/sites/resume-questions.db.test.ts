// Switching a paused site back on never fails for its questions: whatever does
// not fit the account's question limit is kept, paused and not counted.

import { createServer, type Server } from 'node:http';

import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import {
  addProfile,
  buildMonitoringApp,
  signInWithProfile,
} from '../../test-utils/monitoring-app.ts';
import { seedSubscription } from '../../test-utils/monitoring-seed.ts';

const QUESTION_LIMIT = 10;

/**
 * supertest binds an Express app to a wildcard port. Another process listening on
 * 127.0.0.1 with the same port number (stub servers of parallel test runs) would then
 * answer the request instead, with a stray 404 that looks like a failing route.
 * Binding to 127.0.0.1 makes the operating system refuse that collision.
 */
/** The test helpers only hand the app to supertest, which takes a listening server just as well. */
const asApp = (server: Server): Express => server as unknown as Express;

async function listenOnLoopback(app: Express): Promise<Server> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

describe('resuming a site whose questions may not all fit', () => {
  let db: TestDb;
  const servers: Server[] = [];

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    await db.cleanup();
  });

  type App = Server;
  type User = Awaited<ReturnType<typeof signInWithProfile>>;

  const resume = (app: App, user: User, siteId: string) =>
    request(app).post(`/monitoring/sites/${siteId}/resume`).set('Cookie', user.cookie);
  const pause = (app: App, user: User, siteId: string) =>
    request(app).post(`/monitoring/sites/${siteId}/pause`).set('Cookie', user.cookie);
  const listQuestions = (app: App, user: User, siteId: string) =>
    request(app).get(`/monitoring/sites/${siteId}/questions`).set('Cookie', user.cookie);

  /** Two active sites on a plan of ten questions; the first is paused, then both are filled. */
  async function setup(counts: {
    readonly paused: { readonly priority: number; readonly plain: number };
    readonly running: number;
  }) {
    const app = await listenOnLoopback(buildMonitoringApp(db.prisma));
    servers.push(app);
    const user = await signInWithProfile(asApp(app), 'resume-questions@example.com');
    await seedSubscription(db.prisma, {
      accountId: user.accountId,
      tier: 'Pro',
      questionLimit: QUESTION_LIMIT,
    });
    const otherProfile = await addProfile(
      asApp(app),
      user,
      'https://resume-questions-two.example.com',
    );
    const pausedSite = (
      await request(app)
        .post('/monitoring/sites')
        .set('Cookie', user.cookie)
        .send({ siteProfileId: user.profileId })
    ).body.data.id as string;
    const runningSite = (
      await request(app)
        .post('/monitoring/sites')
        .set('Cookie', user.cookie)
        .send({ siteProfileId: otherProfile })
    ).body.data.id as string;

    let created = 0;
    const seed = async (siteId: string, count: number, priority: boolean, firstRank: number) => {
      for (let index = 0; index < count; index += 1) {
        created += 1;
        await db.prisma.monitoredQuestion.create({
          data: {
            monitoredSiteId: siteId,
            accountId: user.accountId,
            text: `Which clinic number ${created} fits implants best?`,
            normalizedHash: `hash-${created}`,
            language: 'en',
            source: 'custom',
            isPriority: priority,
            priorityRank: priority ? firstRank + index : 0,
          },
        });
      }
    };
    await seed(pausedSite, counts.paused.priority, true, 1);
    await seed(pausedSite, counts.paused.plain, false, 0);
    await seed(runningSite, counts.running, false, 0);
    expect((await pause(app, user, pausedSite)).status).toBe(200);
    return { app, user, pausedSite, runningSite };
  }

  const countedQuestions = (accountId: string) =>
    db.prisma.monitoredQuestion.count({
      where: { accountId, status: 'active', monitoredSite: { status: 'active' } },
    });

  it('brings every question back when the account has room', async () => {
    const { app, user, pausedSite } = await setup({
      paused: { priority: 1, plain: 2 },
      running: 4,
    });

    const resumed = await resume(app, user, pausedSite);

    expect(resumed.status).toBe(200);
    expect(resumed.body.data).toMatchObject({ status: 'active', questionsLeftOff: 0 });
    expect(await countedQuestions(user.accountId)).toBe(7);
    expect((await listQuestions(app, user, pausedSite)).body.data.limits.pausedQuestions).toBe(0);
  });

  it('is never refused: the surplus is paused, plain questions first, newest first', async () => {
    // 8 + 6 = 14 against a limit of 10: four have to stay off.
    const { app, user, pausedSite } = await setup({
      paused: { priority: 3, plain: 5 },
      running: 6,
    });

    const resumed = await resume(app, user, pausedSite);

    expect(resumed.status).toBe(200);
    expect(resumed.body.data).toMatchObject({ status: 'active', questionsLeftOff: 4 });
    expect(await countedQuestions(user.accountId)).toBe(QUESTION_LIMIT);

    const rows = await db.prisma.monitoredQuestion.findMany({
      where: { monitoredSiteId: pausedSite },
      orderBy: { createdAt: 'asc' },
    });
    const pausedRows = rows.filter((row) => row.status === 'paused');
    expect(pausedRows).toHaveLength(4);
    // All three priority questions stayed on, and so did the oldest plain one.
    expect(rows.filter((row) => row.isPriority && row.status === 'active')).toHaveLength(3);
    expect(pausedRows.every((row) => !row.isPriority)).toBe(true);
    const keptPlain = rows.filter((row) => !row.isPriority && row.status === 'active');
    expect(keptPlain).toHaveLength(1);
    expect(keptPlain[0]!.createdAt.getTime()).toBeLessThanOrEqual(
      Math.min(...pausedRows.map((row) => row.createdAt.getTime())),
    );
  });

  it('pauses the lowest-ranked priority questions once the plain ones are gone', async () => {
    // 8 + 9 = 17 against 10: seven off, which is all five plain ones and two marked ones.
    const { app, user, pausedSite } = await setup({
      paused: { priority: 3, plain: 5 },
      running: 9,
    });

    const resumed = await resume(app, user, pausedSite);

    expect(resumed.body.data.questionsLeftOff).toBe(7);
    expect(await countedQuestions(user.accountId)).toBe(QUESTION_LIMIT);
    const stillActive = await db.prisma.monitoredQuestion.findMany({
      where: { monitoredSiteId: pausedSite, status: 'active' },
    });
    expect(stillActive).toHaveLength(1);
    expect(stillActive[0]).toMatchObject({ isPriority: true, priorityRank: 1 });
  });

  it('keeps the left-off questions with their data, tells the customer, and lets them back in when room appears', async () => {
    const { app, user, pausedSite, runningSite } = await setup({
      paused: { priority: 0, plain: 5 },
      running: 8,
    });
    const before = await db.prisma.monitoredQuestion.findMany({
      where: { monitoredSiteId: pausedSite },
    });
    await resume(app, user, pausedSite);

    const shown = (await listQuestions(app, user, pausedSite)).body.data;
    expect(shown.limits).toMatchObject({ countedQuestions: 10, pausedQuestions: 3 });
    const leftOff = shown.questions.filter(
      (question: { status: string }) => question.status === 'paused',
    );
    expect(leftOff).toHaveLength(3);
    for (const question of leftOff as { id: string; text: string }[]) {
      const original = before.find((row) => row.id === question.id);
      expect(original?.text).toBe(question.text);
    }

    const [first] = leftOff as { id: string }[];
    const patch = (questionId: string, siteId: string) =>
      request(app)
        .patch(`/monitoring/sites/${siteId}/questions/${questionId}`)
        .set('Cookie', user.cookie)
        .send({ status: 'active' });
    // No room yet: turning one on is refused, as for any other question.
    const refused = await patch(first!.id, pausedSite);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('QUESTION_LIMIT_REACHED');

    const room = await db.prisma.monitoredQuestion.findFirstOrThrow({
      where: { monitoredSiteId: runningSite },
    });
    await db.prisma.monitoredQuestion.update({
      where: { id: room.id },
      data: { status: 'disabled', disabledAt: new Date() },
    });
    expect((await patch(first!.id, pausedSite)).status).toBe(200);
    expect(await countedQuestions(user.accountId)).toBe(QUESTION_LIMIT);
    expect((await listQuestions(app, user, pausedSite)).body.data.limits.pausedQuestions).toBe(2);
  });

  it('never lets two sites resumed together go over the limit', async () => {
    const { app, user, pausedSite, runningSite } = await setup({
      paused: { priority: 0, plain: 6 },
      running: 6,
    });
    // The running site is paused too, so both come back at once with 12 questions in all.
    await pause(app, user, runningSite);

    const outcomes = await Promise.all([
      resume(app, user, pausedSite),
      resume(app, user, runningSite),
    ]);

    expect(outcomes.map((outcome) => outcome.status)).toEqual([200, 200]);
    expect(await countedQuestions(user.accountId)).toBe(QUESTION_LIMIT);
    const leftOff = outcomes.reduce((sum, outcome) => sum + outcome.body.data.questionsLeftOff, 0);
    expect(leftOff).toBe(2);
  });
});
