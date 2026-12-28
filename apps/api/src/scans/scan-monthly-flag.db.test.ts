// The report screen offers an Action Plan by `scan.monthlyScan` of the dashboard; the server
// refuses one by the same fact. Both are read from one app here, so the two cannot drift apart.

import request from 'supertest';
import type { Express } from 'express';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { ACTION_PLAN_NOTICE_VERSION } from '@fluxradar/ai';

import { buildMonitoringApp, type SignedInUser } from '../test-utils/monitoring-app.ts';
import { createTestDb, describeDb, seedScan, type TestDb } from '../test-utils/test-db.ts';
import {
  AFTER_FINAL,
  seedMonthGrantScan,
  seedSignedInOwner,
  type ReportWorld,
} from '../monitoring/reports/test-support.ts';

describeDb('the monthly scan flag on the scan dashboard', () => {
  let db: TestDb;
  let app: Express;

  beforeEach(async () => {
    db = await createTestDb();
    app = buildMonitoringApp(db.prisma, { now: () => AFTER_FINAL });
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function monthlyFlag(user: SignedInUser, scanId: string): Promise<unknown> {
    const dashboard = await request(app)
      .get(`/scans/${scanId}/dashboard`)
      .set('Cookie', user.cookie);
    expect(dashboard.status).toBe(200);
    return dashboard.body.data.scan.monthlyScan;
  }

  async function planRefusal(user: SignedInUser, scanId: string): Promise<unknown> {
    const response = await request(app)
      .post(`/scans/${scanId}/action-plan`)
      .set('Cookie', user.cookie)
      .send({ language: 'en', noticeVersion: ACTION_PLAN_NOTICE_VERSION });
    return response.body.error?.code;
  }

  it('is true for a monthly scan, which is refused an Action Plan', async () => {
    const { user, world } = await seedSignedInOwner(app, db.prisma, 'owner@example.com');
    const { scanId } = await seedMonthGrantScan(db.prisma, world);

    expect(await monthlyFlag(user, scanId)).toBe(true);
    expect(await planRefusal(user, scanId)).toBe('ACTION_PLAN_NOT_INCLUDED');
  });

  async function seedPurchasedScan(world: ReportWorld): Promise<string> {
    const { scan, purchase } = await seedScan(db.prisma, {
      account: {
        accountId: world.accountId,
        siteProfileId: world.siteProfileId,
        domain: world.domain,
      },
      status: 'Completed',
      plan: 'Complete',
    });
    if (purchase === null) throw new Error('the one-time scan was seeded without a purchase');
    // The seed writes no entitlement, and a paid report is unreadable without one.
    await db.prisma.entitlement.create({
      data: { purchaseId: purchase.id, expiresAt: new Date('2099-01-01T00:00:00Z') },
    });
    return scan.id;
  }

  it('is false for a one-time scan of the same plan, which is not refused as excluded', async () => {
    const { user, world } = await seedSignedInOwner(app, db.prisma, 'owner@example.com');
    const scanId = await seedPurchasedScan(world);

    expect(await monthlyFlag(user, scanId)).toBe(false);
    // Refused for another reason: the seed leaves no finished job behind the scan.
    expect(await planRefusal(user, scanId)).toBe('ACTION_PLAN_NOT_READY');
  });

  // Either half of the predicate is enough on its own.
  it('is true for a scan with a grant row and no marker', async () => {
    const { user, world } = await seedSignedInOwner(app, db.prisma, 'owner@example.com');
    const { scanId } = await seedMonthGrantScan(db.prisma, world);
    await db.prisma.scan.update({ where: { id: scanId }, data: { monitoringGrantKey: null } });

    expect(await monthlyFlag(user, scanId)).toBe(true);
    expect(await planRefusal(user, scanId)).toBe('ACTION_PLAN_NOT_INCLUDED');
  });

  // No flow writes a marker on a purchased scan. It is the one way a marker without a grant row
  // stays readable: without a purchase such a scan reads as a voided grant and answers 403.
  it('is true for a scan with the marker and no grant row', async () => {
    const { user, world } = await seedSignedInOwner(app, db.prisma, 'owner@example.com');
    const scanId = await seedPurchasedScan(world);
    await db.prisma.scan.update({
      where: { id: scanId },
      data: { monitoringGrantKey: 'grant-row-gone' },
    });

    expect(await monthlyFlag(user, scanId)).toBe(true);
    expect(await planRefusal(user, scanId)).toBe('ACTION_PLAN_NOT_INCLUDED');
  });
});
