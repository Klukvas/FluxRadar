// The monitoring surface of the API, mounted only when the runtime plan says so.
//
// There is no router-wide `requireAuth`: the Telegram webhook and the one-click
// unsubscribe are called by systems that have no session. Each area authenticates
// its own routes, and a test pins that every other route answers 401 without one.

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';

import type { Mailer } from '../email/mailer.ts';
import { describeError, type ApiLogger } from '../http/logger.ts';
import { subscriptionsRouter } from '../subscriptions/routes.ts';
import type { MonitoringAreaDeps } from './area-deps.ts';
import { monitoringActionsRouter } from './actions/routes.ts';
import { monitoringAlertsRouter } from './alerts/routes.ts';
import { monitoringDashboardRouter } from './dashboard/routes.ts';
import { monitoringDraftsRouter } from './drafts/routes.ts';
import { DEFAULT_FRONTEND_ORIGIN } from './config.ts';
import { monitoringQuestionsRouter } from './questions/routes.ts';
import { monitoringReportsRouter } from './reports/routes.ts';
import { createQuestionGenerationDeps } from './generation-deps.ts';
import type { ProviderRateLimiter } from './queue/provider-limiter.ts';
import type { QuestionGenerationDeps } from './questions/generate.ts';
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
  readonly logger?: ApiLogger;
  readonly mailer?: Mailer;
  /** The process's provider limiter, shared with the worker; question generation builds its own without it. */
  readonly providerLimiter?: ProviderRateLimiter;
  /** Test seam: what question generation spends with, instead of the configured provider and ledger. */
  readonly generation?: QuestionGenerationDeps;
}

export function monitoringRouter(deps: MonitoringRouterDeps): Router {
  const router = Router();
  const base = { prisma: deps.prisma, now: deps.now };
  const graceDays = deps.plan.env?.graceDays ?? 7;
  // One limiter for the whole surface, so a customer's requests are counted together
  // whichever monitoring area they hit.
  const limited =
    deps.requestRateLimiter === undefined ? {} : { requestRateLimiter: deps.requestRateLimiter };
  router.use(subscriptionsRouter({ ...base, ...limited }));
  router.use(monitoringSitesRouter({ ...base, graceDays, ...limited }));
  const generation = deps.generation ?? buildGenerationDeps(deps);
  router.use(
    monitoringQuestionsRouter({
      ...base,
      graceDays,
      schedulerOn: deps.plan.scheduler,
      ...limited,
      ...(generation === undefined ? {} : { generation }),
    }),
  );
  router.use(monitoringDashboardRouter({ ...base, graceDays, ...limited }));
  const area: MonitoringAreaDeps = {
    ...base,
    plan: deps.plan,
    graceDays,
    frontendOrigin: deps.plan.env?.frontendOrigin ?? DEFAULT_FRONTEND_ORIGIN,
    ...limited,
    ...(deps.logger === undefined ? {} : { logger: deps.logger }),
    ...(deps.mailer === undefined ? {} : { mailer: deps.mailer }),
    ...(deps.providerLimiter === undefined ? {} : { providerLimiter: deps.providerLimiter }),
  };
  router.use(monitoringAlertsRouter(area));
  router.use(monitoringTelegramRouter(area));
  router.use(monitoringActionsRouter(area));
  router.use(monitoringDraftsRouter(area));
  router.use(monitoringReportsRouter(area));
  router.use(
    monitoringSnapshotRouter({
      ...base,
      ...limited,
      plan: deps.plan,
      ...(deps.logger === undefined ? {} : { logger: deps.logger }),
    }),
  );
  return router;
}

/**
 * Question generation is an extra on top of the surface: an unreadable tier file must
 * not take the whole router down with it (the prices page still has to answer), so a
 * failure here leaves generation off and says why.
 */
function buildGenerationDeps(deps: MonitoringRouterDeps): QuestionGenerationDeps | undefined {
  try {
    return createQuestionGenerationDeps({
      prisma: deps.prisma,
      now: deps.now,
      plan: deps.plan,
      ...(deps.logger === undefined ? {} : { logger: deps.logger }),
      ...(deps.mailer === undefined ? {} : { mailer: deps.mailer }),
      ...(deps.providerLimiter === undefined ? {} : { limiter: deps.providerLimiter }),
    });
  } catch (error) {
    deps.logger?.warn('monitoring.generation-unavailable', { error: describeError(error) });
    return undefined;
  }
}
