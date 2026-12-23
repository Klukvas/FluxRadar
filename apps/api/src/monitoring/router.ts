// The monitoring surface of the API, mounted only when the runtime plan says so.
//
// There is no router-wide `requireAuth`: the Telegram webhook and the one-click
// unsubscribe are called by systems that have no session. Each area authenticates
// its own routes, and a test pins that every other route answers 401 without one.

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';

import { subscriptionsRouter } from '../subscriptions/routes.ts';
import { monitoringActionsRouter } from './actions/routes.ts';
import { monitoringAlertsRouter } from './alerts/routes.ts';
import { monitoringDashboardRouter } from './dashboard/routes.ts';
import { monitoringQuestionsRouter } from './questions/routes.ts';
import { monitoringReportsRouter } from './reports/routes.ts';
import type { MonitoringRuntimePlan } from './runtime-plan.ts';
import { monitoringSitesRouter } from './sites/routes.ts';
import { monitoringSnapshotRouter } from './snapshot/routes.ts';
import { monitoringTelegramRouter } from './telegram/routes.ts';
import type { RequestRateLimiter } from '../auth/rate-limit.ts';

export interface MonitoringRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly plan: MonitoringRuntimePlan;
  readonly requestRateLimiter?: RequestRateLimiter;
}

export function monitoringRouter(deps: MonitoringRouterDeps): Router {
  const router = Router();
  const base = { prisma: deps.prisma, now: deps.now };
  const graceDays = deps.plan.env?.graceDays ?? 7;
  router.use(subscriptionsRouter(base));
  router.use(
    monitoringSitesRouter({
      ...base,
      graceDays,
      ...(deps.requestRateLimiter === undefined
        ? {}
        : { requestRateLimiter: deps.requestRateLimiter }),
    }),
  );
  router.use(
    monitoringQuestionsRouter({
      ...base,
      graceDays,
      ...(deps.requestRateLimiter === undefined
        ? {}
        : { requestRateLimiter: deps.requestRateLimiter }),
    }),
  );
  router.use(monitoringDashboardRouter(base));
  router.use(monitoringAlertsRouter(base));
  router.use(monitoringTelegramRouter(base));
  router.use(monitoringActionsRouter(base));
  router.use(monitoringReportsRouter(base));
  router.use(monitoringSnapshotRouter(base));
  return router;
}
