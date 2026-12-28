// The request limit a monthly grant scan ran with is written down when its attempt ends, so a
// report read later does not print a number the scan never had (8b carry-over, D-C66).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  grantRequestLimitOfMetadata,
  recordedGrantRequestLimit,
} from '../monitoring/monthly/grant-request-limit-record.ts';
import {
  grantRunDeps,
  queueGrantScan,
  RecordingProvider,
} from '../monitoring/monthly/grant-run-support.ts';
import { grantScanFacts } from '../monitoring/reports/grant-summary.ts';
import { loadReportHeader, loadGrantRequestLimit } from '../export/pdf/report-data.ts';
import { createTestDb, type TestDb } from '../test-utils/test-db.ts';
import { processScan } from './worker.ts';

let db: TestDb;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.cleanup();
});

/** The same worker deps with the operator's own ceiling on a grant scan's requests. */
function depsWithOperatorLimit(operatorLimit: number) {
  const deps = grantRunDeps(db.prisma, new RecordingProvider());
  if (deps.grantSpend === undefined) throw new Error('the fixture deps have no grant spend');
  return { ...deps, grantSpend: { ...deps.grantSpend, requestLimit: operatorLimit } };
}

async function scanWithModules(scanId: string) {
  return db.prisma.scan.findUniqueOrThrow({ where: { id: scanId }, include: { modules: true } });
}

describe('a grant scan records the request limit it ran with', () => {
  it('writes the smallest of the plan, grant and operator limits on every module row', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    await processScan(depsWithOperatorLimit(20), scanId);

    const scan = await scanWithModules(scanId);
    // Beside the stop marker, on the row every reader looks at; a module the pipeline writes after
    // the attempt (an unconnected Analytics) carries none, and the readers take the smallest found.
    const geo = scan.modules.find((row) => row.module === 'AI SEO / GEO');
    expect(grantRequestLimitOfMetadata(geo?.metadataJson ?? '{}')).toBe(20);
    const recorded = scan.modules.map((row) => grantRequestLimitOfMetadata(row.metadataJson));
    expect(recorded.filter((limit) => limit === 20).length).toBeGreaterThan(5);
    expect(recorded.every((limit) => limit === null || limit === 20)).toBe(true);
  });

  it('keeps the recorded limit in the reports list, the monthly view and the scan PDF header after the operator raises it', async () => {
    const { scanId, month } = await queueGrantScan(db.prisma);
    await processScan(depsWithOperatorLimit(20), scanId);
    const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });

    // The operator's ceiling is 90 now: a limit worked out today would read 90, the scan had 20.
    expect((await grantScanFacts(db.prisma, grant, 90)).requestLimit).toBe(20);
    const scan = await scanWithModules(scanId);
    expect(await loadGrantRequestLimit(db.prisma, scan)).toBe(20);
    expect((await loadReportHeader(db.prisma, scan)).grantRequestLimit).toBe(20);
  });

  it('falls back to the limit computed today for a scan from before it was recorded', async () => {
    const { scanId, month } = await queueGrantScan(db.prisma);
    await processScan(depsWithOperatorLimit(20), scanId);
    for (const row of await db.prisma.scanModule.findMany({ where: { scanId } })) {
      const rest = JSON.parse(row.metadataJson) as Record<string, unknown>;
      delete rest.grantRequestLimit;
      await db.prisma.scanModule.update({
        where: { id: row.id },
        data: { metadataJson: JSON.stringify(rest) },
      });
    }
    const grant = await db.prisma.monthlyScanGrant.findUniqueOrThrow({
      where: { id: month.grant.id },
    });
    const fallback = (await grantScanFacts(db.prisma, grant, 90)).requestLimit;
    expect(fallback).toBe(Math.min(100, grant.aiRequestLimit, 90));
    expect(await loadGrantRequestLimit(db.prisma, await scanWithModules(scanId))).toBeGreaterThan(
      0,
    );
  });

  it('records nothing for a scan that is not a grant scan', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    await db.prisma.scan.update({ where: { id: scanId }, data: { monitoringGrantKey: null } });
    expect(await loadGrantRequestLimit(db.prisma, await scanWithModules(scanId))).toBeNull();
  });
});

describe('recording the limit never costs a finished scan', () => {
  it('leaves the scan outcome and its job as they would be when the record throws', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    const update = db.prisma.scanModule.update.bind(db.prisma.scanModule) as (
      args: unknown,
    ) => unknown;
    let recordWrites = 0;
    const failing = vi.spyOn(db.prisma.scanModule, 'update').mockImplementation(((args: {
      readonly data: { readonly metadataJson?: unknown };
    }) => {
      const metadata = args.data.metadataJson;
      if (typeof metadata === 'string' && metadata.includes('grantRequestLimit')) {
        recordWrites += 1;
        // The first row is written for real and every later one is refused by the database, so
        // anything but one transaction would leave the scan with some rows carrying the limit.
        if (recordWrites >= 2) return update({ ...args, where: { id: 'no-such-row' } });
      }
      return update(args);
    }) as never);
    const warn = vi.fn();
    const deps = depsWithOperatorLimit(20);

    const result = await processScan({ ...deps, logger: { ...deps.logger, warn } }, scanId);
    failing.mockRestore();

    expect(recordWrites).toBeGreaterThanOrEqual(2);
    expect(warn).toHaveBeenCalledWith(
      'grant request limit not recorded',
      expect.objectContaining({ scanId, code: 'P2025' }),
    );
    expect(result.outcome).not.toBe('Failed');
    const scan = await db.prisma.scan.findUniqueOrThrow({
      where: { id: scanId },
      include: { job: true, modules: true },
    });
    expect(scan.status).toBe(result.outcome);
    expect(scan.platformRetryCount).toBe(0);
    // A failed grant scan's job ends Done too: finishJob runs on every settled outcome.
    expect(scan.job?.status).toBe('Done');
    expect(recordedGrantRequestLimit(scan.modules.map((row) => row.metadataJson))).toBeNull();
  });
});

describe('a module retry of a grant scan', () => {
  /** The scan put back into a run as the retry route leaves it, then run by the worker. */
  async function retryModule(scanId: string, module: string, operatorLimit: number) {
    await db.prisma.scan.update({ where: { id: scanId }, data: { status: 'Running' } });
    await db.prisma.job.update({
      where: { scanId },
      data: { status: 'Pending', type: `module-retry:${module}`, claimedAt: null },
    });
    await processScan(depsWithOperatorLimit(operatorLimit), scanId);
  }

  async function limitsByModule(scanId: string) {
    const rows = await db.prisma.scanModule.findMany({ where: { scanId } });
    return new Map(
      rows.map((row) => [row.module, grantRequestLimitOfMetadata(row.metadataJson)] as const),
    );
  }

  it('keeps the recorded limit when another module is retried after the operator lowers it', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    await processScan(depsWithOperatorLimit(20), scanId);

    await retryModule(scanId, 'Security', 10);

    const limits = await limitsByModule(scanId);
    // The retried row is written anew, which shows the retry ran; it takes no limit of its own.
    expect(limits.get('Security')).toBeNull();
    expect(limits.get('AI SEO / GEO')).toBe(20);
    const scan = await scanWithModules(scanId);
    expect(await loadGrantRequestLimit(db.prisma, scan)).toBe(20);
  });

  it.each(['AI SEO / GEO', 'UX/Conversion'])(
    'writes the limit of a %s retry after the operator raises it',
    async (module) => {
      const { scanId } = await queueGrantScan(db.prisma);
      await processScan(depsWithOperatorLimit(20), scanId);

      await retryModule(scanId, module, 90);

      const recorded = [...(await limitsByModule(scanId)).values()].filter(
        (limit) => limit !== null,
      );
      expect(recorded.length).toBeGreaterThan(5);
      expect(recorded.every((limit) => limit === 90)).toBe(true);
      const scan = await scanWithModules(scanId);
      expect(await loadGrantRequestLimit(db.prisma, scan)).toBe(90);
    },
  );
});

describe('a grant scan that fails twice', () => {
  it('ends Failed with its job Done, so nothing waits on a job that never finishes', async () => {
    const { scanId } = await queueGrantScan(db.prisma);
    const broken = vi
      .spyOn(db.prisma.scanCheckpoint, 'findUnique')
      .mockRejectedValue(new Error('checkpoint store down'));

    const result = await processScan(depsWithOperatorLimit(20), scanId);
    broken.mockRestore();

    expect(result.outcome).toBe('Failed');
    const scan = await db.prisma.scan.findUniqueOrThrow({
      where: { id: scanId },
      include: { job: true },
    });
    expect(scan.status).toBe('Failed');
    expect(scan.job?.status).toBe('Done');
  });
});
