// A free snapshot's job is judged by its snapshot row, never by a subscription.

import { expect, it } from 'vitest';

import { describeDb } from '../../test-utils/test-db.ts';
import { candidate, clock, db, post, useSnapshotDb } from '../snapshot/snapshot-test-support.ts';
import { jobEntitlementProblem } from './entitlement.ts';
import { claimNextJob } from './job-store.ts';

async function claimedSnapshotJob() {
  await post(await candidate());
  const job = await claimNextJob(db.prisma, clock.now(), ['visibility-snapshot']);
  if (job === null) throw new Error('no snapshot job is due');
  return job;
}

describeDb('the entitlement of a snapshot job', () => {
  useSnapshotDb();

  it('runs for an account with no subscription', async () => {
    const job = await claimedSnapshotJob();

    await expect(jobEntitlementProblem(db.prisma, job, clock.now(), 7)).resolves.toBeNull();
  });

  it('skips a finished or missing snapshot', async () => {
    const job = await claimedSnapshotJob();
    await db.prisma.visibilitySnapshot.updateMany({ data: { status: 'completed' } });

    await expect(jobEntitlementProblem(db.prisma, job, clock.now(), 7)).resolves.toBe(
      'snapshot-finished',
    );
    await db.prisma.visibilitySnapshot.deleteMany();
    await expect(jobEntitlementProblem(db.prisma, job, clock.now(), 7)).resolves.toBe(
      'snapshot-missing',
    );
  });
});
