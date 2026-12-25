// The site dashboard and the question detail. Both are reads of the owner's own
// data: every route needs a session, and a site or question that is not the
// caller's answers 404, exactly as a missing one does.

import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';

import { accountIdFrom, requireAuth } from '../../auth/middleware.ts';
import { RequestRateLimiter, accountAndIpRules } from '../../auth/rate-limit.ts';
import { sendOk } from '../../http/envelope.ts';
import { requiredParam } from '../../http/params.ts';
import { createDashboardService } from './service.ts';

export interface MonitoringDashboardRouterDeps {
  readonly prisma: PrismaClient;
  readonly now: () => Date;
  readonly graceDays?: number;
  /** The one limiter of the monitoring surface, so a customer's reads count together with the rest. */
  readonly requestRateLimiter?: RequestRateLimiter;
}

const DEFAULT_GRACE_DAYS = 7;
const TEN_MINUTES_MS = 10 * 60 * 1000;

/**
 * A dashboard read is a handful of indexed queries and no provider call. The
 * numbers leave room for a customer who flips between sites and questions, and
 * still stop a script that polls.
 */
export const DASHBOARD_READ_LIMITS = { account: 600, ip: 1200, windowMs: TEN_MINUTES_MS } as const;

export function monitoringDashboardRouter(deps: MonitoringDashboardRouterDeps): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.now);
  const limiter = deps.requestRateLimiter ?? new RequestRateLimiter(() => deps.now().getTime());
  const dashboard = createDashboardService({
    prisma: deps.prisma,
    now: deps.now,
    graceDays: deps.graceDays ?? DEFAULT_GRACE_DAYS,
  });

  function assertReadAllowed(accountId: string, ip: string | undefined): void {
    limiter.assertAllowedAll(
      accountAndIpRules(
        'monitoring-dashboard-read',
        accountId,
        ip ?? 'unknown',
        DASHBOARD_READ_LIMITS,
      ),
    );
  }

  router.get('/monitoring/sites/:siteId/dashboard', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    assertReadAllowed(accountId, req.ip);
    sendOk(
      res,
      await dashboard.siteDashboard(accountId, requiredParam(req.params.siteId, 'siteId')),
    );
  });

  router.get('/monitoring/sites/:siteId/questions/:questionId/results', auth, async (req, res) => {
    const accountId = accountIdFrom(res);
    assertReadAllowed(accountId, req.ip);
    sendOk(
      res,
      await dashboard.questionDetail(
        accountId,
        requiredParam(req.params.siteId, 'siteId'),
        requiredParam(req.params.questionId, 'questionId'),
      ),
    );
  });

  return router;
}
