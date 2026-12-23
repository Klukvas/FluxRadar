// Placeholder for the monitored questions API.
// The package that owns it replaces this file; until then it mounts no route,
// so the surface is exactly what the foundation package ships.

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';

export interface MonitoringQuestionsRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- placeholder signature the owning package fills in
export function monitoringQuestionsRouter(_deps: MonitoringQuestionsRouterDeps): Router {
  return Router();
}
