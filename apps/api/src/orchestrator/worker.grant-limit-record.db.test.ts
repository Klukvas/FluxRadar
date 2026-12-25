// The request limit a monthly grant scan ran with is written down when its attempt ends, so a
// report read later does not print a number the scan never had (8b carry-over, D-C66).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { grantRequestLimitOfMetadata } from '../monitoring/monthly/grant-request-limit-record.ts';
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
