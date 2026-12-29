// The web print page brands a report by `scan.whiteLabel` of the dashboard; the server PDF brands
// it by the same decision. Both are read from one app here, so the two cannot drift apart (D-C75c).

import request from 'supertest';
import type { Express } from 'express';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { buildMonitoringApp, type SignedInUser } from '../test-utils/monitoring-app.ts';
import { createTestDb, describeDb, seedScan, type TestDb } from '../test-utils/test-db.ts';
import {
  AFTER_FINAL,
  seedMonthGrantScan,
  seedSignedInOwner,
  type ReportWorld,
} from '../monitoring/reports/test-support.ts';

describeDb('the white-label decision on the scan dashboard', () => {
  let db: TestDb;
  let app: Express;

  beforeEach(async () => {
    db = await createTestDb();
    app = buildMonitoringApp(db.prisma, { now: () => AFTER_FINAL });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  /** An owner with branding switched on, so only the decision can keep a report plain. */
  async function brandedOwner(
    email: string,
    tier: 'Monitor' | 'Pro' | 'Agency',
  ): Promise<{ user: SignedInUser; world: ReportWorld }> {
    const owner = await seedSignedInOwner(app, db.prisma, email, tier);
    await db.prisma.reportBranding.create({
      data: { accountId: owner.user.accountId, enabled: true, displayName: 'Northwind Partners' },
    });
    return owner;
  }

  async function oneTimeScanId(world: ReportWorld, plan: 'Basic' | 'Complete'): Promise<string> {
    const { scan, purchase } = await seedScan(db.prisma, {
      account: {
        accountId: world.accountId,
        siteProfileId: world.siteProfileId,
        domain: world.domain,
      },
      status: 'Completed',
      plan,
    });
    if (purchase === null) throw new Error('the one-time scan was seeded without a purchase');
    // The seed writes no entitlement, and a paid report is unreadable without one.
    await db.prisma.entitlement.create({
      data: { purchaseId: purchase.id, expiresAt: new Date('2099-01-01T00:00:00Z') },
    });
    return scan.id;
  }

  async function expectBoth(user: SignedInUser, scanId: string, isBranded: boolean): Promise<void> {
    const dashboard = await request(app)
      .get(`/scans/${scanId}/dashboard`)
      .set('Cookie', user.cookie);
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.scan.whiteLabel).toBe(isBranded);

    const pdf = await request(app)
      .get(`/scans/${scanId}/report.pdf`)
      .set('Cookie', user.cookie)
      .buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-disposition']).toContain(
      isBranded ? 'filename="report-' : 'filename="fluxradar-',
    );
  }

  it('is off for a Pro month, although its scan is a Complete one', async () => {
    const { user, world } = await brandedOwner('pro@example.com', 'Pro');
    const { scanId } = await seedMonthGrantScan(db.prisma, world, { whiteLabel: false });
    await expectBoth(user, scanId, false);
  });

  it('is on for an Agency month', async () => {
    const { user, world } = await brandedOwner('agency@example.com', 'Agency');
    const { scanId } = await seedMonthGrantScan(db.prisma, world, { whiteLabel: true });
    await expectBoth(user, scanId, true);
  });

  it.each([
    ['Complete', true],
    ['Basic', false],
  ] as const)('follows the plan of a one-time %s scan', async (plan, isBranded) => {
    const { user, world } = await brandedOwner('once@example.com', 'Monitor');
    await expectBoth(user, await oneTimeScanId(world, plan), isBranded);
  });
});
