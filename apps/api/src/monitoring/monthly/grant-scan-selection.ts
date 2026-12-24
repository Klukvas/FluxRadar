// Which queued jobs the QA clock may run itself.
//
// The queue drain would claim anyone's scan, and a QA clock must never run one that is not
// its own: only the jobs of monthly grant scans (the scan carries its grant's marker) are
// selected, and a scan already run in this drain is never named twice.

import type { Prisma } from '@prisma/client';

export function pendingGrantScanJobWhere(alreadyRan: ReadonlySet<string>): Prisma.JobWhereInput {
  return {
    status: 'Pending',
    scanId: { notIn: [...alreadyRan] },
    scan: { monitoringGrantKey: { not: null } },
  };
}
