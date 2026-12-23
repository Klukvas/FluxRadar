import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RequestRateLimiter, type RateLimitRule } from '../auth/rate-limit.ts';
import { silentLogger } from '../http/logger.ts';
import { createApp } from '../index.ts';
import { signInWithProfile, MONITORING_TEST_NOW } from '../test-utils/monitoring-app.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { DASHBOARD_READ_LIMITS } from './dashboard/routes.ts';
import { monitoringRuntimePlan } from './runtime-plan.ts';

class RecordingLimiter extends RequestRateLimiter {
  readonly actions = new Set<string>();

  override assertAllowedAll(rules: readonly RateLimitRule[], message?: string): void {
    for (const rule of rules) this.actions.add(rule.key.split(':', 1)[0] ?? rule.key);
    super.assertAllowedAll(rules, message);
  }
}

describe('the monitoring router shares the app request limiter', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  it('counts subscription writes and site writes on the one limiter it was given', async () => {
    const limiter = new RecordingLimiter();
    const app = createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      now: () => MONITORING_TEST_NOW,
      optInAiProviders: [],
      requestRateLimiter: limiter,
      monitoring: monitoringRuntimePlan({ MONITORING_ENABLED: 'true' }),
    });
    const user = await signInWithProfile(app, 'limited@example.com');

    await request(app)
      .post('/monitoring/subscription/checkout/abandon')
      .set('Cookie', user.cookie)
      .send({});
    await request(app)
      .post('/monitoring/sites')
      .set('Cookie', user.cookie)
      .send({ siteProfileId: user.profileId });

    expect(limiter.actions).toContain('monitoring-subscription-write');
    expect(limiter.actions).toContain('monitoring-site-write');
  });

  it('counts dashboard and question-detail reads on that same limiter', async () => {
    const limiter = new RecordingLimiter();
    const app = createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      now: () => MONITORING_TEST_NOW,
      optInAiProviders: [],
      requestRateLimiter: limiter,
      monitoring: monitoringRuntimePlan({ MONITORING_ENABLED: 'true' }),
    });
    const user = await signInWithProfile(app, 'reader@example.com');

    // The site does not exist: the read is counted before the lookup answers 404.
    await request(app).get('/monitoring/sites/none/dashboard').set('Cookie', user.cookie);
    expect(limiter.actions).toContain('monitoring-dashboard-read');

    limiter.actions.clear();
    await request(app)
      .get('/monitoring/sites/none/questions/none/results')
      .set('Cookie', user.cookie);
    expect(limiter.actions).toContain('monitoring-dashboard-read');
  });

  it('stops a reader that polls past the account limit', async () => {
    const limiter = new RecordingLimiter();
    const app = createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      now: () => MONITORING_TEST_NOW,
      optInAiProviders: [],
      requestRateLimiter: limiter,
      monitoring: monitoringRuntimePlan({ MONITORING_ENABLED: 'true' }),
    });
    const user = await signInWithProfile(app, 'poller@example.com');
    let status = 0;
    for (let read = 0; read <= DASHBOARD_READ_LIMITS.account; read += 1) {
      status = (
        await request(app).get('/monitoring/sites/none/dashboard').set('Cookie', user.cookie)
      ).status;
    }
    expect(status).toBe(429);
  });
});
