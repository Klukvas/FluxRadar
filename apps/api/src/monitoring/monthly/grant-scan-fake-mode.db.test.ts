// The fake provider of a QA process must behave like a real one under the grant-scan clamp:
// a real adapter is told one search at most and never reports more. A fake that reports the
// fixtures' two and three searches would shut the account's own budget on every QA scan.

import { SearchCapEnforcingProvider } from './fake-search-cap-provider.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { processScan } from '../../orchestrator/worker.ts';
import type { WorkerDeps } from '../../orchestrator/deps.ts';
import { monitoringRuntimePlan } from '../runtime-plan.ts';
import { silentLogger } from '../../http/logger.ts';
import { MockMailer } from '../../email/mailer.ts';
import { grantRunDeps, queueGrantScan, RecordingProvider } from './grant-run-support.ts';
import { grantScanWorkerDeps } from './grant-scan-wiring.ts';
import { MONTH_NOW } from './test-support.ts';

let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.cleanup();
});

async function accountRow(subscriptionId: string) {
  return db.prisma.monitoringBudget.findFirstOrThrow({
    where: { subscriptionId, kind: 'grant-scans' },
  });
}

describe('a grant scan answered by the QA fake provider', () => {
  it('records no bound violation and leaves the account budget open', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);
    const wiring = grantScanWorkerDeps({
      plan: monitoringRuntimePlan({
        MONITORING_ENABLED: 'true',
        MONITORING_OWNER_ALERT_EMAIL: 'owner@example.com',
        MONITORING_PROVIDERS: 'fake',
      }),
      prisma: db.prisma,
      now: () => MONTH_NOW,
      logger: silentLogger,
      mailer: new MockMailer(),
      environment: {},
    });
    const base = grantRunDeps(db.prisma, new RecordingProvider());
    const deps: WorkerDeps = {
      ...base,
      grantSpend: wiring.grantSpend!,
      createAiProvider: wiring.wrapCreateAiProvider!(() => {
        throw new Error('a grant scan never uses the inner factory in fake mode');
      }),
    };

    const result = await processScan(deps, scanId);

    expect(['Completed', 'Partial']).toContain(result.outcome);
    const row = await accountRow(month.subscriptionId);
    expect(row.boundViolationAt).toBeNull();
    expect(row.committedMicroUsd).toBeGreaterThan(0n);
  });
});

describe('a provider that reports more searches than the clamp allows', () => {
  // The shared fixtures answer the discovery questions with two and three searches; under
  // a one-search clamp that is a provider that ignored its cap, and the ledger must say so.
  it('is recorded as a bound violation that shuts the account budget', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);

    await processScan(grantRunDeps(db.prisma, new RecordingProvider()), scanId);

    const row = await accountRow(month.subscriptionId);
    expect(row.boundViolationAt).not.toBeNull();
  });

  it('is not one once the same answers pass through the cap-enforcing wrapper', async () => {
    const { month, scanId } = await queueGrantScan(db.prisma);

    await processScan(
      grantRunDeps(db.prisma, new SearchCapEnforcingProvider(new RecordingProvider())),
      scanId,
    );

    expect((await accountRow(month.subscriptionId)).boundViolationAt).toBeNull();
  });
});
