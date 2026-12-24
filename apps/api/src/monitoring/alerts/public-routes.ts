// Placeholder for the routes that need no session: the one-click unsubscribe.
// The notifications package replaces this file and keeps the signature. Until then
// the router is empty, so mounting it outside the monitoring flag adds no path.

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';

import type { RequestRateLimiter } from '../../auth/rate-limit.ts';
import type { ApiLogger } from '../../http/logger.ts';

export interface MonitoringPublicRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly requestRateLimiter: RequestRateLimiter;
  readonly logger: ApiLogger;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature pinned for the owning package to fill in
export function monitoringPublicRouter(_deps: MonitoringPublicRouterDeps): Router {
  return Router();
}
