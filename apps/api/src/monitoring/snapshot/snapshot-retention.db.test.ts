// How long a snapshot and its two claims are kept.

import { expect, it } from 'vitest';

import { describeDb } from '../../test-utils/test-db.ts';
import { deleteMonitoringData } from '../data-deletion.ts';
import { purgeMonitoringData } from '../retention.ts';
import { candidate, claimCounts, clock, db, post, useSnapshotDb } from './snapshot-test-support.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

describeDb('snapshot retention', () => {
  useSnapshotDb();

  it('purges the snapshot at its expiry and the domain claim after 730 days', async () => {
    await post(await candidate());

    clock.advanceMs(29 * DAY_MS);
    await purgeMonitoringData(db.prisma, clock.now());
    expect(await db.prisma.visibilitySnapshot.count()).toBe(1);

    clock.advanceMs(2 * DAY_MS);
    const first = await purgeMonitoringData(db.prisma, clock.now());
    expect(first).toMatchObject({ deletedSnapshotCount: 1, deletedSnapshotDomainClaimCount: 0 });
    expect(await claimCounts()).toEqual({ account: 1, domain: 1 });

    clock.advanceMs(700 * DAY_MS);
    const second = await purgeMonitoringData(db.prisma, clock.now());
    expect(second.deletedSnapshotDomainClaimCount).toBe(1);
    expect(await claimCounts()).toEqual({ account: 1, domain: 0 });
  });

  it('keeps the domain claim and drops the account claim when the account is erased', async () => {
    const who = await candidate();
    await post(who);

    await db.prisma.$transaction((tx) => deleteMonitoringData(tx, who.accountId));

    expect(await claimCounts()).toEqual({ account: 0, domain: 1 });
    expect(await db.prisma.visibilitySnapshot.count()).toBe(0);
  });
});
