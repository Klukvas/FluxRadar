import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RequestRateLimiter, type RateLimitRule } from '../auth/rate-limit.ts';
import { silentLogger } from '../http/logger.ts';
import { createApp } from '../index.ts';
import { signInWithProfile, MONITORING_TEST_NOW } from '../test-utils/monitoring-app.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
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
});
