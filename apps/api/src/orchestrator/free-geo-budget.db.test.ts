// The Free preview's product-wide ceiling against the real counter: it holds
// when runs overlap, on the launch run and on the late one, and a refused run
// still ends with a finished report.

import { describe, expect, it, vi } from 'vitest';

import { utcDay } from '../ai-budget/daily-usage.ts';
import { silentLogger } from '../http/logger.ts';
import { probeEgressProxy } from '../integrations/crawl-egress-health.ts';
import {
  CONSENT,
  GEO,
  useLateFreePreviewHarness,
  type Owner,
  type TestAgent,
  type WorkerOverrides,
} from '../test-utils/late-free-preview-harness.ts';
import { describeDb } from '../test-utils/test-db.ts';
import { runLateFreePreview } from './late-free-preview.ts';
import { processScan } from './worker.ts';

const DOMAINS = [
  'https://example.com',
  'https://example.org',
  'https://example.net',
  'https://www.example.com',
] as const;

/**
 * Holds every attempt at its egress check, which comes before the homepage read
 * and so before any reservation, until all of them are there: the reservations
 * then really do contend.
 */
function together(parties: number): NonNullable<WorkerOverrides['probeEgress']> {
  let arrived = 0;
  let release: () => void = () => {};
  const everyone = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async (proxy, options) => {
    arrived += 1;
    if (arrived >= parties) release();
    await everyone;
    return probeEgressProxy(proxy, options);
  };
}

describeDb('the daily ceiling on Free AI previews', () => {
  const h = useLateFreePreviewHarness();
  const { app, register, finishedUnconsentedFreeCheck, geoRow, press, workerDeps } = h;

  async function used(): Promise<number> {
    const rows = await h.db().prisma.aiDailyUsage.findMany();
    expect(rows.map(({ feature, subject }) => [feature, subject])).toEqual(
      rows.map(() => ['free-geo-preview', 'product']),
    );
    return rows.reduce((total, row) => total + row.count, 0);
  }

  async function consentedFreeCheck(agent: TestAgent, index: number): Promise<string> {
    const owner = await register(agent, `launch-${index}@example.com`);
    const profile = await agent
      .post('/profiles')
      .set('Cookie', owner.cookie)
      .send({ name: 'Fixture Site', domain: DOMAINS[index] });
    const created = await agent
      .post(`/profiles/${profile.body.data.id as string}/free-check`)
      .set('Cookie', owner.cookie)
      .send(CONSENT);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return created.body.data.id as string;
  }

  async function pressedChecks(count: number): Promise<{ agent: TestAgent; owners: Owner[] }> {
    const agent = app();
    const owners: Owner[] = [];
    for (let index = 0; index < count; index += 1) {
      const owner = await finishedUnconsentedFreeCheck(
        agent,
        `late-${index}@example.com`,
        DOMAINS[index],
      );
      await press(agent, owner).expect(202);
      owners.push(owner);
    }
    return { agent, owners };
  }

  async function lateAttemptNote(scanId: string): Promise<unknown> {
    const metadata = JSON.parse((await geoRow(scanId)).metadataJson ?? '{}') as {
      lateAttempt?: unknown;
    };
    return metadata.lateAttempt;
  }

  describe('on the launch run', () => {
    it('holds under overlapping runs, and a refused check still completes', async () => {
      const agent = app();
      const scanIds: string[] = [];
      for (let index = 0; index < DOMAINS.length; index += 1) {
        scanIds.push(await consentedFreeCheck(agent, index));
      }
      const warn = vi.fn();
      const deps = workerDeps({
        freeGeoPreviewDailyLimit: 2,
        probeEgress: together(DOMAINS.length),
        logger: { ...silentLogger, warn },
      });

      const results = await Promise.all(scanIds.map((scanId) => processScan(deps, scanId)));

      expect(results.map((result) => result.outcome)).toEqual(scanIds.map(() => 'Completed'));
      const rows = await Promise.all(scanIds.map((scanId) => geoRow(scanId)));
      const refused = rows.filter((row) => row.statusReason === 'FreePreviewDailyLimit');
      expect(refused).toHaveLength(2);
      expect(refused.every((row) => row.runtimeStatus === 'Not applicable')).toBe(true);
      expect(rows.filter((row) => row.runtimeStatus === 'Completed')).toHaveLength(2);
      // One question and one evaluation for each preview that got a slot.
      expect(h.sent()).toHaveLength(4);
      expect(await used()).toBe(2);
      expect(
        warn.mock.calls.filter(([message]) => String(message).includes('ceiling')),
      ).toHaveLength(1);
    });

    it('takes no second slot when an attempt that was asking is run again', async () => {
      const scanId = await consentedFreeCheck(app(), 0);
      expect((await processScan(workerDeps(), scanId)).outcome).toBe('Completed');
      expect(await used()).toBe(1);

      // As a process that died between the question and its answer leaves it.
      const prisma = h.db().prisma;
      await prisma.scanCheckpoint.deleteMany({ where: { scanId } });
      await prisma.aiResponseRecord.deleteMany({ where: { scanId } });
      await prisma.scanModule.update({
        where: { scanId_module: { scanId, module: GEO } },
        data: { runtimeStatus: 'Running', statusReason: null, metadataJson: '{}' },
      });
      await prisma.scan.update({ where: { id: scanId }, data: { status: 'Running' } });
      await prisma.job.update({
        where: { scanId },
        data: { status: 'Pending', claimedAt: null, leaseUntil: null },
      });
      await processScan(workerDeps(), scanId);

      expect(await geoRow(scanId)).toMatchObject({ statusReason: 'FreePreviewAlreadyRequested' });
      expect(h.sent()).toHaveLength(2);
      expect(await used()).toBe(1);
    });
  });

  describe('on the late run', () => {
    it('holds under overlapping runs, and hands a refused claim back', async () => {
      const { owners } = await pressedChecks(DOMAINS.length);
      const deps = workerDeps({
        freeGeoPreviewDailyLimit: 2,
        probeEgress: together(owners.length),
      });

      await Promise.all(owners.map((owner) => processScan(deps, owner.scanId)));

      const rows = await Promise.all(owners.map((owner) => geoRow(owner.scanId)));
      expect(rows.filter((row) => row.runtimeStatus === 'Completed')).toHaveLength(2);
      expect(rows.filter((row) => row.statusReason === 'ConsentMissing')).toHaveLength(2);
      expect(h.sent()).toHaveLength(4);
      expect(await used()).toBe(2);
      const prisma = h.db().prisma;
      expect(await prisma.aiConsent.count()).toBe(2);
      expect(await prisma.job.count({ where: { status: 'Done' } })).toBe(owners.length);
      expect(await prisma.scan.count({ where: { status: 'Completed' } })).toBe(owners.length);
    });

    it('spends no attempt on a refusal, and asks once the next day', async () => {
      const agent = app();
      const owner = await finishedUnconsentedFreeCheck(agent);
      const prisma = h.db().prisma;
      await prisma.aiDailyUsage.create({
        data: {
          feature: 'free-geo-preview',
          subject: 'product',
          day: utcDay(new Date()),
          count: 1,
        },
      });
      const probeEgress = vi.fn(probeEgressProxy);
      const full = workerDeps({ freeGeoPreviewDailyLimit: 1, probeEgress });

      // More refusals than the three attempts a scan gets.
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        await press(agent, owner).expect(202);
        await processScan(full, owner.scanId);
        expect(await lateAttemptNote(owner.scanId)).toMatchObject({
          started: false,
          reason: 'FreePreviewDailyLimit',
          count: 0,
          final: false,
        });
      }
      // The spent ceiling is seen before the homepage is read.
      expect(probeEgress).not.toHaveBeenCalled();
      expect(h.sent()).toEqual([]);
      expect(await prisma.aiConsent.count()).toBe(0);

      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await press(agent, owner).expect(202);
      await processScan(
        { ...workerDeps({ freeGeoPreviewDailyLimit: 1 }), now: () => tomorrow },
        owner.scanId,
      );
      expect(await geoRow(owner.scanId)).toMatchObject({ runtimeStatus: 'Completed' });
      expect(h.sent()).toHaveLength(2);
      expect(await used()).toBe(2);
    });

    it('counts one preview once when two runs of the same job overlap', async () => {
      const { owners } = await pressedChecks(1);
      const { scanId } = owners[0]!;
      const job = await h.db().prisma.job.findUniqueOrThrow({ where: { scanId } });
      const deps = workerDeps({ probeEgress: together(2) });

      const outcomes = await Promise.all([
        runLateFreePreview(deps, scanId, job.id),
        runLateFreePreview(deps, scanId, job.id),
      ]);
      // And a third one, resumed after the answer landed.
      await runLateFreePreview(workerDeps(), scanId, job.id);

      expect(outcomes).toContain('settled');
      expect(h.sent()).toHaveLength(2);
      expect(await used()).toBe(1);
    });
  });
});
