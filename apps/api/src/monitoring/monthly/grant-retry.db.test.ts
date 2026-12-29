// Retrying a monthly grant scan (M3). A retry is more paid work, so it is allowed only while
// the grant can still pay for one more request, in the service month the grant belongs to.
// The same rule answers through HTTP, and the grant-scan wiring reaches the app's own worker.

import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../index.ts';
import { silentLogger } from '../../http/logger.ts';
import { MONITORING_TEST_NOW, signInWithProfile } from '../../test-utils/monitoring-app.ts';
import { fakePerformanceRunner } from '../../test-utils/performance-fixtures.ts';
import { seedScan, seedScanModule, createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { GRANT_SCAN_REQUEST_BOUND_MICRO_USD } from './grant-capabilities.ts';
import { fixtureSite, queueGrantScan, RecordingProvider } from './grant-run-support.ts';
import type { SeedMonthOptions } from './test-support.ts';

// The same instant the signed-in app runs at: inside the service month of the seeded subscription.
const APP_NOW = MONITORING_TEST_NOW;
const MONTH_BUDGET = 1_300_000n;
const BOUND = BigInt(GRANT_SCAN_REQUEST_BOUND_MICRO_USD);
const MONITORING_ON = { MONITORING_ENABLED: 'true', MONITORING_PROVIDERS: 'fake' };

let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await db.cleanup();
});

function appOver(
  prisma: PrismaClient,
  options: {
    readonly autoProcess?: boolean;
    readonly env?: Record<string, string>;
    readonly provider?: RecordingProvider;
  } = {},
) {
  return createApp({
    prisma,
    autoProcess: options.autoProcess ?? false,
    logger: silentLogger,
    now: () => APP_NOW,
    optInAiProviders: [],
    monitoring: monitoringRuntimePlan(options.env ?? MONITORING_ON),
    ...(options.provider === undefined ? {} : { createAiProvider: () => options.provider! }),
    createPerformanceRunner: () => fakePerformanceRunner({ score: 90 }),
    crawl: { fetcher: fixtureSite },
  });
}

interface PartialGrantScan {
  readonly scanId: string;
  readonly grantId: string;
  readonly subscriptionId: string;
  readonly cookie: string;
}

/** A finished-Partial monthly scan whose GEO section stopped for `reason`, owned by a signed-in user. */
async function partialGrantScan(
  app: ReturnType<typeof appOver>,
  reason: string,
  month: Omit<SeedMonthOptions, 'account'> = {},
): Promise<PartialGrantScan> {
  const user = await signInWithProfile(
    app,
    `owner-${Math.random().toString(36).slice(2)}@example.com`,
  );
  const profile = await db.prisma.siteProfile.findUniqueOrThrow({ where: { id: user.profileId } });
  const queued = await queueGrantScan(db.prisma, {
    ...month,
    account: { accountId: user.accountId, siteProfileId: user.profileId, domain: profile.domain },
  });
  await db.prisma.scan.update({
    where: { id: queued.scanId },
    data: { status: 'Partial', statusReason: 'ExternalModuleFailure', completedAt: APP_NOW },
  });
  await db.prisma.job.update({ where: { scanId: queued.scanId }, data: { status: 'Done' } });
  await seedScanModule(db.prisma, {
    scanId: queued.scanId,
    module: 'AI SEO / GEO',
    runtimeStatus: 'Partial',
    usableOutput: true,
  });
  await db.prisma.scanModule.update({
    where: { scanId_module: { scanId: queued.scanId, module: 'AI SEO / GEO' } },
    data: { statusReason: reason },
  });
  return {
    scanId: queued.scanId,
    grantId: queued.month.grant.id,
    subscriptionId: queued.month.subscriptionId,
    cookie: user.cookie,
  };
}

const retry = (app: ReturnType<typeof appOver>, scan: PartialGrantScan) =>
  request(app).post(`/scans/${scan.scanId}/retry`).set('Cookie', scan.cookie).send({});

async function spendRows(grantId: string) {
  const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: grantId } });
  return {
    committed: grant.committedMicroUsd,
    dayRows: await db.prisma.serviceBudgetDay.count(),
    budgetCommitted: (await db.prisma.monitoringBudget.findMany()).map(
      (row) => row.committedMicroUsd,
    ),
  };
}

describe('a retry after a budget stop', () => {
  it('is refused with 409 and spends nothing when the grant cannot pay for one more request', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, 'monthly cost limit reached', {
      budgetMicroUsd: MONTH_BUDGET,
      committedMicroUsd: MONTH_BUDGET - BOUND + 1n,
    });
    const before = await spendRows(scan.grantId);

    const response = await retry(app, scan);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('MONITORING_GRANT_UNAVAILABLE');
    expect(await spendRows(scan.grantId)).toEqual(before);
    const after = await db.prisma.scan.findUniqueOrThrow({ where: { id: scan.scanId } });
    expect(after.status).toBe('Partial');
    expect((await db.prisma.job.findUniqueOrThrow({ where: { scanId: scan.scanId } })).type).toBe(
      'scan',
    );
  });

  it('is also refused on the process route', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, 'monthly cost limit reached', {
      budgetMicroUsd: MONTH_BUDGET,
      committedMicroUsd: MONTH_BUDGET,
    });

    const response = await request(app)
      .post(`/scans/${scan.scanId}/process`)
      .set('Cookie', scan.cookie);

    expect(response.status).toBe(409);
  });

  it('is allowed while exactly one more request fits', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, 'monthly cost limit reached', {
      budgetMicroUsd: MONTH_BUDGET,
      committedMicroUsd: MONTH_BUDGET - BOUND,
    });

    const response = await retry(app, scan);

    expect(response.status).toBe(202);
    expect((await db.prisma.scan.findUniqueOrThrow({ where: { id: scan.scanId } })).status).toBe(
      'Running',
    );
  });
});

describe('a retry when the account row cannot pay for one more request', () => {
  const ACCOUNT_CAP = 3_900_000n;

  async function shutRow(subscriptionId: string, data: Record<string, unknown>) {
    await db.prisma.monitoringBudget.updateMany({
      where: { subscriptionId, kind: 'grant-scans' },
      data,
    });
  }

  const SAFEGUARD_WORDS = 'paused by our cost safeguard while we review it';

  it('is refused with 409 MONITORING_GRANT_PAUSED while the safeguard holds the row, even though the grant has money', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, SAFEGUARD_WORDS);
    await shutRow(scan.subscriptionId, { boundViolationAt: APP_NOW });
    const before = await spendRows(scan.grantId);

    const response = await retry(app, scan);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('MONITORING_GRANT_PAUSED');
    expect(response.body.error.message).toBe(
      'this monthly scan is paused by our cost safeguard while we review it; it can run again this month once the review is done',
    );
    expect(await spendRows(scan.grantId)).toEqual(before);
    expect((await db.prisma.scan.findUniqueOrThrow({ where: { id: scan.scanId } })).status).toBe(
      'Partial',
    );
  });

  it('runs again (202) once the hold is cleared in the same month', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, SAFEGUARD_WORDS);
    await shutRow(scan.subscriptionId, { boundViolationAt: APP_NOW });
    expect((await retry(app, scan)).status).toBe(409);

    await shutRow(scan.subscriptionId, { boundViolationAt: null });
    const response = await retry(app, scan);

    expect(response.status).toBe(202);
    expect((await db.prisma.scan.findUniqueOrThrow({ where: { id: scan.scanId } })).status).toBe(
      'Running',
    );
  });

  it('is refused with 409 budget-spent when an overshoot left the row less than one more request', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, 'monthly cost limit reached');
    await shutRow(scan.subscriptionId, { committedMicroUsd: ACCOUNT_CAP - BOUND + 1n });

    const response = await retry(app, scan);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('MONITORING_GRANT_UNAVAILABLE');
  });

  it('is refused with 409 when the row of the grant period is missing, as the ledger would refuse it', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, 'monthly cost limit reached');
    await db.prisma.monitoringBudget.deleteMany({
      where: { subscriptionId: scan.subscriptionId, kind: 'grant-scans' },
    });

    const response = await retry(app, scan);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('MONITORING_GRANT_UNAVAILABLE');
  });

  it('is allowed while exactly one more request fits on the row', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, 'paused, retry later');
    await shutRow(scan.subscriptionId, { committedMicroUsd: ACCOUNT_CAP - BOUND });

    expect((await retry(app, scan)).status).toBe(202);
  });

  it('is also refused on the process route, with the same paused answer', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, SAFEGUARD_WORDS);
    await shutRow(scan.subscriptionId, { boundViolationAt: APP_NOW });

    const response = await request(app)
      .post(`/scans/${scan.scanId}/process`)
      .set('Cookie', scan.cookie);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('MONITORING_GRANT_PAUSED');
  });
});

describe('a retry after a pause', () => {
  // The service cap and an unreachable ledger both read this way: nothing was lost.
  it('is allowed after "paused, retry later"', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, 'paused, retry later');

    const response = await retry(app, scan);

    expect(response.status).toBe(202);
    expect((await db.prisma.job.findUniqueOrThrow({ where: { scanId: scan.scanId } })).type).toBe(
      'module-retry:AI SEO / GEO',
    );
  });
});

describe('a retry in another service month', () => {
  it('is refused with 409: the next month brings a new scan', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, 'paused, retry later', { periodKey: 'sm-2026-12-10' });

    const response = await retry(app, scan);

    expect(response.status).toBe(409);
    expect((await db.prisma.scan.findUniqueOrThrow({ where: { id: scan.scanId } })).status).toBe(
      'Partial',
    );
  });

  it('is refused for an ended subscription, too', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, 'paused, retry later', {
      subscription: { status: 'canceled' },
    });
    expect((await retry(app, scan)).status).toBe(409);
  });

  it('is refused with 403 once the grant is void', async () => {
    const app = appOver(db.prisma);
    const scan = await partialGrantScan(app, 'paused, retry later');
    await db.prisma.monthlyScanGrant.update({
      where: { id: scan.grantId },
      data: { status: 'void' },
    });
    expect((await retry(app, scan)).status).toBe(403);
  });
});

describe('the grant-scan wiring of createApp (S2)', () => {
  async function waitForRetryToFinish(scanId: string): Promise<void> {
    const deadline = Date.now() + 20_000;
    for (;;) {
      const scan = await db.prisma.scan.findUniqueOrThrow({ where: { id: scanId } });
      const job = await db.prisma.job.findUnique({ where: { scanId } });
      if (scan.status !== 'Running' && job?.status === 'Done') return;
      if (Date.now() > deadline) throw new Error('the retry did not finish');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  it('reserves the retry against the grant through the app’s own worker', async () => {
    const provider = new RecordingProvider();
    const app = appOver(db.prisma, { autoProcess: true, provider });
    const scan = await partialGrantScan(app, 'paused, retry later');
    const heldWhenAsked: bigint[] = [];
    provider.onSend = async () => {
      heldWhenAsked.push(
        (await db.prisma.monthlyScanGrant.findUniqueOrThrow({ where: { id: scan.grantId } }))
          .committedMicroUsd,
      );
    };

    expect((await retry(app, scan)).status).toBe(202);
    await waitForRetryToFinish(scan.scanId);

    expect(provider.requests.length).toBeGreaterThan(0);
    // The request was reserved before it was sent: the ledger is the real one, not the closed default.
    expect(heldWhenAsked.every((held) => held > 0n)).toBe(true);
    expect((await spendRows(scan.grantId)).committed).toBeGreaterThan(0n);
  });

  // Why, the monitoring variables, and the scan models' variables (read from the process).
  const HELD: readonly (readonly [string, Record<string, string>, Record<string, string>])[] = [
    ['monitoring is off', {}, {}],
    ['the scheduler is stopped', { ...MONITORING_ON, MONITORING_SCHEDULER_ENABLED: 'false' }, {}],
    [
      'the scan models do not fit the grant budgets',
      MONITORING_ON,
      { ANTHROPIC_MODEL: 'claude-unpriced-9' },
    ],
  ];

  function stubScanModels(variables: Record<string, string>): void {
    for (const [name, value] of Object.entries(variables)) vi.stubEnv(name, value);
  }

  it.each(HELD)('refuses the retry while %s, and keeps it unused', async (_why, env, models) => {
    stubScanModels(models);
    const provider = new RecordingProvider();
    const app = appOver(db.prisma, { autoProcess: true, provider, env });
    const scan = await partialGrantScan(app, 'paused, retry later');

    const response = await retry(app, scan);

    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({
      code: 'MONITORING_GRANT_HELD',
      message: 'paused, retry later',
    });
    expect(await db.prisma.scan.findUniqueOrThrow({ where: { id: scan.scanId } })).toMatchObject({
      status: 'Partial',
      moduleRetryCount: 0,
    });
    const job = await db.prisma.job.findUniqueOrThrow({ where: { scanId: scan.scanId } });
    expect(job).toMatchObject({ status: 'Done', type: 'scan' });
    expect((await spendRows(scan.grantId)).committed).toBe(0n);
  });

  const processNow = (app: ReturnType<typeof appOver>, scanId: string, cookie: string) =>
    request(app).post(`/scans/${scanId}/process`).set('Cookie', cookie).send({});

  /** The same monthly scan, not yet run. */
  async function pendingGrantScan(app: ReturnType<typeof appOver>): Promise<PartialGrantScan> {
    const scan = await partialGrantScan(app, 'paused, retry later');
    await db.prisma.scan.update({
      where: { id: scan.scanId },
      data: { status: 'Pending', statusReason: null, completedAt: null },
    });
    await db.prisma.job.update({ where: { scanId: scan.scanId }, data: { status: 'Pending' } });
    return scan;
  }

  it.each(HELD)('refuses to process a monthly scan while %s', async (_why, env, models) => {
    stubScanModels(models);
    const app = appOver(db.prisma, { env });
    const scan = await pendingGrantScan(app);

    const response = await processNow(app, scan.scanId, scan.cookie);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('MONITORING_GRANT_HELD');
  });

  it('accepts to process it when monitoring runs', async () => {
    const app = appOver(db.prisma);
    const scan = await pendingGrantScan(app);

    expect((await processNow(app, scan.scanId, scan.cookie)).status).toBe(202);
  });

  it('still processes a one-time scan while monitoring is off', async () => {
    const app = appOver(db.prisma, { env: {} });
    const user = await signInWithProfile(app, 'one-time@example.com');
    const { scan, purchase } = await seedScan(db.prisma, {
      account: {
        accountId: user.accountId,
        siteProfileId: user.profileId,
        domain: 'https://example.com',
      },
      status: 'Pending',
    });
    await db.prisma.entitlement.create({
      data: { purchaseId: purchase!.id, expiresAt: new Date('2027-12-31T00:00:00Z') },
    });

    expect((await processNow(app, scan.id, user.cookie)).status).toBe(202);
  });
});
