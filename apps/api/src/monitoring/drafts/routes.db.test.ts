// The write limit of the drafts route: whichever of its two rules refuses, the message names
// that rule's own limit.

import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RequestRateLimiter, type RateLimitRule } from '../../auth/rate-limit.ts';
import { silentLogger } from '../../http/logger.ts';
import { createApp } from '../../index.ts';
import { MONITORING_TEST_NOW, signInWithProfile } from '../../test-utils/monitoring-app.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { resetFaqDraftChecks } from './draft-deps.ts';
import { DRAFT_WRITE_LIMITS, DRAFT_WRITE_LIMIT_MESSAGE } from './routes.ts';

class RecordingLimiter extends RequestRateLimiter {
  readonly keys: string[] = [];

  override assertAllowedAll(rules: readonly RateLimitRule[], message?: string): void {
    this.keys.push(...rules.map((rule) => rule.key));
    super.assertAllowedAll(rules, message);
  }
}

const PATH = '/monitoring/sites/none/actions/none/drafts';

describe('the drafts write limit', () => {
  let db: TestDb;

  beforeEach(async () => {
    resetFaqDraftChecks();
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  it('names the per-address limit when the address rule refuses, and the account limit otherwise', async () => {
    const limiter = new RecordingLimiter();
    const app = createApp({
      prisma: db.prisma,
      autoProcess: false,
      logger: silentLogger,
      now: () => MONITORING_TEST_NOW,
      optInAiProviders: [],
      requestRateLimiter: limiter,
      monitoring: monitoringRuntimePlan({
        MONITORING_ENABLED: 'true',
        MONITORING_PROVIDERS: 'fake',
      }),
    });
    const user = await signInWithProfile(app, 'drafter@example.com');
    const post = () =>
      request(app).post(PATH).set('Cookie', user.cookie).send({ kind: 'llms-txt' });

    // The site does not exist: the limit is counted before the lookup answers 404.
    expect((await post()).status).toBe(404);
    const ipKey = limiter.keys.find((key) => key.startsWith('monitoring-drafts-write:ip:'));
    if (ipKey === undefined) throw new Error('the route did not count the address');

    // Fill the address rule alone, with a limit that lets every attempt through.
    for (let n = 1; n < DRAFT_WRITE_LIMITS.ip; n += 1) {
      limiter.assertAllowed(ipKey, DRAFT_WRITE_LIMITS.ip * 2, DRAFT_WRITE_LIMITS.windowMs);
    }
    const refused = await post();
    expect(refused.status).toBe(429);
    expect(refused.body.error.message).toBe(DRAFT_WRITE_LIMIT_MESSAGE);
    expect(refused.body.error.message).toContain(`${String(DRAFT_WRITE_LIMITS.ip)} per hour`);
    expect(refused.body.error.message).toContain(`${String(DRAFT_WRITE_LIMITS.account)} per hour`);
  });
});
