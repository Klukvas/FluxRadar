// The request limit a monthly grant scan ran with reaches the web through the scan routes:
// `scan.grantRequestLimit` is the limit the worker recorded, and null for a one-time scan (D-C66).

import request from 'supertest';
import type { Express } from 'express';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { buildMonitoringApp } from '../test-utils/monitoring-app.ts';
import { createTestDb, describeDb, seedScan, type TestDb } from '../test-utils/test-db.ts';
import { withGrantRequestLimit } from '../monitoring/monthly/grant-request-limit-record.ts';
import {
  AFTER_FINAL,
  seedMonthGrantScan,
  seedSignedInOwner,
} from '../monitoring/reports/test-support.ts';

/** A limit that is neither the plan's nor the grant's, so only a recorded value can explain it. */
const RECORDED_LIMIT = 37;

describeDb('the request limit on the scan routes', () => {
  let db: TestDb;
  let app: Express;

  beforeEach(async () => {
    db = await createTestDb();
    app = buildMonitoringApp(db.prisma, { now: () => AFTER_FINAL });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function recordLimitOn(scanId: string): Promise<void> {
    for (const row of await db.prisma.scanModule.findMany({ where: { scanId } })) {
      await db.prisma.scanModule.update({
        where: { id: row.id },
        data: { metadataJson: withGrantRequestLimit(row.metadataJson, RECORDED_LIMIT) },
      });
    }
  }

  it('returns the recorded limit for a grant scan, on the scan and on its dashboard', async () => {
    const { user, world } = await seedSignedInOwner(app, db.prisma, 'owner@example.com');
    const { scanId } = await seedMonthGrantScan(db.prisma, world);
    await recordLimitOn(scanId);

    const scan = await request(app).get(`/scans/${scanId}`).set('Cookie', user.cookie);
    expect(scan.status).toBe(200);
    expect(scan.body.data.grantRequestLimit).toBe(RECORDED_LIMIT);

    const dashboard = await request(app)
      .get(`/scans/${scanId}/dashboard`)
      .set('Cookie', user.cookie);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.scan.grantRequestLimit).toBe(RECORDED_LIMIT);
  });

  it('returns null for a one-time scan, which no grant ever ran', async () => {
    const { user, world } = await seedSignedInOwner(app, db.prisma, 'owner@example.com');
    const { scan, purchase } = await seedScan(db.prisma, {
      account: {
        accountId: world.accountId,
        siteProfileId: world.siteProfileId,
        domain: world.domain,
      },
      status: 'Completed',
      plan: 'Basic',
    });
    if (purchase === null) throw new Error('the one-time scan was seeded without a purchase');
    // The seed writes no entitlement, and a paid report is unreadable without one.
    await db.prisma.entitlement.create({
      data: { purchaseId: purchase.id, expiresAt: new Date('2099-01-01T00:00:00Z') },
    });

    const response = await request(app).get(`/scans/${scan.id}`).set('Cookie', user.cookie);
    expect(response.status).toBe(200);
    expect(response.body.data.grantRequestLimit).toBeNull();
  });
});
