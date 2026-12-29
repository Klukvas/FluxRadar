// The two seams that were stubs while the parts were built, run on the merged code with nothing
// mocked: the digest reads its actions through the real `topActionsForDigest`, and the action list
// route answers its drafts block from the real `draftAvailability` (PLAN-678 §6.3, item 6).

import type { Server } from 'node:http';
import { createServer } from 'node:http';

import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { actionsListResponseSchema } from '@fluxradar/contracts';

import { silentLogger } from '../../http/logger.ts';
import { buildMonitoringApp, signInWithProfile } from '../../test-utils/monitoring-app.ts';
import { seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedConsent } from '../dashboard/test-support.ts';
import { actionsReader, type NotificationDeps } from '../alerts/delivery.ts';
import { seedActionsWorld, seedHealthRun, FIRST_NOW } from './test-support.ts';

describeDb('actions wiring on the merged code', () => {
  let db: TestDb;
  const servers: Server[] = [];

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
    await db.cleanup();
  });

  it('puts the real top actions in the digest reader, not an empty list', async () => {
    const world = await seedActionsWorld(db.prisma);
    await seedHealthRun(db.prisma, world, {
      periodKey: '2027-W03',
      finishedAt: new Date('2027-01-19T09:00:00Z'),
      findings: [{ kind: 'llms-txt-missing' }],
    });
    const deps = {
      prisma: db.prisma,
      now: () => FIRST_NOW,
      logger: silentLogger,
      graceDays: 7,
    } as unknown as NotificationDeps;

    const actions = await actionsReader(deps)(world.accountId);

    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ kind: 'add-llms-txt', domain: world.domain });
  });

  it('answers the list route with the real draft slots: ten left, then FAQ off with the model', async () => {
    const answered = async (env: Record<string, string>) => {
      const app = buildMonitoringApp(db.prisma, { env });
      const server = createServer(app as unknown as Express);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      servers.push(server);
      return server;
    };
    const normal = await answered({});
    const user = await signInWithProfile(normal as unknown as Express, 'wiring@example.com');
    await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Pro' });
    await seedConsent(db.prisma, user.accountId);
    const site = await request(normal)
      .post('/monitoring/sites')
      .set('Cookie', user.cookie)
      .send({ siteProfileId: user.profileId });
    expect(site.status).toBe(201);
    const siteId = site.body.data.id as string;
    await seedHealthRun(
      db.prisma,
      { siteId },
      {
        periodKey: '2027-W02',
        finishedAt: new Date('2027-01-18T09:00:00Z'),
        findings: [{ kind: 'llms-txt-missing' }],
      },
    );
    const read = async (server: Server) =>
      actionsListResponseSchema.parse(
        (
          await request(server)
            .get(`/monitoring/sites/${siteId}/actions`)
            .set('Cookie', user.cookie)
            .expect(200)
        ).body.data,
      );

    expect(await read(normal)).toMatchObject({ draftsAvailable: true, draftsLeftThisMonth: 10 });

    // A draft model that fails the bound check turns FAQ drafts off for the list and the routes alike.
    const dear = await answered({ MONITORING_DRAFT_MODEL: 'gemini-3.8-flash' });
    expect(await read(dear)).toMatchObject({ draftsAvailable: true, draftsLeftThisMonth: 0 });
  });
});
