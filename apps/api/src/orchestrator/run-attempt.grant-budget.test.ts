// What a monthly grant scan may spend while it runs: one search per request, the smaller
// of the plan's and the grant's request limit, and a stop that is worded by its cause.

import {
  SpendLimitReachedError,
  type SpendLedger,
  type SpendLimitKind,
  type SpendReservationRequest,
} from '@fluxradar/ai';
import { TARIFFS } from '@fluxradar/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  GRANT_BUDGET_STOP_REASON,
  GRANT_PAUSED_REASON,
  GRANT_SAFEGUARD_REASON,
  readGrantStop,
} from '../monitoring/monthly/grant-capabilities.ts';
import {
  grantRunDeps,
  queueGrantScan,
  RecordingProvider,
} from '../monitoring/monthly/grant-run-support.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { processScan } from './worker.ts';

let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.cleanup();
});

async function geoRow(scanId: string) {
  return db.prisma.scanModule.findUniqueOrThrow({
    where: { scanId_module: { scanId, module: 'AI SEO / GEO' } },
  });
}

async function uxRow(scanId: string) {
  return db.prisma.scanModule.findUniqueOrThrow({
    where: { scanId_module: { scanId, module: 'UX/Conversion' } },
  });
}

const markerOf = (row: { metadataJson: string }): unknown =>
  (JSON.parse(row.metadataJson) as { grantStop?: unknown }).grantStop;

// Request sequences, as the modules number them: answers 1..n, the UX review 1001, the
// evaluators from 2000. A ledger can refuse one stage by the label `provider:sequence`.
const UX_SEQUENCE = 1001;
const EVALUATION_SEQUENCE = 2000;

/** Approves every reservation except the ones `refuse` names; no database, no violations. */
function stagedLedger(refuse: (sequence: number) => SpendLimitKind | null): SpendLedger {
  let reservations = 0;
  return {
    reserve: async (request: SpendReservationRequest) => {
      const limit = refuse(Number(request.label.split(':')[1]));
      if (limit !== null) {
        throw new SpendLimitReachedError(
          limit,
          limit === 'blocked'
            ? 'the grant-scans budget is blocked after a bound violation'
            : 'refused by the test ledger',
        );
      }
      reservations += 1;
      return { id: `reservation-${reservations}`, amountMicroUsd: 0, scope: request.scope };
    },
    settle: async () => ({ boundViolation: false }),
    release: async () => {},
  };
}

describe('a grant scan that runs to the end', () => {
  it('sends every request clamped to one search and no reasoning, and never to Gemini', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();

    await processScan(grantRunDeps(db.prisma, provider), scanId);

    expect(provider.requests.length).toBeGreaterThan(0);
    for (const request of provider.requests) {
      expect(request.caps?.maxSearchUnits).toBeLessThanOrEqual(1);
      expect(request.caps?.maxReasoningUnits).toBe(0);
      expect(request.provider === 'anthropic' || request.provider === 'openai').toBe(true);
    }
    expect(provider.requests.some((request) => request.webSearch === true)).toBe(true);
  });

  it('books what it spends on the grant and on the account row, and ends the grant', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);

    const result = await processScan(grantRunDeps(db.prisma, new RecordingProvider()), scanId);

    expect(['Completed', 'Partial']).toContain(result.outcome);
    const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });
    expect(grant.committedMicroUsd).toBeGreaterThan(0n);
    expect(grant.committedMicroUsd).toBeLessThan(grant.budgetMicroUsd);
    const account = await db.prisma.monitoringBudget.findFirstOrThrow({
      where: { subscriptionId: month.subscriptionId, kind: 'grant-scans' },
    });
    expect(account.committedMicroUsd).toBe(grant.committedMicroUsd);
    // The scan finished, so the grant moves on from `scan-created`.
    expect(grant.status).toBe('completed');
  });
});

describe('the request limit', () => {
  it('is the smaller of the plan limit and the grant limit', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);
    await db.prisma.monthlyScanGrant.update({
      where: { id: month.grant.id },
      data: { aiRequestLimit: 3 },
    });
    const provider = new RecordingProvider();

    await processScan(grantRunDeps(db.prisma, provider), scanId);

    expect(provider.requests.length).toBeGreaterThan(0);
    expect(provider.requests.length).toBeLessThanOrEqual(3);
  });

  it('does not let a grant limit above the plan limit raise it', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma, { tier: 'Monitor' });
    await db.prisma.monthlyScanGrant.update({
      where: { id: month.grant.id },
      data: { aiRequestLimit: 1000 },
    });
    const provider = new RecordingProvider();

    await processScan(grantRunDeps(db.prisma, provider), scanId);

    // Basic allows 50 requests however many the grant would.
    expect(provider.requests.length).toBeLessThanOrEqual(50);
  });
});

describe('the request limit at the call site', () => {
  it('is the plan limit when the plan allows fewer requests than the grant does', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma, { tier: 'Monitor' });
    await db.prisma.monthlyScanGrant.update({
      where: { id: month.grant.id },
      data: { aiRequestLimit: 1000 },
    });
    const basic = TARIFFS.Basic as { aiRequestLimit: number };
    const original = basic.aiRequestLimit;
    basic.aiRequestLimit = 3;
    const provider = new RecordingProvider();
    try {
      await processScan(grantRunDeps(db.prisma, provider), scanId);
    } finally {
      basic.aiRequestLimit = original;
    }

    // A scan of this fixture asks eight requests; only the plan's three may go out.
    expect(provider.requests.length).toBeGreaterThan(0);
    expect(provider.requests.length).toBeLessThanOrEqual(3);
  });

  it('is the operator limit when MONITORING_SCAN_AI_REQUEST_LIMIT is the smallest', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);
    await db.prisma.monthlyScanGrant.update({
      where: { id: month.grant.id },
      data: { aiRequestLimit: 100 },
    });
    const provider = new RecordingProvider();
    const deps = grantRunDeps(db.prisma, provider);

    await processScan({ ...deps, grantSpend: { ...deps.grantSpend!, requestLimit: 2 } }, scanId);

    expect(provider.requests.length).toBeGreaterThan(0);
    expect(provider.requests.length).toBeLessThanOrEqual(2);
  });

  it('never lets an operator limit above the grant limit raise it', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);
    await db.prisma.monthlyScanGrant.update({
      where: { id: month.grant.id },
      data: { aiRequestLimit: 2 },
    });
    const provider = new RecordingProvider();
    const deps = grantRunDeps(db.prisma, provider);

    await processScan({ ...deps, grantSpend: { ...deps.grantSpend!, requestLimit: 500 } }, scanId);

    expect(provider.requests.length).toBeLessThanOrEqual(2);
  });
});

describe('why a grant scan stopped', () => {
  it('says "monthly cost limit reached" when the grant ran out of money', async () => {
    // Less than one search request can be reserved against: every search call is refused.
    const { month, scanId } = await queueGrantScan(db.prisma, { budgetMicroUsd: 50_000n });
    const provider = new RecordingProvider();

    const result = await processScan(grantRunDeps(db.prisma, provider), scanId);

    expect(result.outcome).toBe('Partial');
    expect((await geoRow(scanId)).statusReason).toMatch(/^monthly cost limit reached(;|$)/);
    expect(markerOf(await geoRow(scanId))).toBe('budget');
    // The review's own request is cheaper than a search answer and fits what is left, so the
    // scan's marker rides on the UX row without the review having been refused.
    expect(markerOf(await uxRow(scanId))).toBe('budget');
    // The one-search Claude requests need 98,000 and the grant holds less: none reached Claude.
    expect(
      provider.requests.filter(
        (request) => request.provider === 'anthropic' && request.webSearch === true,
      ),
    ).toHaveLength(0);
    const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });
    expect(grant.committedMicroUsd).toBeLessThanOrEqual(50_000n);
  });

  it('says "paused, retry later" when the service-wide daily cap refuses', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();

    await processScan(grantRunDeps(db.prisma, provider, { dailyCapMicroUsd: 1_000 }), scanId);

    expect((await geoRow(scanId)).statusReason).toMatch(/^paused, retry later(;|$)/);
    expect(markerOf(await geoRow(scanId))).toBe('paused');
    expect((await uxRow(scanId)).statusReason).toBe('paused, retry later');
    expect(provider.requests).toHaveLength(0);
  });

  it('says "paused, retry later" when the ledger cannot be reached', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();
    const unreachable: SpendLedger = {
      reserve: async () => {
        throw new SpendLimitReachedError('ledger-unavailable', 'the database did not answer');
      },
      settle: async () => ({ boundViolation: false }),
      release: async () => {},
    };
    const deps = grantRunDeps(db.prisma, provider);

    await processScan(
      { ...deps, grantSpend: { ...deps.grantSpend!, ledger: unreachable } },
      scanId,
    );

    expect((await geoRow(scanId)).statusReason).toMatch(/^paused, retry later(;|$)/);
    expect(provider.requests).toHaveLength(0);
  });

  it('says "paused by our cost safeguard" when a bound violation shut the account budget', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);
    await db.prisma.monitoringBudget.updateMany({
      where: { subscriptionId: month.subscriptionId, kind: 'grant-scans' },
      data: { boundViolationAt: new Date('2027-01-15T09:00:00Z') },
    });
    const provider = new RecordingProvider();

    await processScan(grantRunDeps(db.prisma, provider), scanId);

    // No promise of a retry and no word about charges: the owner decides when it can go on.
    expect((await geoRow(scanId)).statusReason).toBe(GRANT_SAFEGUARD_REASON);
    expect(markerOf(await geoRow(scanId))).toBe('safeguard');
    expect((await uxRow(scanId)).statusReason).toBe(GRANT_SAFEGUARD_REASON);
    expect(provider.requests).toHaveLength(0);
    const rows = await db.prisma.scanModule.findMany({ where: { scanId } });
    // Interface H stays budget-or-null: a safeguard hold is not the customer's money.
    expect(readGrantStop(rows.map((row) => row.metadataJson))).toBeNull();
  });

  it('never words a failure that is not about money as a cost limit', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();
    provider.onSend = async () => {
      throw new Error('upstream exploded');
    };

    await processScan(grantRunDeps(db.prisma, provider), scanId);

    const reason = (await geoRow(scanId)).statusReason;
    expect(reason).not.toMatch(/monthly cost limit reached/);
    expect(reason).not.toMatch(/paused, retry later/);
    expect(markerOf(await geoRow(scanId))).toBeUndefined();
    expect(markerOf(await uxRow(scanId))).toBeUndefined();
  });

  it('spends nothing on a grant that has none left, and still ends the scan', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma, {
      budgetMicroUsd: 1_300_000n,
      committedMicroUsd: 1_300_000n,
    });
    const provider = new RecordingProvider();

    const result = await processScan(grantRunDeps(db.prisma, provider), scanId);

    expect(['Partial', 'Failed', 'Completed']).toContain(result.outcome);
    expect(provider.requests).toHaveLength(0);
    const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });
    expect(grant.committedMicroUsd).toBe(1_300_000n);
  });
});

describe('a stop that comes in a later stage than the answers', () => {
  async function runStaged(refuse: (sequence: number) => SpendLimitKind | null) {
    const { scanId } = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();
    const deps = grantRunDeps(db.prisma, provider);
    await processScan(
      { ...deps, grantSpend: { ...deps.grantSpend!, ledger: stagedLedger(refuse) } },
      scanId,
    );
    return scanId;
  }

  it('words the UX row and marks the scan when the budget runs out during UX', async () => {
    const scanId = await runStaged((sequence) => (sequence === UX_SEQUENCE ? 'budget' : null));

    // The GEO stage finished before the money ran out: it says nothing about it.
    expect(markerOf(await geoRow(scanId))).toBeUndefined();
    expect((await geoRow(scanId)).statusReason ?? '').not.toMatch(/monthly cost limit reached/);
    const ux = await uxRow(scanId);
    expect(ux.runtimeStatus).toBe('Partial');
    expect(ux.statusReason).toBe('monthly cost limit reached');
    expect(markerOf(ux)).toBe('budget');
    const rows = await db.prisma.scanModule.findMany({ where: { scanId } });
    expect(readGrantStop(rows.map((row) => row.metadataJson))).toBe('budget');
  });

  it('marks the scan when only the evaluators were refused for money', async () => {
    const scanId = await runStaged((sequence) =>
      sequence >= EVALUATION_SEQUENCE ? 'budget' : null,
    );

    const geo = await geoRow(scanId);
    expect(markerOf(geo)).toBe('budget');
    expect(geo.runtimeStatus).not.toBe('Completed');
    expect(geo.statusReason).toBe('monthly cost limit reached');
  });

  it('rewrites a GEO pause to the budget wording when the money runs out in UX, and the scan reads as money', async () => {
    const scanId = await runStaged((sequence) => {
      if (sequence === UX_SEQUENCE) return 'budget';
      return sequence < UX_SEQUENCE ? 'service-cap' : null;
    });

    // The scan as a whole is a budget stop (a retry is refused), so the GEO row, written
    // while it was only paused, must not keep promising that a retry will do.
    expect(markerOf(await geoRow(scanId))).toBe('budget');
    expect((await geoRow(scanId)).statusReason).toBe('monthly cost limit reached');
    expect(markerOf(await uxRow(scanId))).toBe('budget');
    expect((await uxRow(scanId)).statusReason).toBe('monthly cost limit reached');
  });

  it('keeps a GEO pause as it is when the UX review is paused too', async () => {
    const scanId = await runStaged(() => 'service-cap');

    expect((await geoRow(scanId)).statusReason).toBe('paused, retry later');
    expect(markerOf(await geoRow(scanId))).toBe('paused');
    expect((await uxRow(scanId)).statusReason).toBe('paused, retry later');
  });

  it('does not word a UX failure that is not about money as a stop, even after a GEO stop', async () => {
    const scanId = await runStaged((sequence) => (sequence < UX_SEQUENCE ? 'budget' : null));
    const rows = await db.prisma.scanModule.findMany({ where: { scanId } });

    expect(markerOf(await geoRow(scanId))).toBe('budget');
    // Whatever the UX review did, it was not refused for money, so its own reason stays its own.
    const ux = rows.find((row) => row.module === 'UX/Conversion')!;
    expect(ux.statusReason ?? '').not.toMatch(/monthly cost limit reached|paused, retry later/);
    expect(markerOf(ux)).toBe('budget');
  });
});

describe('a stop that the safeguard makes worse than a pause', () => {
  async function runStaged(refuse: (sequence: number) => SpendLimitKind | null) {
    const { scanId } = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();
    const deps = grantRunDeps(db.prisma, provider);
    await processScan(
      { ...deps, grantSpend: { ...deps.grantSpend!, ledger: stagedLedger(refuse) } },
      scanId,
    );
    return scanId;
  }

  it('rewrites a GEO pause to the safeguard wording when the hold is found in UX', async () => {
    const scanId = await runStaged((sequence) => {
      if (sequence === UX_SEQUENCE) return 'blocked';
      return sequence < UX_SEQUENCE ? 'service-cap' : null;
    });

    expect((await geoRow(scanId)).statusReason).toBe(GRANT_SAFEGUARD_REASON);
    expect(markerOf(await geoRow(scanId))).toBe('safeguard');
    expect((await uxRow(scanId)).statusReason).toBe(GRANT_SAFEGUARD_REASON);
  });

  it('rewrites a safeguard hold to the budget wording when the money runs out in UX', async () => {
    const scanId = await runStaged((sequence) =>
      sequence === UX_SEQUENCE ? 'budget' : sequence < UX_SEQUENCE ? 'blocked' : null,
    );

    expect((await geoRow(scanId)).statusReason).toBe(GRANT_BUDGET_STOP_REASON);
    expect(markerOf(await geoRow(scanId))).toBe('budget');
  });
});

describe('a pause that the grant would refuse a retry of', () => {
  const DAY_CAP_FOR_NOTHING = { dailyCapMicroUsd: 1_000 } as const;

  it('keeps "paused, retry later" while a retry would be allowed', async () => {
    const { scanId } = await queueGrantScan(db.prisma);

    await processScan(
      grantRunDeps(db.prisma, new RecordingProvider(), DAY_CAP_FOR_NOTHING),
      scanId,
    );

    expect((await geoRow(scanId)).statusReason).toBe(GRANT_PAUSED_REASON);
    expect((await uxRow(scanId)).statusReason).toBe(GRANT_PAUSED_REASON);
  });

  it('says "monthly cost limit reached" when the day cap and the grant money run out together', async () => {
    // Less than one request's bound left on the grant, and a day cap that refuses first:
    // the ledger reports a pause, but a retry would be refused as spent money.
    const { scanId } = await queueGrantScan(db.prisma, { budgetMicroUsd: 50_000n });

    await processScan(
      grantRunDeps(db.prisma, new RecordingProvider(), DAY_CAP_FOR_NOTHING),
      scanId,
    );

    expect((await geoRow(scanId)).statusReason).toBe(GRANT_BUDGET_STOP_REASON);
    expect(markerOf(await geoRow(scanId))).toBe('budget');
    expect((await uxRow(scanId)).statusReason).toBe(GRANT_BUDGET_STOP_REASON);
    const rows = await db.prisma.scanModule.findMany({ where: { scanId } });
    expect(readGrantStop(rows.map((row) => row.metadataJson))).toBe('budget');
  });

  it('says "paused by our cost safeguard" when the day cap pauses a scan whose row is held', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);
    await db.prisma.monitoringBudget.updateMany({
      where: { subscriptionId: month.subscriptionId, kind: 'grant-scans' },
      data: { boundViolationAt: new Date('2027-01-15T09:00:00Z') },
    });

    await processScan(
      grantRunDeps(db.prisma, new RecordingProvider(), DAY_CAP_FOR_NOTHING),
      scanId,
    );

    expect((await geoRow(scanId)).statusReason).toBe(GRANT_SAFEGUARD_REASON);
    expect((await uxRow(scanId)).statusReason).toBe(GRANT_SAFEGUARD_REASON);
  });

  it('says "monthly cost limit reached" when no budget row is open for the grant period', async () => {
    // The ledger refuses a reservation with no open row as `budget`; the end-of-attempt check
    // must judge it the same way (a missing row among the loaded ones is zero left).
    const { month, scanId } = await queueGrantScan(db.prisma);
    await db.prisma.monitoringBudget.deleteMany({
      where: { subscriptionId: month.subscriptionId, kind: 'grant-scans' },
    });

    await processScan(
      grantRunDeps(db.prisma, new RecordingProvider(), DAY_CAP_FOR_NOTHING),
      scanId,
    );

    expect((await geoRow(scanId)).statusReason).toBe(GRANT_BUDGET_STOP_REASON);
  });
});
