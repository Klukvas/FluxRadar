import { createServer, type Server } from 'node:http';

import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { actionItemViewSchema, actionsListResponseSchema } from '@fluxradar/contracts';

import {
  addProfile,
  buildMonitoringApp,
  signInWithProfile,
  type SignedInUser,
} from '../../test-utils/monitoring-app.ts';
import { seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedConsent, seedQuestion, seedResult, seedRun } from '../dashboard/test-support.ts';
import { seedHealthRun } from './test-support.ts';

// Supertest binds a wildcard port; binding to loopback keeps a stray listener of a parallel run
// from answering instead (see dashboard-ownership.db.test.ts).
const asApp = (server: Server): Express => server as unknown as Express;

async function listenOnLoopback(app: Express): Promise<Server> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

// The action list belongs to the account that owns the site. A foreign site, a foreign action and
// an action of another site of the same account all answer 404, exactly as a missing one does;
// writes need access, and `writable` says so.

describeDb('action list routes', () => {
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
    const owner = await signInWithProfile(asApp(server), 'owner@example.com');
    const intruder = await signInWithProfile(asApp(server), 'intruder@example.com');
    for (const user of [owner, intruder]) {
      await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Pro' });
      await seedConsent(db.prisma, user.accountId);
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
    await seedHealthRun(
      db.prisma,
      { siteId: ownerSite },
      {
        periodKey: '2027-W02',
        finishedAt: new Date('2027-01-18T09:00:00Z'),
        findings: [{ kind: 'robots-blocks-ai', agents: ['GPTBot'], purposes: ['search'] }],
      },
    );
    await seedHealthRun(
      db.prisma,
      { siteId: ownerSecondSite },
      {
        periodKey: '2027-W02',
        finishedAt: new Date('2027-01-18T09:00:00Z'),
        findings: [{ kind: 'certificate-expiring', validTo: '2027-01-30', daysLeft: 10 }],
      },
    );
    await seedHealthRun(
      db.prisma,
      { siteId: intruderSite },
      {
        periodKey: '2027-W02',
        finishedAt: new Date('2027-01-18T09:00:00Z'),
        findings: [{ kind: 'llms-txt-missing' }],
      },
    );
    return { server, owner, intruder, ownerSite, ownerSecondSite, intruderSite };
  }

  const listPath = (siteId: string) => `/monitoring/sites/${siteId}/actions`;
  const writePath = (siteId: string, actionId: string, command = 'done') =>
    `${listPath(siteId)}/${actionId}/${command}`;

  async function actionIdOf(server: Server, user: SignedInUser, siteId: string): Promise<string> {
    const response = await request(server).get(listPath(siteId)).set('Cookie', user.cookie);
    expect(response.status).toBe(200);
    return actionsListResponseSchema.parse(response.body.data).items[0]?.id ?? '';
  }

  it('answers 401 without a session on every route', async () => {
    const { server, ownerSite } = await setup();
    expect((await request(server).get(listPath(ownerSite))).status).toBe(401);
    for (const command of ['done', 'dismiss', 'reopen']) {
      expect((await request(server).post(writePath(ownerSite, 'any', command))).status).toBe(401);
    }
  });

  it('returns the owner their list, valid against the contract, with writable and no answer text', async () => {
    const { server, owner, ownerSite } = await setup();
    const site = { id: ownerSite, accountId: owner.accountId };
    const run = await seedRun(db.prisma, { site, periodKey: '2027-W03' });
    await seedResult(db.prisma, {
      run,
      question: await seedQuestion(db.prisma, { site }),
      engine: 'chatgpt',
      mentioned: false,
      rawText: 'OWNER-ONLY-ANSWER',
      competitors: [{ name: 'Owner Rival', source: 'extracted', domain: null }],
      citations: [
        {
          url: 'https://owner-source.example/',
          title: 'Owner Rival page',
          domain: 'owner-source.example',
        },
      ],
    });
    const response = await request(server).get(listPath(ownerSite)).set('Cookie', owner.cookie);
    expect(response.status).toBe(200);
    const body = actionsListResponseSchema.parse(response.body.data);
    expect(body.writable).toBe(true);
    expect(body.items[0]).toMatchObject({
      kind: 'fix-health',
      severity: 'critical',
      status: 'open',
    });
    expect(JSON.stringify(response.body)).not.toMatch(/OWNER-ONLY-ANSWER|Owner Rival|owner-source/);
  });

  it('answers 404 for a foreign site on a read and on every write, and changes nothing', async () => {
    const { server, owner, intruder, ownerSite } = await setup();
    const actionId = await actionIdOf(server, owner, ownerSite);
    expect(
      (await request(server).get(listPath(ownerSite)).set('Cookie', intruder.cookie)).status,
    ).toBe(404);
    for (const command of ['done', 'dismiss', 'reopen']) {
      const response = await request(server)
        .post(writePath(ownerSite, actionId, command))
        .set('Cookie', intruder.cookie);
      expect(response.status).toBe(404);
    }
    expect((await db.prisma.actionItem.findUniqueOrThrow({ where: { id: actionId } })).status).toBe(
      'open',
    );
  });

  it('answers 404 for an action of another account or of another site of the same account', async () => {
    const { server, owner, intruder, ownerSite, ownerSecondSite, intruderSite } = await setup();
    const ownerAction = await actionIdOf(server, owner, ownerSite);
    const intruderAction = await actionIdOf(server, intruder, intruderSite);
    // the owner's own site, but the intruder's action
    expect(
      (await request(server).post(writePath(ownerSite, intruderAction)).set('Cookie', owner.cookie))
        .status,
    ).toBe(404);
    // the owner's second site, but the first site's action
    expect(
      (
        await request(server)
          .post(writePath(ownerSecondSite, ownerAction))
          .set('Cookie', owner.cookie)
      ).status,
    ).toBe(404);
    // an action that does not exist at all
    expect(
      (
        await request(server)
          .post(writePath(ownerSite, 'does-not-exist'))
          .set('Cookie', owner.cookie)
      ).status,
    ).toBe(404);
    expect(
      (await db.prisma.actionItem.findUniqueOrThrow({ where: { id: intruderAction } })).status,
    ).toBe('open');
    expect(
      (await db.prisma.actionItem.findUniqueOrThrow({ where: { id: ownerAction } })).status,
    ).toBe('open');
  });

  it('lets the owner mark done, reopen and dismiss, answering the item as the list shows it', async () => {
    const { server, owner, ownerSite } = await setup();
    const actionId = await actionIdOf(server, owner, ownerSite);
    const done = await request(server)
      .post(writePath(ownerSite, actionId, 'done'))
      .set('Cookie', owner.cookie)
      .send({});
    expect(done.status).toBe(200);
    expect(actionItemViewSchema.parse(done.body.data)).toMatchObject({
      status: 'done',
      id: actionId,
    });
    const reopened = await request(server)
      .post(writePath(ownerSite, actionId, 'reopen'))
      .set('Cookie', owner.cookie);
    expect(reopened.body.data.status).toBe('open');
    const dismissed = await request(server)
      .post(writePath(ownerSite, actionId, 'dismiss'))
      .set('Cookie', owner.cookie);
    expect(dismissed.body.data.status).toBe('dismissed');
    expect(
      (
        await request(server)
          .post(writePath(ownerSite, actionId, 'done'))
          .set('Cookie', owner.cookie)
      ).status,
    ).toBe(409);
  });

  it('validates input: a malformed id is a 404 and a body with fields is a 400', async () => {
    const { server, owner, ownerSite } = await setup();
    const actionId = await actionIdOf(server, owner, ownerSite);
    expect(
      (await request(server).get(listPath('bad id!')).set('Cookie', owner.cookie)).status,
    ).toBe(404);
    expect(
      (await request(server).post(writePath(ownerSite, 'bad id!')).set('Cookie', owner.cookie))
        .status,
    ).toBe(404);
    const body = await request(server)
      .post(writePath(ownerSite, actionId))
      .set('Cookie', owner.cookie)
      .send({ status: 'done' });
    expect(body.status).toBe(400);
  });

  it('keeps reads and refuses writes once the subscription has ended, with writable false', async () => {
    const { server, owner, ownerSite } = await setup();
    const actionId = await actionIdOf(server, owner, ownerSite);
    await db.prisma.subscription.updateMany({
      where: { accountId: owner.accountId },
      data: { status: 'canceled', accountActiveKey: null },
    });
    const response = await request(server).get(listPath(ownerSite)).set('Cookie', owner.cookie);
    expect(response.status).toBe(200);
    const body = actionsListResponseSchema.parse(response.body.data);
    expect(body.writable).toBe(false);
    expect(body.items.map((item) => item.id)).toContain(actionId);
    const write = await request(server)
      .post(writePath(ownerSite, actionId))
      .set('Cookie', owner.cookie);
    expect(write.status).toBe(403);
    expect((await db.prisma.actionItem.findUniqueOrThrow({ where: { id: actionId } })).status).toBe(
      'open',
    );
  });

  it('is writable in the grace period of a past-due subscription', async () => {
    const { server, owner, ownerSite } = await setup();
    await db.prisma.subscription.updateMany({
      where: { accountId: owner.accountId },
      data: { status: 'past_due', pastDueSince: new Date('2027-01-18T10:00:00Z') },
    });
    const response = await request(server).get(listPath(ownerSite)).set('Cookie', owner.cookie);
    expect(actionsListResponseSchema.parse(response.body.data).writable).toBe(true);
  });
});
