// /billing/prices also carries the one-time prices: a broken monitoring file
// costs the subscription block and nothing else.

import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildMonitoringApp } from '../test-utils/monitoring-app.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';

vi.mock('./config.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./config.ts')>()),
  monitoringTiers: () => {
    throw new Error('tiers.json is unreadable');
  },
}));

describe('GET /billing/prices with an unusable monitoring tier file', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  it('still answers 200 with the one-time prices, and omits the subscriptions', async () => {
    const app = buildMonitoringApp(db.prisma);

    const response = await request(app).get('/billing/prices');

    expect(response.status).toBe(200);
    expect(response.body.data.plans).toBeDefined();
    expect(response.body.data.monitoringEnabled).toBe(true);
    expect(response.body.data.subscriptions).toBeNull();
  });
});
