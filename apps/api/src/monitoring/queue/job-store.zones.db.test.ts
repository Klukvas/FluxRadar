// Lease recovery on a database set to another time zone. Its statements are raw SQL, and
// the columns hold UTC without a zone: a zone east of UTC would end a live lease early,
// one west of it would miss an expired one and requeue a job with no attempt left.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestDb, type TestDb } from '../../test-utils/test-db.ts';
import { fixedClock } from '../clock.ts';
import { inTimeZone } from '../db-time-test-support.ts';
import { MONITORING_JOB_MAX_ATTEMPTS, enqueueJob, recoverExpiredJobs } from './job-store.ts';

const ZONES = ['Europe/Kyiv', 'America/New_York'];
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

let db: TestDb;
const clock = fixedClock('2027-01-12T10:00:00Z');

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await db.cleanup();
});

beforeEach(async () => {
  await db.prisma.monitoringJob.deleteMany();
});

let sequence = 0;
async function claimedJob(leaseEndsInMs: number, attempts = MONITORING_JOB_MAX_ATTEMPTS) {
  sequence += 1;
  const dedupKey = `zone:${sequence}`;
  await enqueueJob(db.prisma, { kind: 'health-check', dedupKey });
  return db.prisma.monitoringJob.update({
    where: { dedupKey },
    data: {
      status: 'claimed',
      attempts,
      claimedAt: clock.now(),
      leaseUntil: new Date(clock.now().getTime() + leaseEndsInMs),
    },
  });
}

const statusOf = async (id: string) =>
  (await db.prisma.monitoringJob.findUniqueOrThrow({ where: { id } })).status;

describe.each(ZONES)('lease recovery in %s', (zone) => {
  it('leaves a live lease alone, last attempt or not', async () => {
    const last = await claimedJob(HOUR_MS);
    const earlier = await claimedJob(HOUR_MS, 1);

    const recovered = await recoverExpiredJobs(inTimeZone(db.prisma, zone), clock.now());

    expect(recovered).toEqual({ requeued: 0, failed: 0 });
    expect(await statusOf(last.id)).toBe('claimed');
    expect(await statusOf(earlier.id)).toBe('claimed');
  });

  it('fails an expired last attempt rather than requeueing it, stamped in UTC', async () => {
    const job = await claimedJob(-MINUTE_MS);

    const recovered = await recoverExpiredJobs(inTimeZone(db.prisma, zone), clock.now());

    expect(recovered).toEqual({ requeued: 0, failed: 1 });
    expect(
      await db.prisma.monitoringJob.findUniqueOrThrow({ where: { id: job.id } }),
    ).toMatchObject({
      status: 'failed',
      statusReason: 'lease-expired',
      finishedAt: clock.now(),
      updatedAt: clock.now(),
    });
  });

  it('locks the expired rows first, and only those', async () => {
    await claimedJob(-MINUTE_MS);
    const live = await claimedJob(HOUR_MS);
    let unlocked: { id: string }[] = [];
    // Looks from another connection, right after the first statement of the recovery.
    const zoned = inTimeZone(db.prisma, zone, (tx) => {
      let hasLooked = false;
      return new Proxy(tx, {
        get: (target, key) => {
          if (key !== '$queryRaw') return Reflect.get(target, key);
          return async (...args: Parameters<typeof target.$queryRaw>) => {
            const rows = await target.$queryRaw(...args);
            if (!hasLooked) {
              hasLooked = true;
              unlocked = await db.prisma.$queryRaw<{ id: string }[]>`
                SELECT "id" FROM "MonitoringJob" FOR UPDATE SKIP LOCKED`;
            }
            return rows;
          };
        },
      });
    });

    await recoverExpiredJobs(zoned, clock.now());

    expect(unlocked).toEqual([{ id: live.id }]);
  });
});
