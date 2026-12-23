import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import {
  MONITORING_TEST_NOW,
  addProfile,
  buildMonitoringApp,
  signInWithProfile,
} from '../../test-utils/monitoring-app.ts';
import { seedMonitoredSite, seedSubscription } from '../../test-utils/monitoring-seed.ts';
import { countCountedQuestions } from './limits.ts';

describe('monitored site limits', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function activate(
    app: ReturnType<typeof buildMonitoringApp>,
    cookie: string,
    siteProfileId: string,
  ) {
    return request(app).post('/monitoring/sites').set('Cookie', cookie).send({ siteProfileId });
  }

  it('refuses activation without a subscription, and after the period ended', async () => {
    const app = buildMonitoringApp(db.prisma);
    const user = await signInWithProfile(app, 'none@example.com');
    const noSubscription = await activate(app, user.cookie, user.profileId);
    expect(noSubscription.status).toBe(403);
    expect(noSubscription.body.error.code).toBe('MONITORING_NOT_AVAILABLE');

    await seedSubscription(db.prisma, {
      accountId: user.accountId,
      currentPeriodStart: new Date('2026-11-10T12:00:00Z'),
      currentPeriodEnd: new Date('2026-12-10T12:00:00Z'),
    });
    expect((await activate(app, user.cookie, user.profileId)).status).toBe(403);
  });

  it('stops at the site limit of the tier', async () => {
    const app = buildMonitoringApp(db.prisma);
    const user = await signInWithProfile(app, 'monitor@example.com');
    await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Monitor' });
    const second = await addProfile(app, user, 'https://second.example.com');

    expect((await activate(app, user.cookie, user.profileId)).status).toBe(201);
    const refused = await activate(app, user.cookie, second);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('SITE_LIMIT_REACHED');
  });

  it('refuses a site that is already monitored', async () => {
    const app = buildMonitoringApp(db.prisma);
    const user = await signInWithProfile(app, 'twice@example.com');
    await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Pro' });
    await activate(app, user.cookie, user.profileId);
    const again = await activate(app, user.cookie, user.profileId);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('SITE_ALREADY_MONITORED');
  });

  it('limits swapping: site limit plus one activation per billing period', async () => {
    const app = buildMonitoringApp(db.prisma);
    const user = await signInWithProfile(app, 'swap@example.com');
    await seedSubscription(db.prisma, { accountId: user.accountId, tier: 'Monitor' });
    const other = await addProfile(app, user, 'https://other.example.com');
    const further = await addProfile(app, user, 'https://further.example.com');

    const first = await activate(app, user.cookie, user.profileId);
    await request(app)
      .post(`/monitoring/sites/${first.body.data.id}/pause`)
      .set('Cookie', user.cookie);
    const second = await activate(app, user.cookie, other);
    expect(second.status).toBe(201);
    await request(app)
      .post(`/monitoring/sites/${second.body.data.id}/pause`)
      .set('Cookie', user.cookie);

    // A third site that was not active this period is a third swap.
    const third = await activate(app, user.cookie, further);
    expect(third.status).toBe(409);
    expect(third.body.error.code).toBe('SITE_SWAP_LIMIT_REACHED');

    const listed = await request(app).get('/monitoring/sites').set('Cookie', user.cookie);
    expect(listed.body.data.limits).toMatchObject({
      siteLimit: 1,
      activeSites: 0,
      activationsUsed: 2,
      activationsAllowed: 2,
    });
  });

  it('counts swaps per service month of an annual period', async () => {
    let now = MONITORING_TEST_NOW;
    const app = buildMonitoringApp(db.prisma, { now: () => now });
    const user = await signInWithProfile(app, 'annual@example.com');
    await seedSubscription(db.prisma, {
      accountId: user.accountId,
      tier: 'Monitor',
      billingPeriod: 'year',
      currentPeriodStart: new Date('2027-01-10T12:00:00Z'),
    });
    const other = await addProfile(app, user, 'https://annual-other.example.com');
    const further = await addProfile(app, user, 'https://annual-further.example.com');

    const first = await activate(app, user.cookie, user.profileId);
    await request(app)
      .post(`/monitoring/sites/${first.body.data.id}/pause`)
      .set('Cookie', user.cookie);
    const second = await activate(app, user.cookie, other);
    await request(app)
      .post(`/monitoring/sites/${second.body.data.id}/pause`)
      .set('Cookie', user.cookie);
    expect((await activate(app, user.cookie, further)).status).toBe(409);

    // Sessions are clock-bound too: a month later the customer signs in again.
    now = new Date('2027-02-15T10:00:00Z');
    const login = await request(app)
      .post('/auth/login')
      .send({ email: 'annual@example.com', password: 'correct-horse-1' });
    const laterCookie = login.headers['set-cookie']?.[0]?.split(';', 1)[0] ?? '';
    expect((await activate(app, laterCookie, further)).status).toBe(201);
  });

  it("keeps a paused site's questions out of the question count", async () => {
    const app = buildMonitoringApp(db.prisma);
    const user = await signInWithProfile(app, 'questions@example.com');
    const subscription = await seedSubscription(db.prisma, { accountId: user.accountId });
    const second = await addProfile(app, user, 'https://questions-two.example.com');
    const active = await seedMonitoredSite(db.prisma, {
      accountId: user.accountId,
      siteProfileId: user.profileId,
      subscriptionId: subscription.id,
    });
    const paused = await seedMonitoredSite(db.prisma, {
      accountId: user.accountId,
      siteProfileId: second,
      subscriptionId: subscription.id,
      status: 'paused',
    });
    for (const [site, count] of [
      [active, 3],
      [paused, 5],
    ] as const) {
      for (let index = 0; index < count; index += 1) {
        await db.prisma.monitoredQuestion.create({
          data: {
            monitoredSiteId: site.id,
            accountId: user.accountId,
            text: `q ${site.id} ${index}`,
            normalizedHash: `h-${site.id}-${index}`,
            language: 'en',
            source: 'manual',
          },
        });
      }
    }
    expect(await countCountedQuestions(db.prisma, user.accountId)).toBe(3);
  });

  it('refuses Polish for a domain that is not .pl, and Russian is never a default', async () => {
    const app = buildMonitoringApp(db.prisma);
    const user = await signInWithProfile(app, 'lang@example.com');
    await seedSubscription(db.prisma, { accountId: user.accountId });
    const polish = await request(app)
      .post('/monitoring/sites')
      .set('Cookie', user.cookie)
      .send({ siteProfileId: user.profileId, marketLanguage: 'pl' });
    expect(polish.status).toBe(400);
    const defaulted = await activate(app, user.cookie, user.profileId);
    expect(defaulted.body.data.marketLanguage).not.toBe('ru');
  });

  it.each([
    ['uk', 'uk'],
    ['en', 'en'],
    ['ru', 'en'],
    [null, 'en'],
  ] as const)(
    'defaults a site whose language is %s to %s, never to Russian',
    async (profileLanguage, expected) => {
      const app = buildMonitoringApp(db.prisma);
      const user = await signInWithProfile(app, `default-${profileLanguage}@example.com`);
      await seedSubscription(db.prisma, { accountId: user.accountId });
      await db.prisma.siteProfile.update({
        where: { id: user.profileId },
        data: { language: profileLanguage },
      });
      const activated = await activate(app, user.cookie, user.profileId);
      expect(activated.status).toBe(201);
      expect(activated.body.data.marketLanguage).toBe(expected);
    },
  );

  it('uses Russian only when the customer picks it', async () => {
    const app = buildMonitoringApp(db.prisma);
    const user = await signInWithProfile(app, 'picks-ru@example.com');
    await seedSubscription(db.prisma, { accountId: user.accountId });
    const activated = await request(app)
      .post('/monitoring/sites')
      .set('Cookie', user.cookie)
      .send({ siteProfileId: user.profileId, marketLanguage: 'ru' });
    expect(activated.status).toBe(201);
    expect(activated.body.data.marketLanguage).toBe('ru');
  });

  it('never leaves a monitored site on a domain the profile no longer has', async () => {
    // The domain-freeze check and an activation race for the same account: either
    // the change is refused, or it lands first and the site takes the new domain.
    for (let round = 0; round < 5; round += 1) {
      const app = buildMonitoringApp(db.prisma);
      const user = await signInWithProfile(app, `race-${round}@example.com`);
      await seedSubscription(db.prisma, { accountId: user.accountId });
      const next = `https://renamed-${round}.example.com`;

      await Promise.allSettled([
        activate(app, user.cookie, user.profileId),
        request(app)
          .patch(`/profiles/${user.profileId}`)
          .set('Cookie', user.cookie)
          .send({ domain: next }),
      ]);

      const profile = await db.prisma.siteProfile.findUniqueOrThrow({
        where: { id: user.profileId },
      });
      const site = await db.prisma.monitoredSite.findFirst({
        where: { siteProfileId: user.profileId },
      });
      expect(site).not.toBeNull();
      expect(site?.domain).toBe(profile.domain);
    }
  });

  describe('guards on the profile of a monitored site', () => {
    it('freezes the domain and blocks deletion while the site is monitored', async () => {
      const app = buildMonitoringApp(db.prisma);
      const user = await signInWithProfile(app, 'frozen@example.com');
      await seedSubscription(db.prisma, { accountId: user.accountId });
      const activated = await activate(app, user.cookie, user.profileId);

      const rename = await request(app)
        .patch(`/profiles/${user.profileId}`)
        .set('Cookie', user.cookie)
        .send({ domain: 'https://changed.example.com' });
      expect(rename.status).toBe(409);
      expect(rename.body.error.code).toBe('PROFILE_IS_MONITORED');

      const blocked = await request(app)
        .delete(`/profiles/${user.profileId}`)
        .set('Cookie', user.cookie);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe('PROFILE_IS_MONITORED');

      await request(app)
        .delete(`/monitoring/sites/${activated.body.data.id}`)
        .set('Cookie', user.cookie);
      // Removing it releases the slot but not the freeze: the row keeps the
      // history, and a changed domain would re-attach that history to another site.
      const afterRemoval = await request(app)
        .patch(`/profiles/${user.profileId}`)
        .set('Cookie', user.cookie)
        .send({ domain: 'https://changed.example.com' });
      expect(afterRemoval.status).toBe(409);
      expect(afterRemoval.body.error.code).toBe('PROFILE_IS_MONITORED');
      const allowed = await request(app)
        .delete(`/profiles/${user.profileId}`)
        .set('Cookie', user.cookie);
      expect(allowed.status).toBe(200);
    });
  });
});
