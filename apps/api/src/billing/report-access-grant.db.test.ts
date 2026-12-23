import type { PrismaClient } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApiError } from '../http/errors.ts';
import { seedGrant, seedMonitoredSite, seedSubscription } from '../test-utils/monitoring-seed.ts';
import {
  createTestDb,
  seedAccountWithProfile,
  seedScan,
  type TestDb,
} from '../test-utils/test-db.ts';
import {
  PAID_ACCESS_INCLUDE,
  assertPaidReportAccess,
  assertPaidWorkAllowed,
  paidAccessDenial,
} from './report-access.ts';

// A monthly grant scan has no purchase. Without the grant rule that would make
// it indistinguishable from a Free scan - "nothing to revoke" - and a refunded or
// cancelled subscriber could keep buying AI calls through /retry and the worker.

const DURING = new Date('2027-01-20T10:00:00Z');

describe('paid access of a monthly grant scan', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.cleanup();
  });

  async function grantScan(
    options: {
      subscriptionStatus?: string;
      status?: string;
      periodKey?: string;
      committed?: bigint;
    } = {},
  ) {
    const account = await seedAccountWithProfile(db.prisma);
    const subscription = await seedSubscription(db.prisma, {
      accountId: account.accountId,
      status: options.subscriptionStatus ?? 'active',
    });
    const site = await seedMonitoredSite(db.prisma, {
      accountId: account.accountId,
      siteProfileId: account.siteProfileId,
      subscriptionId: subscription.id,
    });
    const { scan } = await seedScan(db.prisma, {
      account,
      status: 'Partial',
      plan: 'Complete',
      withPurchase: false,
    });
    await seedGrant(db.prisma, {
      accountId: account.accountId,
      monitoredSiteId: site.id,
      subscriptionId: subscription.id,
      scanId: scan.id,
      ...(options.status === undefined ? {} : { status: options.status }),
      ...(options.periodKey === undefined ? {} : { periodKey: options.periodKey }),
      ...(options.committed === undefined ? {} : { committedMicroUsd: options.committed }),
    });
    return load(db.prisma, scan.id);
  }

  async function load(prisma: PrismaClient, scanId: string) {
    return prisma.scan.findUniqueOrThrow({ where: { id: scanId }, include: PAID_ACCESS_INCLUDE });
  }

  async function freeScan() {
    const account = await seedAccountWithProfile(db.prisma);
    const { scan } = await seedScan(db.prisma, {
      account,
      status: 'Completed',
      plan: 'Basic',
      withPurchase: false,
    });
    return load(db.prisma, scan.id);
  }

  it('leaves a scan with no purchase and no grant exactly as free as before', async () => {
    const scan = await freeScan();
    expect(paidAccessDenial(scan)).toBeNull();
    expect(paidAccessDenial(scan, { now: DURING })).toBeNull();
    expect(() => assertPaidWorkAllowed(scan, DURING)).not.toThrow();
  });

  it('lets an active grant be read and worked on', async () => {
    const scan = await grantScan();
    expect(paidAccessDenial(scan)).toBeNull();
    expect(paidAccessDenial(scan, { now: DURING })).toBeNull();
  });

  it('denies reading a voided grant, with the same answer as a refunded purchase', async () => {
    const scan = await grantScan({ status: 'void' });
    expect(paidAccessDenial(scan)).toBe('grant-void');
    expect(() => assertPaidReportAccess(scan)).toThrow(ApiError);
    try {
      assertPaidReportAccess(scan);
    } catch (error) {
      expect(error).toMatchObject({ status: 403, code: 'ENTITLEMENT_SUSPENDED' });
    }
  });

  it('keeps a delivered report readable after the subscription ended', async () => {
    const scan = await grantScan({ subscriptionStatus: 'canceled' });
    expect(paidAccessDenial(scan)).toBeNull();
    expect(() => assertPaidReportAccess(scan)).not.toThrow();
  });

  it.each([
    ['a cancelled subscription', { subscriptionStatus: 'canceled' }],
    ['a past-due subscription', { subscriptionStatus: 'past_due' }],
    ['an earlier service month', { periodKey: 'sm-2026-12-10' }],
    ['a spent budget', { committed: 1_300_000n }],
  ])('denies more work for %s with a 409', async (_label, options) => {
    const scan = await grantScan(options);
    expect(paidAccessDenial(scan, { now: DURING })).toBe('grant-inactive');
    try {
      assertPaidWorkAllowed(scan, DURING);
      throw new Error('expected a denial');
    } catch (error) {
      expect(error).toMatchObject({ status: 409, code: 'MONITORING_GRANT_UNAVAILABLE' });
    }
  });

  it('denies more work after the subscription period ended', async () => {
    const scan = await grantScan();
    expect(paidAccessDenial(scan, { now: new Date('2027-02-10T12:00:00Z') })).toBe(
      'grant-inactive',
    );
  });

  it('denies more work on a voided grant with a 403', async () => {
    const scan = await grantScan({ status: 'void' });
    try {
      assertPaidWorkAllowed(scan, DURING);
      throw new Error('expected a denial');
    } catch (error) {
      expect(error).toMatchObject({ status: 403 });
    }
  });
});
