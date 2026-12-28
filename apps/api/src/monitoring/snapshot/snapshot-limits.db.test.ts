// The edges of the refusals: how long each limit counts, what it counts, and which
// refusal wins when several apply.

import { expect, it, vi } from 'vitest';

import { silentLogger } from '../../http/logger.ts';
import { describeDb } from '../../test-utils/test-db.ts';
import { inTimeZone } from '../db-time-test-support.ts';
import { SnapshotDomainUsedError } from './claim.ts';
import { snapshotBoundMicroUsd } from './snapshot-bound.ts';
import { readEnvelope } from './snapshot-record.ts';
import {
  candidate,
  clock,
  db,
  post,
  queued,
  requestFor,
  service,
  snapshotEnv,
  storedSnapshot,
  useSnapshotDb,
} from './snapshot-test-support.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const BOUND = snapshotBoundMicroUsd(snapshotEnv().models);
const CAP = 5_000_000;
const INCOMPLETE = { industry: null, offerings: null, businessDescription: null };

/** Leaves room for one snapshot and no second one on that day. */
async function leaveRoomForOne(day: string): Promise<void> {
  await db.prisma.serviceBudgetDay.create({
    data: { day, kind: 'snapshot', capMicroUsd: CAP, committedMicroUsd: CAP - BOUND - 1 },
  });
}

describeDb('the free snapshot: how long and what the limits count', () => {
  useSnapshotDb();

  it('counts an address for thirty days', async () => {
    const ip = '203.0.113.40';
    for (let taken = 0; taken < 3; taken += 1) await post(await candidate(), ip);
    const fourth = await candidate();

    clock.advanceMs(29 * DAY_MS);
    await expect(post(fourth, ip)).rejects.toMatchObject({ code: 'SNAPSHOT_IP_LIMIT' });
    clock.advanceMs(2 * DAY_MS);
    await expect(post(fourth, ip)).resolves.toMatchObject({ status: 'queued' });
  });

  it('counts a registrable domain for thirty days', async () => {
    const at = (host: string) => candidate({ domain: `https://${host}.shared-clinic.org` });
    for (const host of ['a', 'b', 'c']) await post(await at(host));
    const fourth = await at('d');

    clock.advanceMs(29 * DAY_MS);
    await expect(post(fourth)).rejects.toMatchObject({ code: 'SNAPSHOT_DOMAIN_LIMIT' });
    clock.advanceMs(2 * DAY_MS);
    await expect(post(fourth)).resolves.toMatchObject({ status: 'queued' });
  });

  it('counts a registrable domain to its last hour in a session of another time zone', async () => {
    const at = (host: string) => candidate({ domain: `https://${host}.shared-clinic.org` });
    for (const host of ['a', 'b', 'c']) await post(await at(host));
    clock.advanceMs(30 * DAY_MS - DAY_MS / 24);
    const zoned = service({ prisma: inTimeZone(db.prisma, 'Europe/Kyiv') });

    await expect(post(await at('d'), undefined, zoned)).rejects.toMatchObject({
      code: 'SNAPSHOT_DOMAIN_LIMIT',
    });
  });

  it('reads an underscore in a domain as itself, not as any letter', async () => {
    for (const host of ['a', 'b', 'c']) {
      await post(await candidate({ domain: `https://${host}.myxclinic.org` }));
    }

    await expect(post(await candidate({ domain: 'https://my_clinic.org' }))).resolves.toMatchObject(
      { status: 'queued' },
    );
  });

  it('starts the daily count again each day', async () => {
    const use = service({ env: snapshotEnv({ MONITORING_SNAPSHOT_DAILY_LIMIT: '1' }) });
    await post(await candidate(), undefined, use);
    await expect(post(await candidate(), undefined, use)).rejects.toMatchObject({
      code: 'SNAPSHOT_DAILY_LIMIT',
    });

    clock.advanceMs(DAY_MS);

    await expect(post(await candidate(), undefined, use)).resolves.toMatchObject({
      status: 'queued',
    });
  });

  it('prices a running snapshot as well as a queued one', async () => {
    const { id } = await queued();
    await db.prisma.visibilitySnapshot.update({ where: { id }, data: { status: 'running' } });
    await leaveRoomForOne('2027-01-20');

    await expect(post(await candidate())).rejects.toMatchObject({ code: 'SNAPSHOT_DAILY_LIMIT' });
  });

  it('prices a snapshot left unfinished from yesterday against today', async () => {
    await queued();
    clock.advanceMs(DAY_MS);
    await leaveRoomForOne('2027-01-21');

    await expect(post(await candidate())).rejects.toMatchObject({ code: 'SNAPSHOT_DAILY_LIMIT' });
  });
});

describeDb('the free snapshot: which refusal wins', () => {
  useSnapshotDb();

  const paused = () => service({ schedulerOn: false });
  const ask = (accountId: string, profileId: string) =>
    paused().create(accountId, '203.0.113.50', requestFor(profileId));

  it('names a claimed domain before anything about the account or the profile', async () => {
    const held = await queued();
    const other = await queued();
    const late = await candidate({ domain: 'https://elsewhere.org', profile: INCOMPLETE });
    await db.prisma.siteProfile.update({
      where: { id: late.profileId },
      data: { domain: held.who.domain },
    });

    // This one's account is used up too.
    await db.prisma.siteProfile.update({
      where: { id: other.who.profileId },
      data: { domain: held.who.domain },
    });

    await expect(ask(late.accountId, late.profileId)).rejects.toBeInstanceOf(
      SnapshotDomainUsedError,
    );
    await expect(ask(other.who.accountId, other.who.profileId)).rejects.toBeInstanceOf(
      SnapshotDomainUsedError,
    );
  });

  it('names the incomplete profile before the pause', async () => {
    const who = await candidate({ profile: INCOMPLETE });

    await expect(ask(who.accountId, who.profileId)).rejects.toMatchObject({
      code: 'PROFILE_INCOMPLETE',
    });
  });

  it('refuses a market language the domain cannot have before looking at its claim', async () => {
    const { who } = await queued();
    const other = await candidate();
    await db.prisma.siteProfile.update({
      where: { id: other.profileId },
      data: { domain: who.domain },
    });

    await expect(
      service().create(other.accountId, '203.0.113.51', {
        ...requestFor(other.profileId),
        marketLanguage: 'pl',
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('names the used account before the incomplete profile and the pause', async () => {
    const { who } = await queued();
    await db.prisma.siteProfile.update({
      where: { id: who.profileId },
      data: { domain: 'https://another-clinic.org', ...INCOMPLETE },
    });

    await expect(ask(who.accountId, who.profileId)).rejects.toMatchObject({
      code: 'SNAPSHOT_USED',
    });
  });
});

describeDb('the free snapshot: what is kept and read', () => {
  useSnapshotDb();

  it('is not served once it has expired, before retention deletes it', async () => {
    const { who, id } = await queued();

    clock.advanceMs(30 * DAY_MS - 1_000);
    await expect(service().view(who.accountId, id)).resolves.toMatchObject({ id });
    clock.advanceMs(2_000);

    await expect(service().view(who.accountId, id)).rejects.toMatchObject({ status: 404 });
    expect((await service().state(who.accountId)).snapshot).toBeNull();
    expect(await db.prisma.visibilitySnapshot.count()).toBe(1);
  });

  it('captures the competitors of the profile', async () => {
    const who = await candidate({ profile: { competitorsJson: '["Other Clinic"]' } });

    const { id } = await post(who);

    const envelope = readEnvelope((await storedSnapshot(id)).questionsJson);
    expect(envelope.subject.competitors).toEqual(['Other Clinic']);
  });

  it('asks without competitors and warns when their list cannot be read', async () => {
    const warn = vi.fn();
    const who = await candidate({ profile: { competitorsJson: 'not json' } });

    const { id } = await post(who, undefined, service({ logger: { ...silentLogger, warn } }));

    const envelope = readEnvelope((await storedSnapshot(id)).questionsJson);
    expect(envelope.subject.competitors).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      'monitoring.snapshot-competitors-unreadable',
      expect.objectContaining({ siteProfileId: who.profileId }),
    );
  });
});
