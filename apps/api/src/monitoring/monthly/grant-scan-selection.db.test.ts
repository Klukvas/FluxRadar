// The QA clock runs the scans of monthly grants and nobody else's: the selection it uses
// is the one place that guarantees it, so it is tested against real rows.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createTestDb,
  seedAccountWithProfile,
  seedScan,
  type TestDb,
} from '../../test-utils/test-db.ts';
import { queueGrantScan } from './grant-run-support.ts';
import { pendingGrantScanJobWhere } from './grant-scan-selection.ts';

let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.cleanup();
});

async function oneTimeScanWithPendingJob() {
  const account = await seedAccountWithProfile(db.prisma);
  const { scan } = await seedScan(db.prisma, { account, status: 'Pending' });
  await db.prisma.job.create({ data: { scanId: scan.id, type: 'scan', status: 'Pending' } });
  return scan.id;
}

const selected = async (alreadyRan: ReadonlySet<string> = new Set()) =>
  (
    await db.prisma.job.findMany({
      where: pendingGrantScanJobWhere(alreadyRan),
      select: { scanId: true },
    })
  ).map((job) => job.scanId);

describe('the QA clock scan selection', () => {
  it('selects the pending job of a grant scan and never a one-time scan', async () => {
    const grant = await queueGrantScan(db.prisma);
    await oneTimeScanWithPendingJob();

    expect(await selected()).toEqual([grant.scanId]);
  });

  it('selects nothing when only one-time scans are queued', async () => {
    await oneTimeScanWithPendingJob();

    expect(await selected()).toEqual([]);
  });

  it('does not name a scan it already ran, and skips jobs that are not pending', async () => {
    const grant = await queueGrantScan(db.prisma);

    expect(await selected(new Set([grant.scanId]))).toEqual([]);
    await db.prisma.job.update({ where: { scanId: grant.scanId }, data: { status: 'Done' } });
    expect(await selected()).toEqual([]);
  });
});
