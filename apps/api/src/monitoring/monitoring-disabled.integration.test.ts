import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../index.ts';
import { silentLogger } from '../http/logger.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { buildMonitoringApp, signInWithProfile } from '../test-utils/monitoring-app.ts';
import { monitoringRuntimePlan } from './runtime-plan.ts';

// With no MONITORING_* variable the application is what it was before the
// feature existed: its paths do not exist, and the pricing read says so.

const TELEGRAM_DELETE_PATHS = ['/monitoring/telegram/link-code', '/monitoring/telegram/link'];

describe('monitoring disabled', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  function disabledApp() {
    return createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      optInAiProviders: [],
      monitoring: monitoringRuntimePlan({}),
    });
  }

  it('answers 404 for monitoring paths, signed in or not', async () => {
    const app = disabledApp();
    expect((await request(app).get('/monitoring/sites')).status).toBe(404);
    const user = await signInWithProfile(app, 'off@example.com');
    const signedIn = await request(app).get('/monitoring/sites').set('Cookie', user.cookie);
    expect(signedIn.status).toBe(404);
    expect(
      (await request(app).post('/monitoring/sites').set('Cookie', user.cookie).send({})).status,
    ).toBe(404);
  });

  it.each(TELEGRAM_DELETE_PATHS)('answers 404 for DELETE %s, signed in or not', async (path) => {
    const app = disabledApp();
    expect((await request(app).delete(path)).status).toBe(404);
    const user = await signInWithProfile(app, 'off-telegram@example.com');
    expect((await request(app).delete(path).set('Cookie', user.cookie)).status).toBe(404);
  });

  // D-C61 (a): an opt-out keeps working after the owner turns the flag off. Only the POST may
  // change state, and the GET only ever redirects: the POST answers exactly 200 and the GET exactly
  // 303, never 401 or 5xx, and no row is written.
  it('keeps the unsubscribe path outside the flag and changing nothing for an unknown token', async () => {
    const app = disabledApp();
    const token = 'x'.repeat(43);
    const rowCounts = async () =>
      Promise.all([
        db.prisma.monitoringSettings.count(),
        db.prisma.emailNotification.count(),
        db.prisma.account.count(),
      ]);
    const before = await rowCounts();
    const post = await request(app)
      .post(`/monitoring/unsubscribe?token=${token}&kind=digest`)
      .type('form')
      .send({ 'List-Unsubscribe': 'One-Click' });
    expect(post.status).toBe(200);
    const get = await request(app)
      .get(`/monitoring/unsubscribe?token=${token}&kind=digest`)
      .redirects(0);
    expect(get.status).toBe(303);
    expect(get.headers.location).not.toMatch(/^https?:/);
    expect(await rowCounts()).toEqual(before);
    // Every other monitoring path is still gone.
    expect((await request(app).post('/monitoring/notifications').send({})).status).toBe(404);
  });

  it('answers 404 for the free snapshot routes, signed in or not', async () => {
    const app = disabledApp();
    const user = await signInWithProfile(app, 'off-snapshot@example.com');
    for (const cookie of ['', user.cookie]) {
      for (const [method, path] of [
        ['get', '/monitoring/snapshot'],
        ['get', '/monitoring/snapshot/any'],
        ['post', '/monitoring/snapshot'],
      ] as const) {
        expect((await request(app)[method](path).set('Cookie', cookie)).status).toBe(404);
      }
    }
  });

  it('reports monitoring as off in the public prices', async () => {
    const prices = await request(disabledApp()).get('/billing/prices');
    expect(prices.status).toBe(200);
    expect(prices.body.data.monitoringEnabled).toBe(false);
    expect(prices.body.data.subscriptions).toBeNull();
  });

  it('boots with the default environment and keeps the existing surface working', async () => {
    const app = disabledApp();
    const user = await signInWithProfile(app, 'surface@example.com');
    const profiles = await request(app).get('/profiles').set('Cookie', user.cookie);
    expect(profiles.status).toBe(200);
  });

  it('turns the same paths on, behind authentication, when monitoring is enabled', async () => {
    const app = buildMonitoringApp(db.prisma);
    expect((await request(app).get('/monitoring/sites')).status).toBe(401);
    for (const path of TELEGRAM_DELETE_PATHS) {
      expect((await request(app).delete(path)).status).toBe(401);
    }
    const user = await signInWithProfile(app, 'on@example.com');
    const sites = await request(app).get('/monitoring/sites').set('Cookie', user.cookie);
    expect(sites.status).toBe(200);
    expect(sites.body.data).toEqual({
      access: { state: 'none', reason: 'no-subscription', accessEndsAt: null },
      limits: null,
      sites: [],
    });
    const prices = await request(app).get('/billing/prices');
    expect(prices.body.data.monitoringEnabled).toBe(true);
    expect(prices.body.data.subscriptions.tiers).toHaveLength(3);
  });
});
