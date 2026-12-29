import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { buildMonitoringApp, signInWithProfile } from '../../test-utils/monitoring-app.ts';
import { seedSubscription } from '../../test-utils/monitoring-seed.ts';

// A site belongs to one account. Another account's id answers 404, exactly as a
// missing one does, so the existence of someone else's site is never revealed.

describe('monitored sites ownership', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function setup() {
    const app = buildMonitoringApp(db.prisma);
    const owner = await signInWithProfile(app, 'owner@example.com');
    const intruder = await signInWithProfile(app, 'intruder@example.com');
    await seedSubscription(db.prisma, { accountId: owner.accountId });
    await seedSubscription(db.prisma, { accountId: intruder.accountId });
    const activated = await request(app)
      .post('/monitoring/sites')
      .set('Cookie', owner.cookie)
      .send({ siteProfileId: owner.profileId });
    expect(activated.status).toBe(201);
    return { app, owner, intruder, siteId: activated.body.data.id as string };
  }

  it('requires a session on every route', async () => {
    const { app, siteId, owner } = await setup();
    expect((await request(app).get('/monitoring/sites')).status).toBe(401);
    expect(
      (await request(app).post('/monitoring/sites').send({ siteProfileId: owner.profileId }))
        .status,
    ).toBe(401);
    expect((await request(app).post(`/monitoring/sites/${siteId}/pause`)).status).toBe(401);
    expect((await request(app).delete(`/monitoring/sites/${siteId}`)).status).toBe(401);
  });

  it("lists only the account's own sites", async () => {
    const { app, intruder, owner } = await setup();
    const mine = await request(app).get('/monitoring/sites').set('Cookie', owner.cookie);
    expect(mine.body.data.sites).toHaveLength(1);
    const theirs = await request(app).get('/monitoring/sites').set('Cookie', intruder.cookie);
    expect(theirs.body.data.sites).toEqual([]);
  });

  it('answers 404 when another account activates, pauses or removes a site it does not own', async () => {
    const { app, intruder, owner, siteId } = await setup();
    const activate = await request(app)
      .post('/monitoring/sites')
      .set('Cookie', intruder.cookie)
      .send({ siteProfileId: owner.profileId });
    expect(activate.status).toBe(404);
    const pause = await request(app)
      .post(`/monitoring/sites/${siteId}/pause`)
      .set('Cookie', intruder.cookie);
    expect(pause.status).toBe(404);
    const remove = await request(app)
      .delete(`/monitoring/sites/${siteId}`)
      .set('Cookie', intruder.cookie);
    expect(remove.status).toBe(404);
    const unchanged = await request(app).get('/monitoring/sites').set('Cookie', owner.cookie);
    expect(unchanged.body.data.sites[0]).toMatchObject({ id: siteId, status: 'active' });
  });

  it('answers 404 for a site id that does not exist, the same as for a foreign one', async () => {
    const { app, intruder } = await setup();
    const missing = await request(app)
      .post('/monitoring/sites/does-not-exist/pause')
      .set('Cookie', intruder.cookie);
    expect(missing.status).toBe(404);
  });

  it('rejects malformed input without touching the database', async () => {
    const { app, owner } = await setup();
    const bad = await request(app).post('/monitoring/sites').set('Cookie', owner.cookie).send({});
    expect(bad.status).toBe(400);
  });
});
