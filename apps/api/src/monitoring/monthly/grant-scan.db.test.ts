// The scan a monthly grant pays for: exactly one per grant, never the Free path, and
// every decision that stops one (paused site, wrong month, grace period, no consent).

import { CURRENT_AI_PROCESSING_NOTICE_VERSION } from '@fluxradar/ai';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { RecordingOwnerAlerter } from '../costs/owner-alert.ts';
import { createGrantScan } from './grant-scan.ts';
import { createMonthlyScanHandler, GRACE_RECHECK_MS } from './monthly-scan-job.ts';
import {
  directEgress,
  handlerContext,
  MONTH_KEY,
  MONTH_NOW,
  pastDue,
  seedMonth,
  type MonthFixture,
} from './test-support.ts';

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

async function runHandler(month: MonthFixture, now = MONTH_NOW) {
  return handler(
    month.job,
    handlerContext(db.prisma, () => now),
  );
}

async function scansOf(accountId: string) {
  return db.prisma.scan.findMany({ where: { accountId } });
}

describe('createGrantScan', () => {
  async function create(month: MonthFixture) {
    return createGrantScan({
      prisma: db.prisma,
      grant: month.grant,
      siteProfileId: month.account.siteProfileId,
      marketLanguage: 'en',
      egress: await directEgress(),
      consentFor: (scanId) => ({
        scanId,
        providers: ['openai', 'anthropic'],
        noticeVersion: CURRENT_AI_PROCESSING_NOTICE_VERSION,
      }),
      now: MONTH_NOW,
    });
  }

  it('makes a Complete scan with no purchase, marked by its grant and bound to the account', async () => {
    const month = await seedMonth(db.prisma, { tier: 'Pro' });

    const result = await create(month);

    expect(result.kind).toBe('created');
    const scan = await db.prisma.scan.findFirstOrThrow({
      where: { accountId: month.account.accountId },
    });
    expect(scan).toMatchObject({
      purchaseId: null,
      monitoringGrantKey: month.grant.id,
      accountId: month.account.accountId,
      siteProfileId: month.account.siteProfileId,
      plan: 'Complete',
      status: 'Pending',
    });
    const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });
    expect(grant).toMatchObject({ status: 'scan-created', scanId: scan.id });
    expect(
      await db.prisma.job.count({ where: { scanId: scan.id, type: 'scan', status: 'Pending' } }),
    ).toBe(1);
    const consent = await db.prisma.aiConsent.findFirstOrThrow({ where: { scanId: scan.id } });
    expect(consent.accountId).toBe(month.account.accountId);
    expect(JSON.parse(consent.providersJson)).toEqual(['openai', 'anthropic']);
  });

  it('runs a Monitor month on the Basic plan', async () => {
    const month = await seedMonth(db.prisma, { tier: 'Monitor' });
    await create(month);
    expect((await scansOf(month.account.accountId))[0]?.plan).toBe('Basic');
  });

  it('is never the Free path: it refuses a plan outside Basic and Complete and writes nothing', async () => {
    const month = await seedMonth(db.prisma);
    for (const plan of ['Free', 'Pro', 'basic']) {
      await expect(
        createGrantScan({
          prisma: db.prisma,
          grant: { ...month.grant, plan },
          siteProfileId: month.account.siteProfileId,
          marketLanguage: 'en',
          egress: await directEgress(),
          consentFor: () => {
            throw new Error('consent must not be asked for a refused plan');
          },
          now: MONTH_NOW,
        }),
      ).rejects.toThrow(/Basic or Complete/);
    }
    expect(await scansOf(month.account.accountId)).toHaveLength(0);
  });

  it('leaves the free check untouched', async () => {
    const month = await seedMonth(db.prisma);
    const before = await db.prisma.account.findUniqueOrThrow({
      where: { id: month.account.accountId },
    });
    await create(month);
    const after = await db.prisma.account.findUniqueOrThrow({
      where: { id: month.account.accountId },
    });
    expect(before.freeCheckUsedAt).toBeNull();
    expect(after.freeCheckUsedAt).toBeNull();
    expect(await db.prisma.freeCheckClaim.count()).toBe(0);
  });

  it('makes one scan for one grant when two workers race', async () => {
    const month = await seedMonth(db.prisma);

    const results = await Promise.all([create(month), create(month), create(month)]);

    expect(results.filter((result) => result.kind === 'created')).toHaveLength(1);
    expect(results.filter((result) => result.kind === 'lost')).toHaveLength(2);
    expect(await scansOf(month.account.accountId)).toHaveLength(1);
    // The losers rolled back with everything they had written.
    expect(await db.prisma.job.count()).toBe(1);
    expect(await db.prisma.aiConsent.count()).toBe(1);
  });
});

describe('the monthly-scan handler', () => {
  it('creates the scan of the month and finishes', async () => {
    const month = await seedMonth(db.prisma);

    expect(await runHandler(month)).toEqual({ outcome: 'done' });

    expect(await scansOf(month.account.accountId)).toHaveLength(1);
    expect(
      (await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: month.grant.id } }))
        .status,
    ).toBe('scan-created');
  });

  it('is done without a second scan when the job runs again', async () => {
    const month = await seedMonth(db.prisma);
    await runHandler(month);

    expect(await runHandler(month)).toEqual({ outcome: 'done' });
    expect(await scansOf(month.account.accountId)).toHaveLength(1);
  });

  it('makes one scan per site per service month, not one per job', async () => {
    const month = await seedMonth(db.prisma);
    await Promise.all([runHandler(month), runHandler(month)]);
    expect(await scansOf(month.account.accountId)).toHaveLength(1);
  });

  it('asks the scan with the default providers only, whatever else the customer consented to', async () => {
    const month = await seedMonth(db.prisma, {
      providers: ['openai', 'anthropic', 'google', 'perplexity'],
    });
    await runHandler(month);
    const consent = await db.prisma.aiConsent.findFirstOrThrow({
      where: { accountId: month.account.accountId },
    });
    expect([...JSON.parse(consent.providersJson)].sort()).toEqual(['anthropic', 'openai']);
  });

  it.each(['paused', 'removed'] as const)(
    'skips a %s site and keeps the grant',
    async (siteStatus) => {
      const month = await seedMonth(db.prisma, { siteStatus });

      expect(await runHandler(month)).toEqual({ outcome: 'skipped', reason: `site-${siteStatus}` });
      expect(await scansOf(month.account.accountId)).toHaveLength(0);
      expect(
        (await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: month.grant.id } }))
          .status,
      ).toBe('granted');
    },
  );

  it('skips a grant of another service month and leaves it granted', async () => {
    const month = await seedMonth(db.prisma, { periodKey: 'sm-2026-12-10' });

    expect(await runHandler(month)).toEqual({ outcome: 'skipped', reason: 'wrong-period' });
    expect(await scansOf(month.account.accountId)).toHaveLength(0);
    expect(
      (await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: month.grant.id } }))
        .status,
    ).toBe('granted');
  });

  it('skips a void grant', async () => {
    const month = await seedMonth(db.prisma, { grantStatus: 'void' });
    expect(await runHandler(month)).toEqual({ outcome: 'skipped', reason: 'grant-void' });
    expect(await scansOf(month.account.accountId)).toHaveLength(0);
  });

  it('skips a grant with less than one more request left, without a scan', async () => {
    const month = await seedMonth(db.prisma, {
      budgetMicroUsd: 1_300_000n,
      committedMicroUsd: 1_300_000n - 97_999n,
    });
    expect(await runHandler(month)).toEqual({ outcome: 'skipped', reason: 'budget-spent' });
    expect(await scansOf(month.account.accountId)).toHaveLength(0);
  });

  it('skips an account that has not consented', async () => {
    const month = await seedMonth(db.prisma, { consent: false });
    expect(await runHandler(month)).toEqual({ outcome: 'skipped', reason: 'no-consent' });
    expect(await scansOf(month.account.accountId)).toHaveLength(0);
  });

  it('skips a customer who consented to the opt-in providers only', async () => {
    const month = await seedMonth(db.prisma, { providers: ['google', 'perplexity'] });
    expect(await runHandler(month)).toEqual({ outcome: 'skipped', reason: 'no-consent' });
  });

  it('skips a subscription that ended', async () => {
    const month = await seedMonth(db.prisma, { subscription: { status: 'canceled' } });
    expect(await runHandler(month)).toMatchObject({ outcome: 'skipped' });
    expect(await scansOf(month.account.accountId)).toHaveLength(0);
  });
});

describe('a subscription in its grace period', () => {
  // Past due since 2027-01-13, 2 days before the handler runs: still inside the 7 days.
  const GRACE = pastDue(MONTH_NOW, 2);

  it('defers the scan a day at a time instead of forfeiting the month', async () => {
    const month = await seedMonth(db.prisma, { subscription: GRACE });

    const outcome = await runHandler(month);

    expect(outcome).toEqual({
      outcome: 'deferred',
      notBefore: new Date(MONTH_NOW.getTime() + GRACE_RECHECK_MS),
      reason: 'grace-period',
    });
    expect(await scansOf(month.account.accountId)).toHaveLength(0);
    expect(
      (await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: month.grant.id } }))
        .status,
    ).toBe('granted');
  });

  it('scans once the payment is made, in the same month', async () => {
    const month = await seedMonth(db.prisma, { subscription: GRACE });
    await runHandler(month);

    await db.prisma.subscription.update({
      where: { id: month.subscriptionId },
      data: { status: 'active', pastDueSince: null },
    });
    const later = new Date(MONTH_NOW.getTime() + GRACE_RECHECK_MS);

    expect(await runHandler(month, later)).toEqual({ outcome: 'done' });
    expect(await scansOf(month.account.accountId)).toHaveLength(1);
    expect(MONTH_KEY).toBe(month.grant.periodKey);
  });

  it('gives the month up once it is over, even if the grace period is not (a yearly plan)', async () => {
    const month = await seedMonth(db.prisma, {
      subscription: {
        billingPeriod: 'year',
        status: 'past_due',
        pastDueSince: new Date('2027-02-08T12:00:00Z'),
      },
    });
    // 2027-02-11: the second service month of the year has begun, and the first one is
    // over; the grace period (to 02-15) is not.
    const outcome = await runHandler(month, new Date('2027-02-11T10:00:00Z'));
    expect(outcome).toEqual({ outcome: 'skipped', reason: 'wrong-period' });
    expect(await scansOf(month.account.accountId)).toHaveLength(0);
  });

  it('skips once the grace period itself is over', async () => {
    const month = await seedMonth(db.prisma, { subscription: pastDue(MONTH_NOW, 8) });
    expect(await runHandler(month)).toEqual({ outcome: 'skipped', reason: 'inactive' });
  });
});

describe('when grant scans are off (M9)', () => {
  it('skips with the reason, creates no scan and tells the owner once a day', async () => {
    const month = await seedMonth(db.prisma);
    const off = createMonthlyScanHandler({
      boundCheck: () => ({ ok: false, reason: 'the anthropic scan model "x" has no price' }),
      resolveEgress: () => directEgress(),
    });
    const alerter = new RecordingOwnerAlerter();
    const context = handlerContext(db.prisma, () => MONTH_NOW, alerter);
    const { alerts } = alerter;

    expect(await off(month.job, context)).toEqual({
      outcome: 'skipped',
      reason: 'grant-scans-off',
    });
    expect(await off(month.job, context)).toEqual({
      outcome: 'skipped',
      reason: 'grant-scans-off',
    });

    expect(await scansOf(month.account.accountId)).toHaveLength(0);
    expect(alerts).toHaveLength(1);
    const nextDay = handlerContext(
      db.prisma,
      () => new Date(MONTH_NOW.getTime() + 24 * 3_600_000),
      alerter,
    );
    await off(month.job, nextDay);
    expect(alerts).toHaveLength(2);
  });
});
