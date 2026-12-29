// The read-only view of the database as of a month's end (as-of-db.ts): it refuses every write,
// refuses any read of a pinned model that is not pinned to the month, and answers the pinned
// reads as they stood at the month's end.

import type { PrismaClient } from '@prisma/client';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { createTestDb, describeDb, type TestDb } from '../../test-utils/test-db.ts';
import { seedRun } from '../dashboard/test-support.ts';
import { asOfMonthReader, type AsOfMonth } from './as-of-db.ts';
import { JANUARY, seedReportWorld, type ReportWorld } from './test-support.ts';

describeDb('the database as of a month end', () => {
  let db: TestDb;
  let world: ReportWorld;
  let reader: PrismaClient;

  beforeEach(async () => {
    db = await createTestDb();
    world = await seedReportWorld(db.prisma, { tier: 'Pro' });
    const month: AsOfMonth = {
      start: JANUARY.start,
      end: JANUARY.end,
      nextStart: JANUARY.nextStart,
      subscriptionId: world.subscriptionId,
      billingPeriod: 'month',
      tier: 'Pro',
    };
    reader = asOfMonthReader(db.prisma, month);
  });

  afterEach(async () => {
    await db.cleanup();
  });

  const site = () => ({ id: world.siteId, accountId: world.accountId });

  it('refuses a create, an update, a bulk update that returns rows and a transaction', () => {
    expect(() => reader.visibilityRun.create({ data: {} as never })).toThrow(
      /reads the database only; visibilityRun\.create was refused/,
    );
    expect(() =>
      reader.monitoredQuestion.update({ where: { id: 'q' }, data: { text: 'x' } }),
    ).toThrow(/monitoredQuestion\.update was refused/);
    expect(() =>
      reader.monitoredSite.updateManyAndReturn({ where: {}, data: { status: 'paused' } }),
    ).toThrow(/monitoredSite\.updateManyAndReturn was refused/);
    expect(() => reader.$transaction([])).toThrow(/\$transaction was refused/);
  });

  it('refuses a read of a pinned model that is not pinned to the month', () => {
    expect(() => reader.visibilityRun.count({ where: { monitoredSiteId: world.siteId } })).toThrow(
      /visibilityRun\.count is not pinned/,
    );
    expect(() => reader.subscription.findUnique({ where: { id: world.subscriptionId } })).toThrow(
      /subscription\.findUnique is not pinned/,
    );
    expect(() => reader.monitoringConsent.findMany()).toThrow(
      /monitoringConsent\.findMany is not pinned/,
    );
  });

  it('reads other models through unchanged', async () => {
    const direct = await db.prisma.monitoredQuestion.findMany({
      where: { accountId: world.accountId },
    });
    expect(
      await reader.monitoredQuestion.findMany({ where: { accountId: world.accountId } }),
    ).toEqual(direct);
  });

  it('answers run reads only with runs scheduled by the month end', async () => {
    const inMonth = await seedRun(db.prisma, { site: site(), periodKey: '2027-W05' });
    // The week the month ends in: its run is scheduled the day after the last included instant.
    await seedRun(db.prisma, {
      site: site(),
      periodKey: '2027-W06',
      scheduledFor: new Date(JANUARY.end.getTime() + 24 * 60 * 60 * 1000),
    });
    const where = { monitoredSiteId: world.siteId };
    expect(await db.prisma.visibilityRun.count({ where })).toBe(2);
    expect((await reader.visibilityRun.findMany({ where })).map((run) => run.id)).toEqual([
      inMonth.id,
    ]);
    const newest = await reader.visibilityRun.findFirst({
      where,
      orderBy: { periodKey: 'desc' },
    });
    expect(newest?.id).toBe(inMonth.id);
  });
});
