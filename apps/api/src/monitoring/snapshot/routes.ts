// Placeholder for the free visibility snapshot.
// The package that owns it replaces this file; until then it mounts no route,
// so the surface is exactly what the foundation package ships.

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';

export interface MonitoringSnapshotRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- placeholder signature the owning package fills in
export function monitoringSnapshotRouter(_deps: MonitoringSnapshotRouterDeps): Router {
  return Router();
}
