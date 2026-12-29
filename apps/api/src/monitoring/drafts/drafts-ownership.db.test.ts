// The draft routes as the API serves them: a session on every route, ownership on every id
// (404 for a foreign or removed site, a foreign action, or an action of another site), zod on
// the body, 20 drafts per account per hour, and the answer as plain text in JSON.

import { createServer, type Server } from 'node:http';

import type { Express } from 'express';
import request from 'supertest';
import { CURRENT_MONITORING_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import { actionDraftViewSchema } from '@fluxradar/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';

import {
  addProfile,
  buildMonitoringApp,
  signInWithProfile,
  type SignedInUser,
} from '../../test-utils/monitoring-app.ts';
import { seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { resetFaqDraftChecks } from './draft-deps.ts';

const asApp = (server: Server): Express => server as unknown as Express;

async function listenOnLoopback(app: Express): Promise<Server> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

describeDb('draft routes', () => {
  let db: TestDb;
  const servers: Server[] = [];

  beforeEach(async () => {
    resetFaqDraftChecks();
    db = await createTestDb();
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    await db.cleanup();
  });

  async function addAction(
    user: SignedInUser,
    siteId: string,
    kind = 'add-llms-txt',
  ): Promise<string> {
    const params =
      kind === 'page-for-question'
        ? { questionId: 'q1', question: 'Who does implants nearby?' }
        : { fingerprint: `fp-${siteId}` };
    const row = await db.prisma.actionItem.create({
      data: {
        monitoredSiteId: siteId,
        accountId: user.accountId,
        kind,
        sourceRef: `${kind}-${siteId}`,
        titleKey: kind,
        paramsJson: JSON.stringify({ ...params, history: [] }),
      },
    });
    return row.id;
  }

  async function setup(env: Record<string, string> = {}) {
    const server = await listenOnLoopback(
      buildMonitoringApp(db.prisma, { env: { MONITORING_PROVIDERS: 'fake', ...env } }),
    );
    servers.push(server);
    const owner = await signInWithProfile(asApp(server), 'owner@example.com');
    const intruder = await signInWithProfile(asApp(server), 'intruder@example.com');
    for (const user of [owner, intruder]) {
      await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Pro' });
      await db.prisma.monitoringConsent.create({
        data: {
          accountId: user.accountId,
          providersJson: JSON.stringify(['openai']),
          noticeVersion: CURRENT_MONITORING_PROCESSING_NOTICE_VERSION,
          acceptedAt: new Date('2027-01-10T12:00:00Z'),
        },
      });
    }
    const activate = async (user: SignedInUser, profileId: string): Promise<string> =>
      (
        await request(server)
          .post('/monitoring/sites')
          .set('Cookie', user.cookie)
          .send({ siteProfileId: profileId })
      ).body.data.id as string;
    const ownerSite = await activate(owner, owner.profileId);
    const ownerSecondSite = await activate(
      owner,
      await addProfile(asApp(server), owner, 'https://second.example.com'),
    );
    const intruderSite = await activate(intruder, intruder.profileId);
    return {
      server,
      owner,
      intruder,
      ownerSite,
      ownerSecondSite,
      intruderSite,
      ownerAction: await addAction(owner, ownerSite),
      ownerSecondAction: await addAction(owner, ownerSecondSite),
      intruderAction: await addAction(intruder, intruderSite),
    };
  }

  const draftsPath = (siteId: string, actionId: string) =>
    `/monitoring/sites/${siteId}/actions/${actionId}/drafts`;

  it('answers 401 without a session', async () => {
    const { server, ownerSite, ownerAction } = await setup();
    expect(
      (await request(server).post(draftsPath(ownerSite, ownerAction)).send({ kind: 'llms-txt' }))
        .status,
    ).toBe(401);
    expect((await request(server).get(draftsPath(ownerSite, ownerAction))).status).toBe(401);
  });

  it('makes a draft for the owner, valid against the contract, and lists it', async () => {
    const { server, owner, ownerSite, ownerAction } = await setup();
    const made = await request(server)
      .post(draftsPath(ownerSite, ownerAction))
      .set('Cookie', owner.cookie)
      .send({ kind: 'llms-txt' });
    expect(made.status).toBe(201);
    expect(made.headers['content-type']).toMatch(/^application\/json/u);
    const view = actionDraftViewSchema.parse(made.body.data);
    expect(view.kind).toBe('llms-txt');

    const listed = await request(server)
      .get(draftsPath(ownerSite, ownerAction))
      .set('Cookie', owner.cookie);
    expect(listed.status).toBe(200);
    expect(listed.body.data.items.map((item: { id: string }) => item.id)).toEqual([view.id]);
  });

  it('makes a FAQ draft through the fake provider and books it on the generation row', async () => {
    const { server, owner, ownerSite } = await setup();
    const action = await addAction(owner, ownerSite, 'page-for-question');
    const made = await request(server)
      .post(draftsPath(ownerSite, action))
      .set('Cookie', owner.cookie)
      .send({ kind: 'faq' });
    expect(made.status).toBe(201);
    expect(actionDraftViewSchema.parse(made.body.data).modelId).toBe('gpt-6-luna');
    const row = await db.prisma.monitoringBudget.findFirst({ where: { kind: 'generation' } });
    expect(Number(row?.committedMicroUsd ?? 0n)).toBeGreaterThan(0);
  });

  it('refuses every draft while MONITORING_SCHEDULER_ENABLED is false, and makes nothing', async () => {
    const { server, owner, ownerSite, ownerAction } = await setup({
      MONITORING_SCHEDULER_ENABLED: 'false',
    });
    const faqAction = await addAction(owner, ownerSite, 'page-for-question');

    for (const [actionId, kind] of [
      [ownerAction, 'llms-txt'],
      [faqAction, 'faq'],
    ] as const) {
      const refused = await request(server)
        .post(draftsPath(ownerSite, actionId))
        .set('Cookie', owner.cookie)
        .send({ kind });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('MONITORING_GENERATION_HELD');
    }

    expect(await db.prisma.actionDraft.count()).toBe(0);
    expect(await db.prisma.monitoringBudget.count({ where: { kind: 'generation' } })).toBe(0);
    const listed = await request(server)
      .get(draftsPath(ownerSite, ownerAction))
      .set('Cookie', owner.cookie);
    expect(listed.status).toBe(200);
  });

  it('answers 404, not the pause, for a foreign site or action while the stop is on', async () => {
    const { server, owner, ownerSite, ownerAction, intruderSite, intruderAction } = await setup({
      MONITORING_SCHEDULER_ENABLED: 'false',
    });

    for (const [siteId, actionId] of [
      [intruderSite, intruderAction],
      [intruderSite, ownerAction],
      [ownerSite, intruderAction],
    ] as const) {
      const response = await request(server)
        .post(draftsPath(siteId, actionId))
        .set('Cookie', owner.cookie)
        .send({ kind: 'llms-txt' });
      expect(response.status).toBe(404);
    }
  });

  it('answers 404 for a foreign site, a foreign action and an action of another own site', async () => {
    const {
      server,
      owner,
      intruder,
      ownerSite,
      ownerAction,
      ownerSecondAction,
      intruderSite,
      intruderAction,
    } = await setup();
    const cases: ReadonlyArray<readonly [SignedInUser, string, string]> = [
      [intruder, ownerSite, ownerAction],
      [intruder, intruderSite, ownerAction],
      [owner, intruderSite, intruderAction],
      [owner, ownerSite, intruderAction],
      [owner, ownerSite, ownerSecondAction],
      [owner, ownerSite, 'missing'],
      [owner, 'bad id!', ownerAction],
    ];
    for (const [user, siteId, actionId] of cases) {
      const post = await request(server)
        .post(draftsPath(encodeURIComponent(siteId), actionId))
        .set('Cookie', user.cookie)
        .send({ kind: 'llms-txt' });
      expect(post.status).toBe(404);
      expect(post.body.error.code).toBe('NOT_FOUND');
      const get = await request(server)
        .get(draftsPath(encodeURIComponent(siteId), actionId))
        .set('Cookie', user.cookie);
      expect(get.status).toBe(404);
    }
    expect(await db.prisma.actionDraft.count()).toBe(0);
  });

  it('answers 404 for a removed site, its drafts included', async () => {
    const { server, owner, ownerSite, ownerAction } = await setup();
    await db.prisma.monitoredSite.update({
      where: { id: ownerSite },
      data: { status: 'removed', removedAt: new Date('2027-01-19T00:00:00Z') },
    });
    const post = await request(server)
      .post(draftsPath(ownerSite, ownerAction))
      .set('Cookie', owner.cookie)
      .send({ kind: 'llms-txt' });
    expect(post.status).toBe(404);
    expect(
      (await request(server).get(draftsPath(ownerSite, ownerAction)).set('Cookie', owner.cookie))
        .status,
    ).toBe(404);
  });

  it('validates the body with zod', async () => {
    const { server, owner, ownerSite, ownerAction } = await setup();
    for (const body of [{}, { kind: 'html' }, { kind: 'llms-txt', extra: true }]) {
      const response = await request(server)
        .post(draftsPath(ownerSite, ownerAction))
        .set('Cookie', owner.cookie)
        .send(body);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION');
    }
  });

  it('answers 409 DRAFT_KIND_NOT_APPLICABLE for a kind the action does not take', async () => {
    const { server, owner, ownerSite, ownerAction } = await setup();
    const response = await request(server)
      .post(draftsPath(ownerSite, ownerAction))
      .set('Cookie', owner.cookie)
      .send({ kind: 'faq' });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('DRAFT_KIND_NOT_APPLICABLE');
  });

  it('answers 403 MONITORING_NOT_AVAILABLE without access', async () => {
    const { server, owner, ownerSite, ownerAction } = await setup();
    await db.prisma.subscription.updateMany({
      where: { accountId: owner.accountId },
      data: { status: 'canceled', currentPeriodEnd: new Date('2027-01-15T00:00:00Z') },
    });
    const response = await request(server)
      .post(draftsPath(ownerSite, ownerAction))
      .set('Cookie', owner.cookie)
      .send({ kind: 'llms-txt' });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('MONITORING_NOT_AVAILABLE');
  });

  it('allows 20 drafts per account per hour, then answers 429 RATE_LIMITED', async () => {
    const { server, owner, ownerSite, ownerAction } = await setup();
    for (let n = 0; n < 20; n += 1) {
      const response = await request(server)
        .post(draftsPath(ownerSite, ownerAction))
        .set('Cookie', owner.cookie)
        .send({ kind: 'llms-txt' });
      expect(response.status).toBe(201);
    }
    const refused = await request(server)
      .post(draftsPath(ownerSite, ownerAction))
      .set('Cookie', owner.cookie)
      .send({ kind: 'llms-txt' });
    expect(refused.status).toBe(429);
    expect(refused.body.error.code).toBe('RATE_LIMITED');
  });

  it('returns a brand with markup as plain text that cannot close its own block', async () => {
    const { server, owner, ownerSite, ownerAction } = await setup();
    await db.prisma.siteProfile.update({
      where: { id: owner.profileId },
      data: { name: '<script>alert(1)</script>' },
    });
    const llms = await request(server)
      .post(draftsPath(ownerSite, ownerAction))
      .set('Cookie', owner.cookie)
      .send({ kind: 'llms-txt' });
    expect(llms.status).toBe(201);
    expect(llms.body.data.contentText).not.toMatch(/<\/?script/iu);
  });
});
