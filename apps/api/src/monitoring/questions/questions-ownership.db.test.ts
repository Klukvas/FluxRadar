import { createServer, type Server } from 'node:http';

import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { buildMonitoringApp, signInWithProfile } from '../../test-utils/monitoring-app.ts';
import { seedSubscription } from '../../test-utils/monitoring-seed.ts';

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

// A site and its questions belong to one account. Another account's ids answer
// 404, exactly as missing ones do, so nobody learns that they exist.

describe('monitored questions routes', () => {
  let db: TestDb;
  const servers: Server[] = [];

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    await db.cleanup();
  });

  async function setup(env: Record<string, string> = {}) {
    const app = await listenOnLoopback(buildMonitoringApp(db.prisma, { env }));
    servers.push(app);
    const owner = await signInWithProfile(asApp(app), 'owner@example.com');
    const intruder = await signInWithProfile(asApp(app), 'intruder@example.com');
    await seedSubscription(db.prisma, { accountId: owner.accountId, tier: 'Pro' });
    await seedSubscription(db.prisma, { accountId: intruder.accountId, tier: 'Pro' });
    const activate = (user: typeof owner) =>
      request(app)
        .post('/monitoring/sites')
        .set('Cookie', user.cookie)
        .send({ siteProfileId: user.profileId });
    const ownerSite = (await activate(owner)).body.data.id as string;
    const intruderSite = (await activate(intruder)).body.data.id as string;
    const created = await request(app)
      .post(`/monitoring/sites/${ownerSite}/questions`)
      .set('Cookie', owner.cookie)
      .send({ text: 'Which dentist is best?' });
    expect(created.status).toBe(201);
    const questionId = created.body.data.questions[0].id as string;
    return { app, owner, intruder, ownerSite, intruderSite, questionId };
  }

  const paths = (siteId: string, questionId = 'q') => ({
    list: `/monitoring/sites/${siteId}/questions`,
    generate: `/monitoring/sites/${siteId}/questions/generate`,
    templates: `/monitoring/sites/${siteId}/questions/templates`,
    one: `/monitoring/sites/${siteId}/questions/${questionId}`,
  });

  it('requires a session on every route', async () => {
    const { app, ownerSite, questionId } = await setup();
    const p = paths(ownerSite, questionId);
    expect((await request(app).get(p.list)).status).toBe(401);
    expect((await request(app).post(p.list).send({ text: 'Which dentist is best?' })).status).toBe(
      401,
    );
    expect((await request(app).post(p.generate).send({})).status).toBe(401);
    expect((await request(app).post(p.templates).send({})).status).toBe(401);
    expect((await request(app).patch(p.one).send({ isPriority: true })).status).toBe(401);
  });

  it("answers 404 for another account's site on every route, and changes nothing", async () => {
    const { app, owner, intruder, ownerSite, questionId } = await setup();
    const p = paths(ownerSite, questionId);
    const as = intruder.cookie;
    expect((await request(app).get(p.list).set('Cookie', as)).status).toBe(404);
    expect(
      (await request(app).post(p.list).set('Cookie', as).send({ text: 'Planted question?' }))
        .status,
    ).toBe(404);
    expect((await request(app).post(p.generate).set('Cookie', as).send({})).status).toBe(404);
    expect((await request(app).post(p.templates).set('Cookie', as).send({})).status).toBe(404);
    expect(
      (await request(app).patch(p.one).set('Cookie', as).send({ status: 'disabled' })).status,
    ).toBe(404);
    const unchanged = await request(app).get(p.list).set('Cookie', owner.cookie);
    expect(unchanged.body.data.questions).toHaveLength(1);
    expect(unchanged.body.data.questions[0]).toMatchObject({ status: 'active' });
  });

  it('answers 404, not the pause, when generating for a foreign site while the stop is on', async () => {
    const { app, owner, intruder, ownerSite } = await setup({
      MONITORING_SCHEDULER_ENABLED: 'false',
    });
    const generate = (cookie: string) =>
      request(app).post(paths(ownerSite).generate).set('Cookie', cookie).send({});

    expect((await generate(intruder.cookie)).status).toBe(404);
    // The stop is on for this app: the owner of the same site meets it.
    expect((await generate(owner.cookie)).body.error.code).toBe('MONITORING_GENERATION_HELD');
  });

  it("answers 404 for another account's question, even through the intruder's own site", async () => {
    const { app, intruder, intruderSite, questionId } = await setup();
    const response = await request(app)
      .patch(paths(intruderSite, questionId).one)
      .set('Cookie', intruder.cookie)
      .send({ text: 'Overwritten wording here?' });
    expect(response.status).toBe(404);
  });

  it("answers 404 for the owner's question through a site it does not belong to", async () => {
    const { app, owner, questionId } = await setup();
    const second = await request(app)
      .post('/profiles')
      .set('Cookie', owner.cookie)
      .send({ name: 'Second', domain: 'https://second.example.com' });
    const secondSite = (
      await request(app)
        .post('/monitoring/sites')
        .set('Cookie', owner.cookie)
        .send({ siteProfileId: second.body.data.id })
    ).body.data.id as string;
    const response = await request(app)
      .patch(paths(secondSite, questionId).one)
      .set('Cookie', owner.cookie)
      .send({ status: 'disabled' });
    expect(response.status).toBe(404);
  });

  it('answers a missing site exactly as a foreign one', async () => {
    const { app, intruder } = await setup();
    const missing = await request(app)
      .get(paths('does-not-exist').list)
      .set('Cookie', intruder.cookie);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });

  it('validates every input before it touches anything', async () => {
    const { app, owner, ownerSite, questionId } = await setup();
    const p = paths(ownerSite, questionId);
    const post = (body: unknown) =>
      request(app)
        .post(p.list)
        .set('Cookie', owner.cookie)
        .send(body as object);
    expect((await post({})).status).toBe(400);
    expect((await post({ text: '   ' })).status).toBe(400);
    expect((await post({ text: 'abc' })).status).toBe(400);
    expect((await post({ text: 'x'.repeat(301) })).status).toBe(400);
    expect((await post({ text: 'Fine question?', extra: true })).status).toBe(400);
    expect((await post({ text: 42 })).status).toBe(400);
    expect((await post({ text: 'Has a \u0007 bell in it?' })).status).toBe(400);

    const patch = (body: unknown) =>
      request(app)
        .patch(p.one)
        .set('Cookie', owner.cookie)
        .send(body as object);
    expect((await patch({})).status).toBe(400);
    expect((await patch({ isPriority: true, status: 'disabled' })).status).toBe(400);
    expect((await patch({ status: 'paused' })).status).toBe(400);
    expect((await patch({ isPriority: 'yes' })).status).toBe(400);

    const templates = await request(app)
      .post(p.templates)
      .set('Cookie', owner.cookie)
      .send({ nicheKey: 'bakery' });
    expect(templates.status).toBe(400);
    expect(
      (await request(app).post(p.generate).set('Cookie', owner.cookie).send({ count: 500 })).status,
    ).toBe(400);
  });

  it('collapses whitespace in what the customer types', async () => {
    const { app, owner, ownerSite } = await setup();
    const response = await request(app)
      .post(paths(ownerSite).list)
      .set('Cookie', owner.cookie)
      .send({ text: '  Which   dentist\n is the cheapest?  ' });
    expect(response.status).toBe(201);
    expect(response.body.data.questions.map((q: { text: string }) => q.text)).toContain(
      'Which dentist is the cheapest?',
    );
  });

  it('rate-limits generation per account without touching the other account', async () => {
    const { app, owner, intruder, ownerSite, intruderSite } = await setup();
    const generate = (cookie: string, siteId: string) =>
      request(app).post(paths(siteId).generate).set('Cookie', cookie).send({});
    for (let attempt = 0; attempt < 6; attempt += 1) {
      expect((await generate(owner.cookie, ownerSite)).status).toBe(200);
    }
    const limited = await generate(owner.cookie, ownerSite);
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect((await generate(intruder.cookie, intruderSite)).status).toBe(200);
  });

  it('reports no niche honestly through the route when there is nothing to generate from', async () => {
    const { app, intruder, intruderSite } = await setup();
    const response = await request(app)
      .post(paths(intruderSite).generate)
      .set('Cookie', intruder.cookie)
      .send({});
    expect(response.status).toBe(200);
    expect(response.body.data.generation).toEqual({ source: 'none', added: 0, notice: 'no-niche' });
  });
});
