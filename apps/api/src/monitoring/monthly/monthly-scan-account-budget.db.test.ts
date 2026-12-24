// The account's own `grant-scans` row decides before a site's one grant is spent: a scan
// made on a row that cannot pay for one more request would be refused on every call, and its
// grant would be consumed for nothing.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { seedGrant, seedMonitoredSite } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { ensureBudget } from '../costs/budget.ts';
import { GRANT_SCAN_REQUEST_BOUND_MICRO_USD } from './grant-capabilities.ts';
import { createMonthlyScanHandler } from './monthly-scan-job.ts';
import { directEgress, handlerContext, jobOf, MONTH_NOW, seedMonth } from './test-support.ts';
import type { MonthFixture } from './test-support.ts';

const BOUND = BigInt(GRANT_SCAN_REQUEST_BOUND_MICRO_USD);
const CAP = 3_900_000n;

let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.cleanup();
});

const handler = createMonthlyScanHandler({
  boundCheck: () => ({ ok: true, worstRequestMicroUsd: 98_000 }),
  resolveEgress: () => directEgress(),
});

const run = (job: MonthFixture['job']) =>
  handler(
    job,
    handlerContext(db.prisma, () => MONTH_NOW),
  );

async function openAccountRow(
  month: MonthFixture,
  state: { committed?: bigint; boundViolationAt?: Date } = {},
) {
  await ensureBudget(
    db.prisma,
    {
      accountId: month.account.accountId,
      subscriptionId: month.subscriptionId,
      billingPeriodStart: month.grant.billingPeriodStart,
    },
    'grant-scans',
    CAP,
  );
  await db.prisma.monitoringBudget.updateMany({
    where: { subscriptionId: month.subscriptionId, kind: 'grant-scans' },
    data: {
      committedMicroUsd: state.committed ?? 0n,
      ...(state.boundViolationAt === undefined ? {} : { boundViolationAt: state.boundViolationAt }),
    },
  });
}

/** A second site and grant on the same subscription and month. */
async function secondSite(month: MonthFixture) {
  const profile = await db.prisma.siteProfile.create({
    data: {
      accountId: month.account.accountId,
      name: 'Second Site',
      domain: 'https://second.example.com',
    },
  });
  const site = await seedMonitoredSite(db.prisma, {
    accountId: month.account.accountId,
    siteProfileId: profile.id,
    subscriptionId: month.subscriptionId,
    domain: 'https://second.example.com',
  });
  const seeded = await seedGrant(db.prisma, {
    accountId: month.account.accountId,
    monitoredSiteId: site.id,
    subscriptionId: month.subscriptionId,
    scanId: null,
    periodKey: month.grant.periodKey,
    billingPeriodStart: month.grant.billingPeriodStart,
  });
  const grant = await db.prisma.monthlyScanGrant.update({
    where: { id: seeded.id },
    data: { plan: month.grant.plan },
  });
  return { grant, job: jobOf(grant) };
}

const grantStatus = async (id: string) =>
  (await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id } })).status;

describe('the monthly-scan handler with an account row that cannot pay', () => {
  it('skips every site of a blocked account and consumes none of their grants', async () => {
    const month = await seedMonth(db.prisma);
    const other = await secondSite(month);
    await openAccountRow(month, { boundViolationAt: MONTH_NOW });

    expect(await run(month.job)).toEqual({ outcome: 'skipped', reason: 'account-budget-spent' });
    expect(await run(other.job)).toEqual({ outcome: 'skipped', reason: 'account-budget-spent' });

    expect(await grantStatus(month.grant.id)).toBe('granted');
    expect(await grantStatus(other.grant.id)).toBe('granted');
    expect(await db.prisma.scan.count({ where: { accountId: month.account.accountId } })).toBe(0);
  });

  it('skips when an overshoot left less than one more request on the row', async () => {
    const month = await seedMonth(db.prisma);
    await openAccountRow(month, { committed: CAP - BOUND + 1n });

    expect(await run(month.job)).toEqual({ outcome: 'skipped', reason: 'account-budget-spent' });
    expect(await grantStatus(month.grant.id)).toBe('granted');
  });

  it('makes the scan while exactly one more request still fits', async () => {
    const month = await seedMonth(db.prisma);
    await openAccountRow(month, { committed: CAP - BOUND });

    expect(await run(month.job)).toEqual({ outcome: 'done' });
    expect(await grantStatus(month.grant.id)).toBe('scan-created');
  });

  it('is not held up by an account whose row is not open yet', async () => {
    const month = await seedMonth(db.prisma);

    expect(await run(month.job)).toEqual({ outcome: 'done' });
  });
});
