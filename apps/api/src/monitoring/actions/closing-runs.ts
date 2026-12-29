// Which finished health run closed each finding episode (P2): the proof an action's resolution date
// comes from. It replays the finished runs exactly as `openHealthFindings` does (a finding closes in
// the first later run that no longer has it and re-checked its subject, judged against the detail
// the episode OPENED with), and records the run that did the closing. There is no fallback: an
// episode with no closing run has no proof, and the caller leaves its action as it is.

import type { Prisma, PrismaClient } from '@prisma/client';

import { readFindingDetail, type HealthFindingDetail } from '../health/finding-kinds.ts';
import {
  FINISHED_HEALTH_STATUSES,
  readHealthSummary,
  subjectRechecked,
  type HealthRunStatus,
} from '../health/summary.ts';

type Db = PrismaClient | Prisma.TransactionClient;

const SEVERITIES: readonly string[] = ['critical', 'warning', 'info'];

export interface ProvingCheck {
  readonly runId: string;
  readonly finishedAt: Date;
}

/**
 * Per fingerprint, the run that closed its most recent closed episode. A fingerprint that is open
 * at `asOf` is not in the result: its latest episode has not closed.
 */
export async function closingRuns(
  db: Db,
  siteId: string,
  asOf: Date,
): Promise<ReadonlyMap<string, ProvingCheck>> {
  const runs = await db.healthRun.findMany({
    where: {
      monitoredSiteId: siteId,
      status: { in: [...FINISHED_HEALTH_STATUSES] },
      finishedAt: { lte: asOf },
    },
    orderBy: [{ finishedAt: 'asc' }, { periodKey: 'asc' }],
    include: { findings: { orderBy: { id: 'asc' } } },
  });
  const openedWith = new Map<string, HealthFindingDetail>();
  const closed = new Map<string, ProvingCheck>();
  for (const row of runs) {
    if (row.finishedAt === null) continue;
    const present = new Map<string, HealthFindingDetail>();
    for (const finding of row.findings) {
      const detail = readFindingDetail(finding.detailJson);
      if (detail !== null && SEVERITIES.includes(finding.severity)) {
        present.set(finding.fingerprint, detail);
      }
    }
    const run = {
      status: row.status as HealthRunStatus,
      summary: readHealthSummary(row.summaryJson),
    };
    for (const [fingerprint, opening] of openedWith) {
      if (!present.has(fingerprint) && subjectRechecked(opening, run)) {
        openedWith.delete(fingerprint);
        closed.set(fingerprint, { runId: row.id, finishedAt: row.finishedAt });
      }
    }
    for (const [fingerprint, detail] of present) {
      if (!openedWith.has(fingerprint)) openedWith.set(fingerprint, detail);
      closed.delete(fingerprint);
    }
  }
  return closed;
}
