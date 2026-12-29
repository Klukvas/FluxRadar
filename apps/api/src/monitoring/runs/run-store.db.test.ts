// The slot counters of a run on PostgreSQL: the conditional increments that bound
// the calls of a run whatever happens to leases and workers (D-C38).

import { describe, expect, it } from 'vitest';

import type { TestDb } from '../../test-utils/test-db.ts';
import { inTimeZone } from '../db-time-test-support.ts';
import { clock, useRunDb } from './visibility-job-harness.ts';
import { claimExtraSlot, claimFirstSlot, releaseSlot } from './run-store.ts';
import { seedRun, seedRunWorld } from './test-support.ts';

// The vitest config finds database-backed files by their import of the test-db harness.
const db: TestDb = useRunDb();

async function plannedRun(plannedAnswers: number, extraRequestsCap: number) {
  const world = await seedRunWorld(db.prisma, { tier: 'Monitor' });
  return seedRun(db.prisma, world, world.sites[0]!, {
    status: 'running',
    plannedAnswers,
    extraRequestsCap,
  });
}

const stored = (runId: string) =>
  db.prisma.visibilityRun.findUniqueOrThrow({
    where: { id: runId },
    select: { completedAnswers: true, extraRequestsUsed: true },
  });

describe('the first-call slots', () => {
  it('refuses the slot after the last planned one', async () => {
    const run = await plannedRun(3, 0);
    const claims: boolean[] = [];
    for (let call = 0; call < 4; call += 1) {
      claims.push(await claimFirstSlot(db.prisma, run.id, clock.now()));
    }
    expect(claims).toEqual([true, true, true, false]);
    expect((await stored(run.id)).completedAnswers).toBe(3);
  });

  it('lets exactly the planned number of racing claimers through', async () => {
    const run = await plannedRun(3, 0);
    const claims = await Promise.all(
      Array.from({ length: 12 }, () => claimFirstSlot(db.prisma, run.id, clock.now())),
    );
    expect(claims.filter(Boolean)).toHaveLength(3);
    expect((await stored(run.id)).completedAnswers).toBe(3);
  });

  it('hands a released slot to the next claim and never goes below zero', async () => {
    const run = await plannedRun(1, 0);
    expect(await claimFirstSlot(db.prisma, run.id, clock.now())).toBe(true);
    expect(await claimFirstSlot(db.prisma, run.id, clock.now())).toBe(false);
    await releaseSlot(db.prisma, run.id, 'first', clock.now());
    await releaseSlot(db.prisma, run.id, 'first', clock.now());
    expect((await stored(run.id)).completedAnswers).toBe(0);
    expect(await claimFirstSlot(db.prisma, run.id, clock.now())).toBe(true);
  });
});

describe('the pool slots', () => {
  it('refuses the slot after the cap, and gives a released one back', async () => {
    const run = await plannedRun(9, 2);
    const claims: boolean[] = [];
    for (let call = 0; call < 3; call += 1) {
      claims.push(await claimExtraSlot(db.prisma, run.id, clock.now()));
    }
    expect(claims).toEqual([true, true, false]);
    await releaseSlot(db.prisma, run.id, 'extra', clock.now());
    expect(await claimExtraSlot(db.prisma, run.id, clock.now())).toBe(true);
    expect((await stored(run.id)).extraRequestsUsed).toBe(2);
  });
});

describe('the slot writes on a database set to another time zone', () => {
  it('stamps every one of them in UTC', async () => {
    const run = await plannedRun(1, 1);
    const zoned = inTimeZone(db.prisma, 'Europe/Kyiv');
    const writes = [
      () => claimFirstSlot(zoned, run.id, clock.now()),
      () => claimExtraSlot(zoned, run.id, clock.now()),
      () => releaseSlot(zoned, run.id, 'first', clock.now()),
      () => releaseSlot(zoned, run.id, 'extra', clock.now()),
    ];
    for (const write of writes) {
      await db.prisma.visibilityRun.update({
        where: { id: run.id },
        data: { updatedAt: new Date(0) },
      });
      await write();
      const row = await db.prisma.visibilityRun.findUniqueOrThrow({ where: { id: run.id } });
      expect(row.updatedAt).toEqual(clock.now());
    }
  });
});
