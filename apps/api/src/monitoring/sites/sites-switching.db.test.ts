// Switching sites on: resuming is not a swap, the limit holds under concurrency,
// and nothing is switched on during grace.

import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import {
  MONITORING_TEST_NOW,
  addProfile,
  buildMonitoringApp,
  signInWithProfile,
} from '../../test-utils/monitoring-app.ts';
import { seedSubscription } from '../../test-utils/monitoring-seed.ts';

describe('switching monitored sites on', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  type App = ReturnType<typeof buildMonitoringApp>;

  const activate = (app: App, cookie: string, siteProfileId: string) =>
    request(app).post('/monitoring/sites').set('Cookie', cookie).send({ siteProfileId });
  const pause = (app: App, cookie: string, siteId: string) =>
    request(app).post(`/monitoring/sites/${siteId}/pause`).set('Cookie', cookie);
  const resume = (app: App, cookie: string, siteId: string) =>
    request(app).post(`/monitoring/sites/${siteId}/resume`).set('Cookie', cookie);
  const limitsOf = async (app: App, cookie: string) =>
    (await request(app).get('/monitoring/sites').set('Cookie', cookie)).body.data.limits;

  it('two simultaneous activations at limit - 1 let exactly one through', async () => {
    const app = buildMonitoringApp(db.prisma);
    const user = await signInWithProfile(app, 'race@example.com');
    const subscription = await seedSubscription(db.prisma, {
      accountId: user.accountId,
      tier: 'Pro',
    });
    const profiles = [
      user.profileId,
      await addProfile(app, user, 'https://race-two.example.com'),
      await addProfile(app, user, 'https://race-three.example.com'),
      await addProfile(app, user, 'https://race-four.example.com'),
    ];
    // Pro allows 3 sites: two are on, so one place is left for two racers.
    expect((await activate(app, user.cookie, profiles[0]!)).status).toBe(201);
    expect((await activate(app, user.cookie, profiles[1]!)).status).toBe(201);

    const outcomes = await Promise.allSettled([
      activate(app, user.cookie, profiles[2]!),
      activate(app, user.cookie, profiles[3]!),
    ]);
    const statuses = outcomes.map((outcome) =>
      outcome.status === 'fulfilled' ? outcome.value.status : 0,
    );
    expect(statuses.sort()).toEqual([201, 409]);
    const refused = outcomes.find(
      (outcome) => outcome.status === 'fulfilled' && outcome.value.status === 409,
    );
    expect(refused?.status === 'fulfilled' ? refused.value.body.error.code : null).toBe(
      'SITE_LIMIT_REACHED',
    );

    expect(
      await db.prisma.monitoredSite.count({
        where: { accountId: user.accountId, status: 'active' },
      }),
    ).toBe(3);
    // One SiteActivation per site that was switched on: three, never four.
    expect(
      await db.prisma.siteActivation.count({ where: { subscriptionId: subscription.id } }),
    ).toBe(3);
  });

  describe('resuming a paused site', () => {
    it('is not a swap, so it works with the swap allowance used up', async () => {
      const app = buildMonitoringApp(db.prisma);
      const user = await signInWithProfile(app, 'resume@example.com');
      await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Monitor' });
      const other = await addProfile(app, user, 'https://resume-other.example.com');
      const further = await addProfile(app, user, 'https://resume-further.example.com');

      const first = await activate(app, user.cookie, user.profileId);
      await pause(app, user.cookie, first.body.data.id);
      const second = await activate(app, user.cookie, other);
      await pause(app, user.cookie, second.body.data.id);
      expect((await limitsOf(app, user.cookie)).activationsUsed).toBe(2);
      expect((await activate(app, user.cookie, further)).status).toBe(409);

      const resumed = await resume(app, user.cookie, first.body.data.id);
      expect(resumed.status).toBe(200);
      expect(resumed.body.data).toMatchObject({ id: first.body.data.id, status: 'active' });
      expect((await limitsOf(app, user.cookie)).activationsUsed).toBe(2);

      // The other paused site comes back the same way, once the slot is free.
      await pause(app, user.cookie, first.body.data.id);
      expect((await resume(app, user.cookie, second.body.data.id)).status).toBe(200);
      expect((await limitsOf(app, user.cookie)).activationsUsed).toBe(2);
    });

    it('still respects the site limit', async () => {
      const app = buildMonitoringApp(db.prisma);
      const user = await signInWithProfile(app, 'resume-limit@example.com');
      await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Monitor' });
      const other = await addProfile(app, user, 'https://resume-limit-other.example.com');
      const first = await activate(app, user.cookie, user.profileId);
      await pause(app, user.cookie, first.body.data.id);
      expect((await activate(app, user.cookie, other)).status).toBe(201);

      const refused = await resume(app, user.cookie, first.body.data.id);
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('SITE_LIMIT_REACHED');
    });

    it('brings back a site a downgrade paused without counting a swap', async () => {
      const app = buildMonitoringApp(db.prisma);
      const user = await signInWithProfile(app, 'downgrade@example.com');
      await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Pro' });
      const first = await activate(app, user.cookie, user.profileId);
      const paused = await db.prisma.monitoredSite.update({
        where: { id: first.body.data.id },
        data: { status: 'paused', pausedReason: 'downgrade', pausedAt: MONITORING_TEST_NOW },
      });
      const before = (await limitsOf(app, user.cookie)).activationsUsed;
      const resumed = await resume(app, user.cookie, paused.id);
      expect(resumed.status).toBe(200);
      expect((await limitsOf(app, user.cookie)).activationsUsed).toBe(before);
    });

    it('counts as a swap when the site was not active in this service month', async () => {
      let now = MONITORING_TEST_NOW;
      const app = buildMonitoringApp(db.prisma, { now: () => now });
      const user = await signInWithProfile(app, 'stale@example.com');
      await seedSubscription(db.prisma, {
        accountId: user.accountId,
        tier: 'Monitor',
        billingPeriod: 'year',
        currentPeriodStart: new Date('2027-01-10T12:00:00Z'),
      });
      const first = await activate(app, user.cookie, user.profileId);
      await pause(app, user.cookie, first.body.data.id);

      now = new Date('2027-03-15T10:00:00Z');
      const login = await request(app)
        .post('/auth/login')
        .send({ email: 'stale@example.com', password: 'correct-horse-1' });
      const cookie = login.headers['set-cookie']?.[0]?.split(';', 1)[0] ?? '';
      expect((await resume(app, cookie, first.body.data.id)).status).toBe(200);
      expect((await limitsOf(app, cookie)).activationsUsed).toBe(1);
    });

    it('does not find a removed site, or somebody else’s', async () => {
      const app = buildMonitoringApp(db.prisma);
      const user = await signInWithProfile(app, 'gone@example.com');
      const stranger = await signInWithProfile(app, 'stranger@example.com');
      await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Pro' });
      await seedSubscription(db.prisma, { accountId: stranger.accountId, tier: 'Pro' });
      const first = await activate(app, user.cookie, user.profileId);
      await request(app)
        .delete(`/monitoring/sites/${first.body.data.id}`)
        .set('Cookie', user.cookie);
      expect((await resume(app, user.cookie, first.body.data.id)).status).toBe(404);
      expect((await resume(app, stranger.cookie, first.body.data.id)).status).toBe(404);
    });
  });

  describe('during the grace period', () => {
    it('refuses to activate or resume, and says why', async () => {
      const app = buildMonitoringApp(db.prisma);
      const user = await signInWithProfile(app, 'grace@example.com');
      const other = await addProfile(app, user, 'https://grace-other.example.com');
      const subscription = await seedSubscription(db.prisma, {
        accountId: user.accountId,
        tier: 'Pro',
      });
      const first = await activate(app, user.cookie, user.profileId);
      await pause(app, user.cookie, first.body.data.id);
      await db.prisma.subscription.update({
        where: { id: subscription.id },
        data: {
          status: 'past_due',
          pastDueSince: new Date(MONITORING_TEST_NOW.getTime() - 2 * 24 * 60 * 60 * 1000),
        },
      });

      const activation = await activate(app, user.cookie, other);
      expect(activation.status).toBe(409);
      expect(activation.body.error.code).toBe('MONITORING_IN_GRACE');
      const resumption = await resume(app, user.cookie, first.body.data.id);
      expect(resumption.status).toBe(409);
      expect(resumption.body.error.code).toBe('MONITORING_IN_GRACE');
      expect(
        await db.prisma.monitoredSite.count({
          where: { accountId: user.accountId, status: 'active' },
        }),
      ).toBe(0);
    });
  });
});
