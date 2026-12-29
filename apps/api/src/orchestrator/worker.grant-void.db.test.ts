// A scan whose grant was voided (a refund or a dispute of its month) has no purchase to
// reconcile and nobody to pay for it, so the worker ends it instead of leaving it queued.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  grantRunDeps,
  queueGrantScan,
  RecordingProvider,
} from '../monitoring/monthly/grant-run-support.ts';
import { createTestDb, seedScanModule, type TestDb } from '../test-utils/test-db.ts';
import { processScan } from './worker.ts';

let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.cleanup();
});

async function voidedScan(status: 'Pending' | 'Queued' | 'Running' | 'Completed') {
  const queued = await queueGrantScan(db.prisma);
  await db.prisma.monthlyScanGrant.update({
    where: { id: queued.month.grant.id },
    data: { status: 'void', voidReason: 'refunded' },
  });
  if (status !== 'Pending') {
    await db.prisma.scan.update({
      where: { id: queued.scanId },
      data: {
        status,
        ...(status === 'Completed' ? { completedAt: new Date() } : { startedAt: new Date() }),
      },
    });
  }
  return queued;
}

describe.each(['Pending', 'Queued', 'Running'] as const)('a %s scan of a void grant', (status) => {
  it('is ended Cancelled with the reason grant-void, its job finished, and nothing spent', async () => {
    const { month, scanId } = await voidedScan(status);
    const provider = new RecordingProvider();

    const result = await processScan(grantRunDeps(db.prisma, provider), scanId);

    expect(result).toMatchObject({ status: 'Cancelled', outcome: 'Cancelled', refundId: null });
    const scan = await db.prisma.scan.findUniqueOrThrow({ where: { id: scanId } });
    expect(scan).toMatchObject({ status: 'Cancelled', statusReason: 'grant-void' });
    expect((await db.prisma.job.findUniqueOrThrow({ where: { scanId } })).status).toBe('Done');
    expect(provider.requests).toHaveLength(0);
    expect(await db.prisma.scanModule.count({ where: { scanId } })).toBe(0);
    const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });
    expect(grant).toMatchObject({ status: 'void', committedMicroUsd: 0n });
    expect(
      (
        await db.prisma.monitoringBudget.findFirstOrThrow({
          where: { subscriptionId: month.subscriptionId, kind: 'grant-scans' },
        })
      ).committedMicroUsd,
    ).toBe(0n);
  });
});

describe('a void grant, the other cases', () => {
  it('terminalizes the module rows a running scan left open', async () => {
    const { scanId } = await voidedScan('Running');
    await seedScanModule(db.prisma, {
      scanId,
      module: 'SEO',
      runtimeStatus: 'Running',
      usableOutput: false,
    });

    await processScan(grantRunDeps(db.prisma, new RecordingProvider()), scanId);

    const module = await db.prisma.scanModule.findUniqueOrThrow({
      where: { scanId_module: { scanId, module: 'SEO' } },
    });
    expect(['Unavailable', 'Partial']).toContain(module.runtimeStatus);
    expect(module.statusReason).toBe('ScanCancelled');
  });

  it('leaves a scan that already finished as it is and only closes its job', async () => {
    const { scanId } = await voidedScan('Completed');

    const result = await processScan(grantRunDeps(db.prisma, new RecordingProvider()), scanId);

    expect(result.status).toBe('Completed');
    const scan = await db.prisma.scan.findUniqueOrThrow({ where: { id: scanId } });
    expect(scan.status).toBe('Completed');
    expect(scan.statusReason).not.toBe('grant-void');
    expect((await db.prisma.job.findUniqueOrThrow({ where: { scanId } })).status).toBe('Done');
  });

  it('does the same for a second worker that picks the scan up afterwards', async () => {
    const { scanId } = await voidedScan('Pending');
    const deps = grantRunDeps(db.prisma, new RecordingProvider());

    await processScan(deps, scanId);
    const second = await processScan(deps, scanId);

    expect(second.status).toBe('Cancelled');
    expect((await db.prisma.scan.findUniqueOrThrow({ where: { id: scanId } })).statusReason).toBe(
      'grant-void',
    );
  });

  it('does not touch the scan of an active grant', async () => {
    const queued = await queueGrantScan(db.prisma);
    const provider = new RecordingProvider();

    const result = await processScan(grantRunDeps(db.prisma, provider), queued.scanId);

    expect(result.status).not.toBe('Cancelled');
    expect(provider.requests.length).toBeGreaterThan(0);
  });
});
