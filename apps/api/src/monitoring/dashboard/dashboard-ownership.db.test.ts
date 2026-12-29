import { createServer, type Server } from 'node:http';

import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { questionDetailResponseSchema, siteDashboardResponseSchema } from '@fluxradar/contracts';

import { buildMonitoringApp, signInWithProfile } from '../../test-utils/monitoring-app.ts';
import { seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedConsent, seedQuestion, seedResult, seedRun } from './test-support.ts';

// Supertest binds a wildcard port; binding to loopback keeps a stray listener of
// a parallel run from answering instead (see questions-ownership.db.test.ts).
const asApp = (server: Server): Express => server as unknown as Express;

async function listenOnLoopback(app: Express): Promise<Server> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

// A dashboard is read by its owner only. Another account's ids answer 404,
// exactly as missing ones do, and nothing of one account reaches another.

describe('dashboard routes', () => {
  let db: TestDb;
  const servers: Server[] = [];

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    await db.cleanup();
  });

  async function setup() {
    const server = await listenOnLoopback(buildMonitoringApp(db.prisma));
    servers.push(server);
    const app = server;
    const owner = await signInWithProfile(asApp(server), 'owner@example.com');
    const intruder = await signInWithProfile(asApp(server), 'intruder@example.com');
    for (const user of [owner, intruder]) {
      await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Pro' });
      await seedConsent(db.prisma, user.accountId);
    }
    const activate = async (user: typeof owner, profileId = user.profileId) =>
      (
        await request(app)
          .post('/monitoring/sites')
          .set('Cookie', user.cookie)
          .send({ siteProfileId: profileId })
      ).body.data.id as string;
    const ownerSite = await activate(owner);
    const intruderSite = await activate(intruder);
    const ownerIds = { id: ownerSite, accountId: owner.accountId };
    const question = await seedQuestion(db.prisma, {
      site: ownerIds,
      text: 'Which dentist is best?',
    });
    const run = await seedRun(db.prisma, { site: ownerIds, periodKey: '2027-W03' });
    await seedResult(db.prisma, {
      run,
      question,
      engine: 'chatgpt',
      mentioned: true,
      rawText: 'OWNER-ONLY-ANSWER',
      competitors: [{ name: 'Owner Rival', source: 'extracted', domain: null }],
      citations: [
        { url: 'https://owner-source.example/', title: null, domain: 'owner-source.example' },
      ],
    });
    return { app, owner, intruder, ownerSite, intruderSite, ownerIds, question };
  }

  const paths = (siteId: string, questionId: string) => ({
    dashboard: `/monitoring/sites/${siteId}/dashboard`,
    detail: `/monitoring/sites/${siteId}/questions/${questionId}/results`,
  });

  it('requires a session on both routes', async () => {
    const { app, ownerSite, question } = await setup();
    const p = paths(ownerSite, question.id);
    expect((await request(app).get(p.dashboard)).status).toBe(401);
    expect((await request(app).get(p.detail)).status).toBe(401);
  });

  it('answers the owner with a payload that satisfies the contract', async () => {
    const { app, owner, ownerSite, question } = await setup();
    const p = paths(ownerSite, question.id);
    const dashboard = await request(app).get(p.dashboard).set('Cookie', owner.cookie);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.success).toBe(true);
    expect(siteDashboardResponseSchema.safeParse(dashboard.body.data).success).toBe(true);
    expect(dashboard.body.data.questions[0]).toMatchObject({ questionId: question.id });
    const detail = await request(app).get(p.detail).set('Cookie', owner.cookie);
    expect(detail.status).toBe(200);
    expect(questionDetailResponseSchema.safeParse(detail.body.data).success).toBe(true);
    expect(JSON.stringify(detail.body.data)).toContain('OWNER-ONLY-ANSWER');
  });

  it("answers 404 for another account's site on both routes, and shows nothing of it", async () => {
    const { app, intruder, ownerSite, question } = await setup();
    const p = paths(ownerSite, question.id);
    for (const path of [p.dashboard, p.detail]) {
      const response = await request(app).get(path).set('Cookie', intruder.cookie);
      expect(response.status).toBe(404);
      expect(JSON.stringify(response.body)).not.toContain('OWNER-ONLY-ANSWER');
    }
  });

  it("answers 404 for another account's question, even through the intruder's own site", async () => {
    const { app, intruder, intruderSite, question } = await setup();
    const response = await request(app)
      .get(paths(intruderSite, question.id).detail)
      .set('Cookie', intruder.cookie);
    expect(response.status).toBe(404);
  });

  it("answers 404 for the owner's question through another site of the same account", async () => {
    const { app, owner, ownerIds, question } = await setup();
    const profile = await request(app)
      .post('/profiles')
      .set('Cookie', owner.cookie)
      .send({ name: 'Second', domain: 'https://second.example.com' });
    const second = await request(app)
      .post('/monitoring/sites')
      .set('Cookie', owner.cookie)
      .send({ siteProfileId: profile.body.data.id });
    expect(second.status).toBe(201);
    const response = await request(app)
      .get(paths(second.body.data.id, question.id).detail)
      .set('Cookie', owner.cookie);
    expect(response.status).toBe(404);
    const home = await request(app)
      .get(paths(ownerIds.id, question.id).detail)
      .set('Cookie', owner.cookie);
    expect(home.status).toBe(200);
  });

  it('answers 404 for a site that does not exist and for a question that does not exist', async () => {
    const { app, owner, ownerSite, question } = await setup();
    expect(
      (
        await request(app)
          .get(paths('no-such-site', question.id).dashboard)
          .set('Cookie', owner.cookie)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(paths(ownerSite, 'no-such-question').detail)
          .set('Cookie', owner.cookie)
      ).status,
    ).toBe(404);
  });

  it('answers 404 for a removed site on both routes', async () => {
    const { app, owner, ownerSite, question } = await setup();
    await db.prisma.monitoredSite.update({
      where: { id: ownerSite },
      data: { status: 'removed', removedAt: new Date('2027-01-19T10:00:00Z') },
    });
    const p = paths(ownerSite, question.id);
    expect((await request(app).get(p.dashboard).set('Cookie', owner.cookie)).status).toBe(404);
    expect((await request(app).get(p.detail).set('Cookie', owner.cookie)).status).toBe(404);
  });

  it('reads a paused site and a disabled question', async () => {
    const { app, owner, ownerSite, ownerIds } = await setup();
    await db.prisma.monitoredSite.update({
      where: { id: ownerSite },
      data: { status: 'paused', pausedReason: 'user', pausedAt: new Date('2027-01-19T10:00:00Z') },
    });
    const disabled = await seedQuestion(db.prisma, { site: ownerIds, status: 'disabled' });
    const dashboard = await request(app)
      .get(paths(ownerSite, disabled.id).dashboard)
      .set('Cookie', owner.cookie);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.site).toMatchObject({ status: 'paused', pausedReason: 'user' });
    const detail = await request(app)
      .get(paths(ownerSite, disabled.id).detail)
      .set('Cookie', owner.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.data.question).toMatchObject({ id: disabled.id, status: 'disabled' });
  });

  it("never mixes accounts: the intruder's dashboard holds none of the owner's answers", async () => {
    const { app, intruder, intruderSite, question } = await setup();
    const dashboard = await request(app)
      .get(paths(intruderSite, question.id).dashboard)
      .set('Cookie', intruder.cookie);
    expect(dashboard.status).toBe(200);
    const text = JSON.stringify(dashboard.body.data);
    expect(text).not.toContain('Owner Rival');
    expect(text).not.toContain('owner-source.example');
    expect(dashboard.body.data.state).toBe('empty');
  });
});
