// The free snapshot through the service: who may ask for one, and what stops them.

import { expect, it } from 'vitest';

import { describeDb } from '../../test-utils/test-db.ts';
import { purgeMonitoringData } from '../retention.ts';
import { SnapshotDomainUsedError } from './claim.ts';
import {
  addProfileTo,
  candidate,
  claimCounts,
  clock,
  db,
  drain,
  post,
  recorded,
  requestFor,
  service,
  snapshotEnv,
  storedSnapshot,
  useSnapshotDb,
} from './snapshot-test-support.ts';
import { snapshotBoundMicroUsd } from './snapshot-bound.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const BOUND = snapshotBoundMicroUsd(snapshotEnv().models);
const CAP = 5_000_000;

const written = async () => ({
  snapshots: await db.prisma.visibilitySnapshot.count(),
  jobs: await db.prisma.monitoringJob.count(),
  ...(await claimCounts()),
});
const NOTHING = { snapshots: 0, jobs: 0, account: 0, domain: 0 };

async function commitDay(kind: 'all' | 'snapshot', cap: number, committed: number): Promise<void> {
  await db.prisma.serviceBudgetDay.create({
    data: { day: '2027-01-20', kind, capMicroUsd: cap, committedMicroUsd: committed },
  });
}

describeDb('the free snapshot: the refusals', () => {
  useSnapshotDb();

  it('claims, stores and queues for a verified account, and spends nothing yet', async () => {
    const who = await candidate();

    const view = await post(who);

    expect(view).toMatchObject({ status: 'queued', statusReason: null, questions: [] });
    expect(await written()).toEqual({ snapshots: 1, jobs: 1, account: 1, domain: 1 });
    expect(await db.prisma.serviceBudgetDay.count()).toBe(0);
  });

  it('asks for a verified email address first', async () => {
    const who = await candidate({ verified: false });

    await expect(post(who)).rejects.toMatchObject({ status: 403, code: 'EMAIL_NOT_VERIFIED' });
    expect(await written()).toEqual(NOTHING);
  });

  it('does not take a profile of another account', async () => {
    const owner = await candidate();
    const other = await candidate();

    await expect(
      service().create(other.accountId, '203.0.113.9', requestFor(owner.profileId)),
    ).rejects.toMatchObject({ status: 404 });
    expect(await written()).toEqual(NOTHING);
  });

  it('asks for the business facts the questions are written from', async () => {
    const who = await candidate({
      profile: { industry: null, offerings: ' ', businessDescription: null },
    });

    await expect(post(who)).rejects.toMatchObject({ status: 422, code: 'PROFILE_INCOMPLETE' });
    expect(await written()).toEqual(NOTHING);
  });

  it('queues nothing while the emergency stop is on, or without an address secret', async () => {
    const who = await candidate();

    for (const stopped of [service({ schedulerOn: false }), service({ ipSecret: null })]) {
      await expect(post(who, '203.0.113.9', stopped)).rejects.toMatchObject({
        status: 503,
        code: 'SNAPSHOT_PAUSED',
      });
    }
    expect(await written()).toEqual(NOTHING);
  });

  it('gives an account one snapshot, also after the row was purged', async () => {
    const who = await candidate();
    await post(who);
    clock.advanceMs(31 * DAY_MS);
    await purgeMonitoringData(db.prisma, clock.now());
    expect(await db.prisma.visibilitySnapshot.count()).toBe(0);
    const another = await addProfileTo(who.accountId, 'https://second.example.org');

    await expect(
      service().create(who.accountId, '203.0.113.9', requestFor(another)),
    ).rejects.toMatchObject({ status: 409, code: 'SNAPSHOT_USED' });
  });

  it('gives a domain one snapshot, whatever form the second account writes it in', async () => {
    await post(await candidate({ domain: 'https://clinic.example.org' }));
    const before = await written();

    for (const domain of [
      'https://www.clinic.example.org',
      'https://m.clinic.example.org',
      'https://Clinic.Example.org:8443',
      'https://clinic.example.org.',
    ]) {
      const other = await candidate({ domain });
      const refused = await post(other).catch((error: unknown) => error);

      expect(refused).toBeInstanceOf(SnapshotDomainUsedError);
      expect((refused as SnapshotDomainUsedError).claimedAt).toEqual(new Date(clock.now()));
    }
    expect(await written()).toEqual(before);
    expect(await db.prisma.serviceBudgetDay.count()).toBe(0);
  });

  it('takes three snapshots from one IPv6 /56 in 30 days and no fourth', async () => {
    for (const address of ['2001:db8:1:ab01::1', '2001:db8:1:ab02::2', '2001:db8:1:abff::3']) {
      await post(await candidate(), address);
    }

    await expect(post(await candidate(), '2001:db8:1:ab7f::4')).rejects.toMatchObject({
      status: 429,
      code: 'SNAPSHOT_IP_LIMIT',
    });
    await expect(post(await candidate(), '2001:db8:1:ac00::1')).resolves.toBeDefined();
    clock.advanceMs(31 * DAY_MS);
    await expect(post(await candidate(), '2001:db8:1:ab7f::4')).resolves.toBeDefined();
  });

  it('takes three snapshots under one registrable domain and no fourth', async () => {
    for (const host of ['a', 'b', 'c']) {
      await post(await candidate({ domain: `https://${host}.example.com` }));
    }

    await expect(post(await candidate({ domain: 'https://d.example.com' }))).rejects.toMatchObject({
      status: 429,
      code: 'SNAPSHOT_DOMAIN_LIMIT',
    });
    await expect(post(await candidate({ domain: 'https://example.net' }))).resolves.toBeDefined();
  });

  it('stops at the daily count and says when to come back', async () => {
    const limited = service({ env: snapshotEnv({ MONITORING_SNAPSHOT_DAILY_LIMIT: '2' }) });
    await post(await candidate(), undefined, limited);
    await post(await candidate(), undefined, limited);

    await expect(post(await candidate(), undefined, limited)).rejects.toMatchObject({
      status: 503,
      code: 'SNAPSHOT_DAILY_LIMIT',
      retryAfterSeconds: 14 * 60 * 60,
    });
  });

  it('refuses when the snapshot day has no room for one more', async () => {
    await commitDay('snapshot', CAP, CAP - BOUND + 1);

    await expect(post(await candidate())).rejects.toMatchObject({ code: 'SNAPSHOT_DAILY_LIMIT' });
    expect(await written()).toEqual(NOTHING);
  });

  it.each([
    ['snapshot', CAP],
    ['all', 30_000_000],
  ] as const)('prices the queued snapshots against the %s day (D-C101)', async (kind, cap) => {
    await commitDay(kind, cap, cap - Math.floor(2.5 * BOUND));
    await post(await candidate());
    await post(await candidate());

    await expect(post(await candidate())).rejects.toMatchObject({ code: 'SNAPSHOT_DAILY_LIMIT' });
    expect(await written()).toEqual({ snapshots: 2, jobs: 2, account: 2, domain: 2 });
  });

  it('writes nothing into monitoring, and keeps no answer text', async () => {
    const view = await post(await candidate());
    await drain(recorded().context);

    const row = await storedSnapshot(view.id);
    expect(row.status).toBe('completed');
    expect(row.costMicroUsd).toBeGreaterThan(0);
    expect(row.resultsJson).not.toContain('rawText');
    const counts = await Promise.all([
      db.prisma.monitoredSite.count(),
      db.prisma.monitoredQuestion.count(),
      db.prisma.visibilityRun.count(),
      db.prisma.visibilityAnswer.count(),
      db.prisma.visibilityResult.count(),
      db.prisma.extractionCache.count(),
      db.prisma.monitoringBudget.count(),
      db.prisma.monitoringConsent.count(),
    ]);
    expect(counts).toEqual(new Array(8).fill(0));
  });

  it('runs on what was captured at the request, not on the profile of today', async () => {
    const who = await candidate();
    const view = await post(who);
    await db.prisma.siteProfile.update({
      where: { id: who.profileId },
      data: { name: 'Another Name', industry: 'plumbing', offerings: 'pipes' },
    });
    const run = recorded();
    await drain(run.context);

    expect(run.generations[0]).toContain('dentistry');
    expect(run.generations[0]).not.toContain('plumbing');
    expect(run.asked[0]?.input.subject?.name).toBe('Smile Clinic');
    expect((await service().view(who.accountId, view.id)).brandName).toBe('Smile Clinic');
  });
});
