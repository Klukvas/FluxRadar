// Placeholder for alerts, notification settings and one-click unsubscribe.
// The package that owns it replaces this file; until then it mounts no route,
// so the surface is exactly what the foundation package ships.

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';

export interface MonitoringAlertsRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- placeholder signature the owning package fills in
export function monitoringAlertsRouter(_deps: MonitoringAlertsRouterDeps): Router {
  return Router();
}
