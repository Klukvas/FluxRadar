// Claims under competition: parallel requests, and a rival placed between the
// pre-checks and the transaction.

import { expect, it } from 'vitest';

import { describeDb } from '../../test-utils/test-db.ts';
import { SnapshotDomainUsedError } from './claim.ts';
import {
  addProfileTo,
  candidate,
  claimCounts,
  clock,
  db,
  freshIp,
  post,
  requestFor,
  service,
  snapshotEnv,
  useSnapshotDb,
} from './snapshot-test-support.ts';

const refusals = (outcomes: readonly PromiseSettledResult<unknown>[]) =>
  outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason as object] : []));
const created = (outcomes: readonly PromiseSettledResult<unknown>[]) =>
  outcomes.filter((outcome) => outcome.status === 'fulfilled').length;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function gate(): { readonly reached: Promise<void>; readonly open: () => void } {
  let open: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { reached, open };
}

describeDb('the free snapshot: claims under competition', () => {
  useSnapshotDb();

  it('creates one snapshot for six parallel requests of one account', async () => {
    const who = await candidate();
    const profiles = [who.profileId];
    for (let index = 1; index < 6; index += 1) {
      profiles.push(await addProfileTo(who.accountId, `https://site-${index}.example.org`));
    }

    const outcomes = await Promise.allSettled(
      profiles.map((profileId) =>
        service().create(who.accountId, freshIp(), requestFor(profileId)),
      ),
    );

    expect(created(outcomes)).toBe(1);
    for (const refusal of refusals(outcomes)) {
      expect(refusal).toMatchObject({ status: 409, code: 'SNAPSHOT_USED' });
    }
    expect(await claimCounts()).toEqual({ account: 1, domain: 1 });
  });

  it('creates one snapshot for four accounts asking for one domain', async () => {
    const rivals = [];
    for (let index = 0; index < 4; index += 1) {
      rivals.push(await candidate({ domain: 'https://shared.example.org' }));
    }

    const outcomes = await Promise.allSettled(rivals.map((rival) => post(rival)));

    expect(created(outcomes)).toBe(1);
    expect(refusals(outcomes)).toHaveLength(3);
    for (const refusal of refusals(outcomes)) {
      expect(refusal).toBeInstanceOf(SnapshotDomainUsedError);
    }
    expect(await claimCounts()).toEqual({ account: 1, domain: 1 });
  });

  it('answers 409 when the domain was claimed after the pre-check', async () => {
    const who = await candidate({ domain: 'https://taken.example.org' });
    const raced = service({
      hooks: {
        beforeTransaction: async () => {
          await db.prisma.visibilitySnapshotClaim.create({
            data: { domain: 'taken.example.org', claimedAt: clock.now() },
          });
        },
      },
    });

    await expect(post(who, undefined, raced)).rejects.toBeInstanceOf(SnapshotDomainUsedError);
    expect(await claimCounts()).toEqual({ account: 0, domain: 1 });
    expect(await db.prisma.visibilitySnapshot.count()).toBe(0);
    expect(await db.prisma.monitoringJob.count()).toBe(0);
  });

  it('answers 409 when the account claim was taken after the pre-check', async () => {
    const who = await candidate();
    const raced = service({
      hooks: {
        beforeTransaction: async () => {
          await db.prisma.visibilitySnapshotAccountClaim.create({
            data: { accountId: who.accountId, claimedAt: clock.now() },
          });
        },
      },
    });

    await expect(post(who, undefined, raced)).rejects.toMatchObject({
      status: 409,
      code: 'SNAPSHOT_USED',
    });
    expect(await claimCounts()).toEqual({ account: 1, domain: 0 });
    expect(await db.prisma.visibilitySnapshot.count()).toBe(0);
    expect(await db.prisma.monitoringJob.count()).toBe(0);
  });

  it('counts and claims under one lock: a second request waits for the first', async () => {
    const env = snapshotEnv({ MONITORING_SNAPSHOT_DAILY_LIMIT: '1' });
    const holding = gate();
    const rivalStarted = gate();
    const first = service({
      env,
      hooks: {
        // Holds the first transaction after its count while the second one runs.
        afterCounts: async () => {
          holding.open();
          await rivalStarted.reached;
          await pause(500);
        },
      },
    });
    const second = service({
      env,
      hooks: { beforeTransaction: () => Promise.resolve(rivalStarted.open()) },
    });
    const [one, two] = [await candidate(), await candidate()];

    const firstPost = post(one, undefined, first);
    await holding.reached;
    const outcomes = await Promise.allSettled([firstPost, post(two, undefined, second)]);

    expect(created(outcomes)).toBe(1);
    expect(refusals(outcomes)[0]).toMatchObject({ code: 'SNAPSHOT_DAILY_LIMIT' });
    expect(await db.prisma.visibilitySnapshot.count()).toBe(1);
  });

  it('creates exactly the daily limit out of 25 parallel accounts', async () => {
    const roomy = service({
      env: snapshotEnv({ MONITORING_SNAPSHOT_DAILY_USD_CAP: '25' }),
    });
    const rivals = [];
    for (let index = 0; index < 25; index += 1) rivals.push(await candidate());

    const outcomes = await Promise.allSettled(rivals.map((rival) => post(rival, undefined, roomy)));

    expect(created(outcomes)).toBe(20);
    for (const refusal of refusals(outcomes)) {
      expect(refusal).toMatchObject({ code: 'SNAPSHOT_DAILY_LIMIT' });
    }
  });

  it('claims hosts, not registrable domains', async () => {
    await post(await candidate({ domain: 'https://a.example.com' }));
    await post(await candidate({ domain: 'https://b.example.com' }));
    await post(await candidate({ domain: 'https://shop1.prom.ua' }));
    await post(await candidate({ domain: 'https://shop2.prom.ua' }));

    expect(await claimCounts()).toEqual({ account: 4, domain: 4 });
  });
});
