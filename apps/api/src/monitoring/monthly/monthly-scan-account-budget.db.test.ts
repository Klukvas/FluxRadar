// The account's own `grant-scans` row decides before a site's one grant is spent: a scan
// made on a row that cannot pay for one more request would be refused on every call, and its
// grant would be consumed for nothing. A row that is merely short ends the month's scan; a row
// the cost safeguard holds (a bound violation) only delays it, so clearing the hold brings the
// month's scans back.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { seedGrant, seedMonitoredSite } from '../../test-utils/monitoring-seed.ts';
import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { ensureBudget } from '../costs/budget.ts';
import { GRANT_SCAN_REQUEST_BOUND_MICRO_USD } from './grant-capabilities.ts';
import { createMonthlyScanHandler, GRACE_RECHECK_MS } from './monthly-scan-job.ts';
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

const run = (job: MonthFixture['job'], now: Date = MONTH_NOW) =>
  handler(
    job,
    handlerContext(db.prisma, () => now),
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
  it('defers every site of a held account and consumes none of their grants', async () => {
    const month = await seedMonth(db.prisma);
    const other = await secondSite(month);
    await openAccountRow(month, { boundViolationAt: MONTH_NOW });
    const deferred = {
      outcome: 'deferred',
      notBefore: new Date(MONTH_NOW.getTime() + GRACE_RECHECK_MS),
      reason: 'account-held',
    };

    expect(await run(month.job)).toEqual(deferred);
    expect(await run(other.job)).toEqual(deferred);

    expect(await grantStatus(month.grant.id)).toBe('granted');
    expect(await grantStatus(other.grant.id)).toBe('granted');
    expect(await db.prisma.scan.count({ where: { accountId: month.account.accountId } })).toBe(0);
  });

  it('makes the scan in the same month once the hold is cleared', async () => {
    const month = await seedMonth(db.prisma);
    await openAccountRow(month, { boundViolationAt: MONTH_NOW });
    expect(await run(month.job)).toMatchObject({ outcome: 'deferred' });

    await db.prisma.monitoringBudget.updateMany({
      where: { subscriptionId: month.subscriptionId, kind: 'grant-scans' },
      data: { boundViolationAt: null },
    });
    const nextDay = new Date(MONTH_NOW.getTime() + GRACE_RECHECK_MS);

    expect(await run(month.job, nextDay)).toEqual({ outcome: 'done' });
    expect(await grantStatus(month.grant.id)).toBe('scan-created');
    expect(await db.prisma.scan.count({ where: { accountId: month.account.accountId } })).toBe(1);
  });

  it('gives the month up as wrong-period when it ends while the row is still held', async () => {
    // A yearly plan stays paid past the first service month, so the end of the month is what
    // stops the scan, not the end of the subscription.
    const month = await seedMonth(db.prisma, { subscription: { billingPeriod: 'year' } });
    await openAccountRow(month, { boundViolationAt: MONTH_NOW });
    expect(await run(month.job)).toMatchObject({ outcome: 'deferred' });

    const nextMonth = new Date('2027-02-11T10:00:00Z');

    expect(await run(month.job, nextMonth)).toEqual({ outcome: 'skipped', reason: 'wrong-period' });
    expect(await grantStatus(month.grant.id)).toBe('granted');
    expect(await db.prisma.scan.count({ where: { accountId: month.account.accountId } })).toBe(0);
  });

  it('skips a row that is held AND short as spent, not as held: the money is really missing', async () => {
    const month = await seedMonth(db.prisma);
    await openAccountRow(month, { committed: CAP - BOUND + 1n, boundViolationAt: MONTH_NOW });

    expect(await run(month.job)).toEqual({ outcome: 'skipped', reason: 'account-budget-spent' });
    expect(await grantStatus(month.grant.id)).toBe('granted');
  });

  it('still defers a held row that could pay for exactly one more request', async () => {
    const month = await seedMonth(db.prisma);
    await openAccountRow(month, { committed: CAP - BOUND, boundViolationAt: MONTH_NOW });

    expect(await run(month.job)).toMatchObject({ outcome: 'deferred', reason: 'account-held' });
  });

  it('still skips a row that is short without a violation', async () => {
    const month = await seedMonth(db.prisma);
    await openAccountRow(month, { committed: CAP });

    expect(await run(month.job)).toEqual({ outcome: 'skipped', reason: 'account-budget-spent' });
    expect(await grantStatus(month.grant.id)).toBe('granted');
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

  it('reads a period with no row as spent, as report-access does: the ledger would refuse every call', async () => {
    const month = await seedMonth(db.prisma, { accountBudgetCapMicroUsd: null });

    expect(await run(month.job)).toEqual({ outcome: 'skipped', reason: 'account-budget-spent' });
    expect(await grantStatus(month.grant.id)).toBe('granted');
  });
});
